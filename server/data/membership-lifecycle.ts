import "server-only";
import { and, asc, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { bookings, gymClasses, membershipPlans, memberships, type CancellationSource } from "@/db/schema";
import { dayKey, dayRange } from "@/lib/gym-time";
import { ok, opsFail, type OpsResult } from "@/lib/ops-result";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { isUniqueViolation } from "@/server/errors";
import { pauseMembershipSchema, renewMembershipSchema, sellMembershipSchema } from "@/server/validation";
import { recordAudit } from "./audit";
import { withIdempotentTx, withLockedTx } from "./idempotent-tx";
import { opsError, opsTxResults } from "./ops-tx";
import { findManageableAccount } from "./scope";

const DAY_MS = 24 * 60 * 60 * 1000;

const columns = {
  id: memberships.id,
  userId: memberships.userId,
  plan: memberships.plan,
  planId: memberships.planId,
  status: memberships.status,
  startsAt: memberships.startsAt,
  endsAt: memberships.endsAt,
  pausedAt: memberships.pausedAt,
  resumeOn: memberships.resumeOn,
  cancelledAt: memberships.cancelledAt,
  priceCents: memberships.priceCents,
};

type Row = { [K in keyof typeof columns]: (typeof memberships.$inferSelect)[K] };

/** JSON-safe (ISO dates), so a stored idempotent replay is identical to the first response. */
export type MembershipDto = Omit<Row, "startsAt" | "endsAt" | "pausedAt" | "resumeOn" | "cancelledAt"> & {
  startsAt: string;
  endsAt: string;
  pausedAt: string | null;
  resumeOn: string | null;
  cancelledAt: string | null;
};

const iso = (d: Date | null) => d?.toISOString() ?? null;
const toDto = (r: Row): MembershipDto => ({
  ...r,
  startsAt: r.startsAt.toISOString(),
  endsAt: r.endsAt.toISOString(),
  pausedAt: iso(r.pausedAt),
  resumeOn: iso(r.resumeOn),
  cancelledAt: iso(r.cancelledAt),
});

const CURRENT = ["active", "paused"] as const;

/** Rows still marked active after their end date (the hourly job may not have run yet) become expired. */
async function expireStale(tx: Tx, userId: string, now: Date) {
  await tx
    .update(memberships)
    .set({ status: "expired" })
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), lte(memberships.endsAt, now)));
}

/** The current (active or paused) membership, locked for writing. Call after the user row lock. */
async function lockCurrent(tx: Tx, userId: string): Promise<Row | undefined> {
  const [row] = await tx
    .select(columns)
    .from(memberships)
    .where(and(eq(memberships.userId, userId), inArray(memberships.status, CURRENT)))
    .limit(1)
    .for("no key update");
  return row;
}

/**
 * Cancels the user's bookings for classes that have not started yet, recording why. Bookings whose attendance
 * is already recorded (the window opens 15 minutes before the start) are history and stay booked. Locks those class rows
 * `FOR UPDATE` in ascending id order (the global lock order), then updates the bookings. Callers hold the
 * user row and (if any) the membership row lock, which blocks new bookings for this user meanwhile.
 */
export async function releaseFutureBookings(tx: Tx, userId: string, source: CancellationSource, now: Date): Promise<number> {
  const upcoming = await tx
    .selectDistinct({ classId: bookings.classId })
    .from(bookings)
    .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
    .where(and(eq(bookings.userId, userId), eq(bookings.status, "booked"), isNull(bookings.attendance), gt(gymClasses.startsAt, now)))
    .orderBy(asc(bookings.classId));
  if (upcoming.length === 0) return 0;
  const classIds = upcoming.map((u) => u.classId);

  const locked = await tx
    .select({ id: gymClasses.id })
    .from(gymClasses)
    .where(and(inArray(gymClasses.id, classIds), gt(gymClasses.startsAt, now)))
    .orderBy(asc(gymClasses.id))
    .for("update");
  if (locked.length === 0) return 0;

  const released = await tx
    .update(bookings)
    .set({ status: "cancelled", cancelledAt: now, cancellationSource: source })
    .where(
      and(
        eq(bookings.userId, userId),
        eq(bookings.status, "booked"),
        isNull(bookings.attendance),
        inArray(
          bookings.classId,
          locked.map((c) => c.id),
        ),
      ),
    )
    .returning({ id: bookings.id });
  return released.length;
}

async function activePlan(tx: Tx, planId: string) {
  const [plan] = await tx
    .select({ id: membershipPlans.id, code: membershipPlans.code, name: membershipPlans.name, durationDays: membershipPlans.durationDays, priceCents: membershipPlans.priceCents, isActive: membershipPlans.isActive })
    .from(membershipPlans)
    .where(eq(membershipPlans.id, planId))
    .limit(1);
  if (!plan) return opsFail("NOT_FOUND");
  if (!plan.isActive) return opsFail("PLAN_INACTIVE");
  return plan;
}

/**
 * Sells a plan to a member (idempotent). Lock order: key → member row → memberships. Stale active rows are
 * expired first; a current (active or paused) membership → 409 ACTIVE_MEMBERSHIP_EXISTS. Starts at the start of
 * `startsOn` (today … +30 days), ends `duration_days` later; name and price are snapshotted from the plan.
 */
export async function sellMembership(actor: SessionUser, memberId: unknown, input: unknown): Promise<OpsResult<MembershipDto>> {
  assertCanAny(actor.role, "membership:manage");
  const { planId, startsOn, idempotencyKey } = sellMembershipSchema.parse(input);
  const member = await findManageableAccount(actor, memberId); // 404 before any key is claimed

  return withIdempotentTx(
    actor,
    "membership.sell",
    idempotencyKey,
    { memberId: member.id, planId, startsOn },
    async (tx) => {
      const target = await findManageableAccount(actor, member.id, { tx, lock: true });
      if (target.deactivatedAt) return opsFail("MEMBER_DEACTIVATED");
      const now = new Date();
      await expireStale(tx, target.id, now);
      const plan = await activePlan(tx, planId);
      if ("ok" in plan) return plan;

      const [current] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.userId, target.id), inArray(memberships.status, CURRENT)))
        .limit(1);
      if (current) return opsFail("ACTIVE_MEMBERSHIP_EXISTS");

      const startsAt = dayRange(startsOn).from;
      const endsAt = new Date(startsAt.getTime() + plan.durationDays * DAY_MS);
      let row: Row;
      try {
        // Savepoint: the unique index is the backstop; its violation must not abort the stored result.
        row = await tx.transaction(async (sp) => {
          const [inserted] = await sp
            .insert(memberships)
            .values({ userId: target.id, plan: plan.name, planId: plan.id, priceCents: plan.priceCents, status: "active", startsAt, endsAt, soldBy: actor.id })
            .returning(columns);
          return inserted;
        });
      } catch (error) {
        if (isUniqueViolation(error, "memberships_one_current_per_user_uniq")) return opsFail("ACTIVE_MEMBERSHIP_EXISTS");
        throw error;
      }
      await recordAudit(tx, {
        actorId: actor.id,
        action: "membership.sold",
        targetType: "user",
        targetId: target.id,
        metadata: { membershipId: row.id, planCode: plan.code, startsOn, endsOn: dayKey(endsAt), priceCents: plan.priceCents },
      });
      return ok(toDto(row), 201);
    },
    opsTxResults,
  );
}

/** Adds the plan's duration to the current membership's end date (active or paused). Idempotent. */
export async function renewMembership(actor: SessionUser, memberId: unknown, input: unknown): Promise<OpsResult<MembershipDto>> {
  assertCanAny(actor.role, "membership:manage");
  const { planId, idempotencyKey } = renewMembershipSchema.parse(input);
  const member = await findManageableAccount(actor, memberId);

  return withIdempotentTx(
    actor,
    "membership.renew",
    idempotencyKey,
    { memberId: member.id, planId },
    async (tx) => {
      const target = await findManageableAccount(actor, member.id, { tx, lock: true });
      if (target.deactivatedAt) return opsFail("MEMBER_DEACTIVATED");
      await expireStale(tx, target.id, new Date());
      const current = await lockCurrent(tx, target.id);
      if (!current) return opsFail("NO_CURRENT_MEMBERSHIP");
      const plan = await activePlan(tx, planId);
      if ("ok" in plan) return plan;

      const [row] = await tx
        .update(memberships)
        .set({ endsAt: new Date(current.endsAt.getTime() + plan.durationDays * DAY_MS) })
        .where(eq(memberships.id, current.id))
        .returning(columns);
      await recordAudit(tx, {
        actorId: actor.id,
        action: "membership.renewed",
        targetType: "user",
        targetId: target.id,
        metadata: { membershipId: row.id, planCode: plan.code, endsOn: dayKey(row.endsAt) },
      });
      return ok(toDto(row));
    },
    opsTxResults,
  );
}

type Released = { membership: MembershipDto; releasedBookings: number };

/** Pauses an active, started membership until `resumeOn` (tomorrow … +90 days); releases future bookings. */
export async function pauseMembership(actor: SessionUser, memberId: unknown, input: unknown): Promise<OpsResult<Released>> {
  assertCanAny(actor.role, "membership:manage");
  const { resumeOn } = pauseMembershipSchema.parse(input);
  const member = await findManageableAccount(actor, memberId);

  return withLockedTx<OpsResult<Released>>(
    "membership.pause",
    async (tx) => {
      const target = await findManageableAccount(actor, member.id, { tx, lock: true });
      const now = new Date();
      await expireStale(tx, target.id, now);
      const current = await lockCurrent(tx, target.id);
      if (!current) throw opsError("NO_CURRENT_MEMBERSHIP");
      if (current.status !== "active") throw opsError("MEMBERSHIP_NOT_ACTIVE");
      if (current.startsAt > now) throw opsError("MEMBERSHIP_NOT_STARTED");

      const releasedBookings = await releaseFutureBookings(tx, target.id, "membership_paused", now);
      const [row] = await tx
        .update(memberships)
        .set({ status: "paused", pausedAt: now, resumeOn: dayRange(resumeOn).from })
        .where(eq(memberships.id, current.id))
        .returning(columns);
      await recordAudit(tx, {
        actorId: actor.id,
        action: "membership.paused",
        targetType: "user",
        targetId: target.id,
        metadata: { membershipId: row.id, resumeOn, releasedBookings },
      });
      return ok({ membership: toDto(row), releasedBookings });
    },
    opsTxResults.busy,
  );
}

/** Ends the pause now: the end date moves by the time spent paused. An active membership is left unchanged. */
export async function resumeMembership(actor: SessionUser, memberId: unknown): Promise<OpsResult<{ membership: MembershipDto; changed: boolean }>> {
  assertCanAny(actor.role, "membership:manage");
  const member = await findManageableAccount(actor, memberId);

  return withLockedTx<OpsResult<{ membership: MembershipDto; changed: boolean }>>(
    "membership.resume",
    async (tx) => {
      const target = await findManageableAccount(actor, member.id, { tx, lock: true });
      const current = await lockCurrent(tx, target.id);
      if (!current) throw opsError("NO_CURRENT_MEMBERSHIP");
      if (current.status === "active") return ok({ membership: toDto(current), changed: false });

      const row = await resumeRow(tx, current, new Date());
      await recordAudit(tx, {
        actorId: actor.id,
        action: "membership.resumed",
        targetType: "user",
        targetId: target.id,
        metadata: { membershipId: row.id, endsOn: dayKey(row.endsAt), automatic: false },
      });
      return ok({ membership: toDto(row), changed: true });
    },
    opsTxResults.busy,
  );
}

/** Shared by manual resume and the auto-resume job: `ends_at += now − paused_at`. */
export async function resumeRow(tx: Tx, current: { id: string; endsAt: Date; pausedAt: Date | null }, now: Date): Promise<Row> {
  const pausedFor = Math.max(0, now.getTime() - (current.pausedAt ?? now).getTime());
  const [row] = await tx
    .update(memberships)
    .set({ status: "active", pausedAt: null, resumeOn: null, endsAt: new Date(current.endsAt.getTime() + pausedFor) })
    .where(eq(memberships.id, current.id))
    .returning(columns);
  return row;
}

/** Cancels the current membership now (no refunds: there are no payments) and releases future bookings. */
export async function cancelMembership(actor: SessionUser, memberId: unknown): Promise<OpsResult<Released>> {
  assertCanAny(actor.role, "membership:manage");
  const member = await findManageableAccount(actor, memberId);

  return withLockedTx<OpsResult<Released>>(
    "membership.cancel",
    async (tx) => {
      const target = await findManageableAccount(actor, member.id, { tx, lock: true });
      const now = new Date();
      await expireStale(tx, target.id, now);
      const current = await lockCurrent(tx, target.id);
      if (!current) throw opsError("NO_CURRENT_MEMBERSHIP");
      const { row, releasedBookings } = await cancelCurrent(tx, current, target.id, now);
      await recordAudit(tx, {
        actorId: actor.id,
        action: "membership.cancelled",
        targetType: "user",
        targetId: target.id,
        metadata: { membershipId: row.id, releasedBookings },
      });
      return ok({ membership: toDto(row), releasedBookings });
    },
    opsTxResults.busy,
  );
}

/** Cancels a locked current membership and releases the user's future bookings (`membership_ended`). */
export async function cancelCurrent(tx: Tx, current: { id: string }, userId: string, now: Date) {
  const releasedBookings = await releaseFutureBookings(tx, userId, "membership_ended", now);
  const [row] = await tx
    .update(memberships)
    .set({ status: "cancelled", cancelledAt: now, pausedAt: null, resumeOn: null })
    .where(eq(memberships.id, current.id))
    .returning(columns);
  return { row, releasedBookings };
}

export { lockCurrent };
