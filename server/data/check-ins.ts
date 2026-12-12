import "server-only";
import { and, asc, desc, eq, gt, like, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { checkIns, memberships, users } from "@/db/schema";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { notFound } from "@/server/errors";
import { parseIdOr404 } from "@/server/validation";
import { recordAudit } from "./audit";
import { withLockedTx } from "./idempotent-tx";
import { escapeLike } from "./members";
import { busyError } from "./ops-tx";

/** A second scan within this window returns the first check-in instead of adding a row. */
export const CHECKIN_REPEAT_WINDOW_MS = 2 * 60 * 60 * 1000;

export type CheckInDenial = "no_membership" | "paused" | "expired" | "cancelled" | "deactivated" | "not_started";
type MembershipSummary = { plan: string; status: "active" | "paused" | "expired" | "cancelled"; endsAt: Date; resumeOn: Date | null };

export type CheckInOutcome =
  | { status: "checked_in"; checkInId: string; repeated: boolean; member: { id: string; name: string }; membership: MembershipSummary }
  | { status: "denied"; reason: CheckInDenial; member: { id: string; name: string }; membership: MembershipSummary | null };

const busy = (): never => {
  throw busyError();
};

/**
 * Front-desk check-in of a member (other roles are 404). The member row lock (FOR NO KEY UPDATE) serializes two
 * desks scanning the same card. A denial is a normal answer, not an error: it commits with its audit event.
 */
export async function checkIn(user: SessionUser, memberId: unknown): Promise<CheckInOutcome> {
  assertCanAny(user.role, "checkin:create");
  const id = parseIdOr404(memberId);

  return withLockedTx(
    "checkin",
    async (tx): Promise<CheckInOutcome> => {
      const [row] = await tx
        .select({ id: users.id, name: users.name, deactivatedAt: users.deactivatedAt })
        .from(users)
        .where(and(eq(users.id, id), eq(users.role, "member")))
        .for("no key update");
      if (!row) throw notFound();
      const member = { id: row.id, name: row.name };
      const now = new Date();

      const [current] = await tx
        .select({ plan: memberships.plan, status: memberships.status, startsAt: memberships.startsAt, endsAt: memberships.endsAt, resumeOn: memberships.resumeOn })
        .from(memberships)
        .where(eq(memberships.userId, id))
        .orderBy(desc(sql`${memberships.status} IN ('active', 'paused')`), desc(memberships.endsAt))
        .limit(1);
      const membership = current ? { plan: current.plan, status: current.status, endsAt: current.endsAt, resumeOn: current.resumeOn } : null;

      const reason: CheckInDenial | null = row.deactivatedAt
        ? "deactivated"
        : !current
          ? "no_membership"
          : current.status === "paused"
            ? "paused"
            : current.status === "cancelled"
              ? "cancelled"
              : current.status === "expired" || current.endsAt <= now
                ? "expired"
                : current.startsAt > now
                  ? "not_started"
                  : null;
      if (reason || !membership) {
        const denial = reason ?? "no_membership";
        await recordAudit(tx, { actorId: user.id, action: "checkin.denied", targetType: "user", targetId: id, metadata: { reason: denial } });
        return { status: "denied", reason: denial, member, membership };
      }

      const [recent] = await tx
        .select({ id: checkIns.id })
        .from(checkIns)
        .where(and(eq(checkIns.userId, id), gt(checkIns.checkedInAt, new Date(now.getTime() - CHECKIN_REPEAT_WINDOW_MS))))
        .orderBy(desc(checkIns.checkedInAt))
        .limit(1);
      const repeated = !!recent;
      const checkInId = recent
        ? recent.id
        : (await tx.insert(checkIns).values({ userId: id, checkedInAt: now, checkedInBy: user.id }).returning({ id: checkIns.id }))[0].id;
      await recordAudit(tx, { actorId: user.id, action: "checkin.succeeded", targetType: "user", targetId: id, metadata: { checkInId, repeated } });
      return { status: "checked_in", checkInId, repeated, member, membership };
    },
    busy,
  );
}

const querySchema = z.strictObject({ query: z.string().trim().min(1).max(100) });

export type CheckInLookup =
  | { kind: "result"; outcome: CheckInOutcome }
  | { kind: "choose"; candidates: { id: string; name: string; email: string }[] }
  | { kind: "no_match" };

/**
 * One search box at the desk: a prefix of a member's name, email or phone. Exactly one match (or one exact email
 * or phone match) checks in straight away; several are offered to choose from. Members only.
 */
export async function checkInByQuery(user: SessionUser, input: unknown): Promise<CheckInLookup> {
  assertCanAny(user.role, "checkin:create");
  const { query } = querySchema.parse(input);
  const q = query.toLowerCase();
  const prefix = `${escapeLike(q)}%`;
  const candidates = await db
    .select({ id: users.id, name: users.name, email: users.email, phone: users.phone })
    .from(users)
    .where(
      and(
        eq(users.role, "member"),
        or(like(sql`lower(${users.name})`, prefix), like(sql`lower(${users.email})`, prefix), like(users.phone, prefix)) as SQL,
      ),
    )
    .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
    .limit(9);

  if (candidates.length === 0) return { kind: "no_match" };
  const exact = candidates.filter((c) => c.email.toLowerCase() === q || c.phone === query);
  const pick = candidates.length === 1 ? candidates[0] : exact.length === 1 ? exact[0] : null;
  if (pick) return { kind: "result", outcome: await checkIn(user, pick.id) };
  return { kind: "choose", candidates: candidates.slice(0, 8).map(({ id, name, email }) => ({ id, name, email })) };
}
