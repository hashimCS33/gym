import { and, count, eq, gt } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { auditEvents, bookings, gymClasses, idempotencyKeys, memberships, users } from "@/db/schema";
import type { OpsResult } from "@/lib/ops-result";
import { dayKey, nextDays } from "@/lib/gym-time";
import { bookClass, listMyBookings } from "@/server/data/bookings";
import { getMyMembership } from "@/server/data/memberships";
import {
  cancelMembership,
  pauseMembership,
  renewMembership,
  resumeMembership,
  sellMembership,
} from "@/server/data/membership-lifecycle";
import { autoResumeMemberships, expireMemberships } from "@/server/data/membership-jobs";
import { createActiveMembership, createClass, createPlanRow, createUser, insertBooking, newKey } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const DAY = 24 * 60 * 60 * 1000;
const today = () => dayKey(new Date());
const inDays = (n: number) => nextDays(today(), n + 1)[n];

function data<T>(r: OpsResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}`);
  return r.data;
}

async function futureBooked(userId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(bookings)
    .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
    .where(and(eq(bookings.userId, userId), eq(bookings.status, "booked"), gt(gymClasses.startsAt, new Date())));
  return n;
}

async function membershipOf(userId: string) {
  return db.select().from(memberships).where(eq(memberships.userId, userId));
}

let staff: U, member: U, coach: U;
let planId: string;

beforeEach(async () => {
  staff = await createUser("staff");
  member = await createUser("member");
  coach = await createUser("coach");
  ({ id: planId } = await createPlanRow({ code: "monthly", name: "Monthly", durationDays: 30, priceCents: 4900 }));
});

describe("selling a membership", () => {
  it("snapshots the plan, starts today and lets the member book straight away", async () => {
    const sold = data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    expect(sold).toMatchObject({ userId: member.id, status: "active", plan: "Monthly", planId, priceCents: 4900 });
    expect(new Date(sold.endsAt).getTime() - new Date(sold.startsAt).getTime()).toBe(30 * DAY);

    const { id: classId } = await createClass(coach.id);
    expect((await bookClass(as(member), { classId, idempotencyKey: newKey() })).ok).toBe(true);

    const [row] = await membershipOf(member.id);
    expect(row.soldBy).toBe(staff.id);
    const audit = await db.select().from(auditEvents);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorId: staff.id, action: "membership.sold", targetType: "user", targetId: member.id });
    expect(audit[0].metadata).toMatchObject({ planCode: "monthly", priceCents: 4900, startsOn: today() });
  });

  it("editing the plan later never changes the sold membership", async () => {
    const sold = data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const { updatePlan } = await import("@/server/data/plans");
    await updatePlan(as(await createUser("admin")), planId, { name: "Renamed", durationDays: 1, priceCents: 1 });
    const [row] = await membershipOf(member.id);
    expect(row).toMatchObject({ plan: "Monthly", priceCents: 4900 });
    expect(row.endsAt.toISOString()).toBe(sold.endsAt);
  });

  it("replays the same key without a second sale; a different payload with that key is 422", async () => {
    const key = newKey();
    const first = await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: key });
    const again = await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: key });
    expect(again).toEqual(first);
    expect(await membershipOf(member.id)).toHaveLength(1);
    const other = await sellMembership(as(staff), member.id, { planId, startsOn: inDays(1), idempotencyKey: key });
    expect(other).toMatchObject({ ok: false, code: "IDEMPOTENCY_MISMATCH" });
  });

  it("refuses a second current membership (409 ACTIVE_MEMBERSHIP_EXISTS), also while paused", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    expect(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "ACTIVE_MEMBERSHIP_EXISTS",
    });
    data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(5) }));
    expect(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "ACTIVE_MEMBERSHIP_EXISTS",
    });
  });

  it("a stale 'active' row past its end date is expired in the same transaction, so a renewal sale works", async () => {
    await db.insert(memberships).values({
      userId: member.id,
      plan: "monthly",
      status: "active",
      startsAt: new Date(Date.now() - 40 * DAY),
      endsAt: new Date(Date.now() - DAY),
    });
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const rows = await membershipOf(member.id);
    expect(rows.map((r) => r.status).sort()).toEqual(["active", "expired"]);
  });

  it("start date must be between today and 30 days ahead; the plan must be active", async () => {
    for (const startsOn of [dayKey(new Date(Date.now() - DAY)), inDays(31), "2020-01-01", "2026-02-30", "tomorrow"]) {
      await expect(sellMembership(as(staff), member.id, { planId, startsOn, idempotencyKey: newKey() })).rejects.toMatchObject({ name: "ZodError" });
    }
    const archived = await createPlanRow({ isActive: false });
    expect(await sellMembership(as(staff), member.id, { planId: archived.id, startsOn: today(), idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "PLAN_INACTIVE",
    });
    expect(await sellMembership(as(staff), member.id, { planId: crypto.randomUUID(), startsOn: today(), idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
  });

  it("strict input: price, status, soldBy and userId cannot be smuggled in", async () => {
    for (const extra of [{ priceCents: 0 }, { status: "active" }, { soldBy: staff.id }, { userId: coach.id }, { price: 0 }]) {
      await expect(
        sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey(), ...extra }),
      ).rejects.toMatchObject({ name: "ZodError" });
    }
  });

  it("two desks selling at once: exactly one sale, one ACTIVE_MEMBERSHIP_EXISTS (×20)", async () => {
    for (let i = 0; i < 20; i++) {
      const buyer = await createUser("member");
      const desk2 = await createUser("staff");
      const results = await Promise.all([
        sellMembership(as(staff), buyer.id, { planId, startsOn: today(), idempotencyKey: newKey() }),
        sellMembership(as(desk2), buyer.id, { planId, startsOn: today(), idempotencyKey: newKey() }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.code)).toEqual(["ACTIVE_MEMBERSHIP_EXISTS"]);
      expect(await membershipOf(buyer.id)).toHaveLength(1);
    }
  });

  it("same key from two tabs at once: one row, identical replay (×20)", async () => {
    for (let i = 0; i < 20; i++) {
      const buyer = await createUser("member");
      const key = newKey();
      const input = { planId, startsOn: today(), idempotencyKey: key };
      const [a, b] = await Promise.all([sellMembership(as(staff), buyer.id, input), sellMembership(as(staff), buyer.id, input)]);
      const ok = [a, b].filter((r) => r.ok);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      if (a.ok && b.ok) expect(a).toEqual(b);
      expect(await membershipOf(buyer.id)).toHaveLength(1);
    }
  });
});

describe("idempotency keys are bound to the member", () => {
  it("reusing a sale's key for another member is a mismatch, never a replay of the first member's sale", async () => {
    const key = newKey();
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: key }));
    const other = await createUser("member");
    expect(await sellMembership(as(staff), other.id, { planId, startsOn: today(), idempotencyKey: key })).toMatchObject({ ok: false, code: "IDEMPOTENCY_MISMATCH" });
    expect(await membershipOf(other.id)).toHaveLength(0);
  });
});

describe("renewing", () => {
  it("adds the plan's duration to the current end date, also while paused", async () => {
    const sold = data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const renewed = data(await renewMembership(as(staff), member.id, { planId, idempotencyKey: newKey() }));
    expect(new Date(renewed.endsAt).getTime() - new Date(sold.endsAt).getTime()).toBe(30 * DAY);

    data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(3) }));
    const again = data(await renewMembership(as(staff), member.id, { planId, idempotencyKey: newKey() }));
    expect(again.status).toBe("paused");
    expect(new Date(again.endsAt).getTime() - new Date(renewed.endsAt).getTime()).toBe(30 * DAY);
  });

  it("a retried renewal (same key) applies once and replays the same answer; the same key with another plan is a mismatch", async () => {
    const sold = data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const key = newKey();
    const first = data(await renewMembership(as(staff), member.id, { planId, idempotencyKey: key }));
    const replay = data(await renewMembership(as(staff), member.id, { planId, idempotencyKey: key }));
    expect(replay).toEqual(first);
    const [row] = await membershipOf(member.id);
    expect(row.endsAt.getTime() - new Date(sold.endsAt).getTime()).toBe(30 * DAY); // not 60

    const { id: otherPlan } = await createPlanRow({ code: "quarterly", durationDays: 90 });
    expect(await renewMembership(as(staff), member.id, { planId: otherPlan, idempotencyKey: key })).toMatchObject({ ok: false, code: "IDEMPOTENCY_MISMATCH" });
    expect((await membershipOf(member.id))[0].endsAt.getTime()).toBe(row.endsAt.getTime());
  });

  it("a deactivated member or an archived plan cannot be renewed", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const { id: archived } = await createPlanRow({ code: "old", isActive: false });
    expect(await renewMembership(as(staff), member.id, { planId: archived, idempotencyKey: newKey() })).toMatchObject({ ok: false, code: "PLAN_INACTIVE" });
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, member.id));
    expect(await renewMembership(as(staff), member.id, { planId, idempotencyKey: newKey() })).toMatchObject({ ok: false, code: "MEMBER_DEACTIVATED" });
  });

  it("without a current membership is 409 NO_CURRENT_MEMBERSHIP", async () => {
    expect(await renewMembership(as(staff), member.id, { planId, idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "NO_CURRENT_MEMBERSHIP",
    });
  });
});

describe("pausing and resuming", () => {
  it("pausing releases only future bookings (source membership_paused) and blocks new ones", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const future = await createClass(coach.id, { startsInMs: 2 * DAY });
    const future2 = await createClass(coach.id, { startsInMs: 3 * DAY });
    const started = await createClass(coach.id, { startsInMs: -10 * 60 * 1000 });
    await insertBooking(member.id, future.id);
    await insertBooking(member.id, future2.id);
    const inProgress = await insertBooking(member.id, started.id);

    const paused = data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(7) }));
    expect(paused.releasedBookings).toBe(2);
    expect(paused.membership.status).toBe("paused");
    expect(await futureBooked(member.id)).toBe(0);

    const sources = await db.select({ s: bookings.cancellationSource, id: bookings.id, status: bookings.status }).from(bookings);
    expect(sources.filter((r) => r.id !== inProgress.id).every((r) => r.s === "membership_paused" && r.status === "cancelled")).toBe(true);
    expect(sources.find((r) => r.id === inProgress.id)).toMatchObject({ status: "booked", s: null });

    const later = await createClass(coach.id, { startsInMs: 4 * DAY });
    expect(await bookClass(as(member), { classId: later.id, idempotencyKey: newKey() })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await getMyMembership(as(member))).toMatchObject({ status: "paused" });

    // The member's own list says why each booking was cancelled.
    const mine = await listMyBookings(as(member));
    expect(mine.find((b) => b.classId === future.id)).toMatchObject({ status: "cancelled", cancellationSource: "membership_paused" });
  });

  it("resume date must be tomorrow up to 90 days ahead; only an active, started membership can pause", async () => {
    await expect(pauseMembership(as(staff), member.id, { resumeOn: today() })).rejects.toMatchObject({ name: "ZodError" });
    await expect(pauseMembership(as(staff), member.id, { resumeOn: inDays(91) })).rejects.toMatchObject({ name: "ZodError" });
    await expect(pauseMembership(as(staff), member.id, { resumeOn: inDays(3) })).rejects.toMatchObject({ status: 409, code: "no_current_membership" });

    data(await sellMembership(as(staff), member.id, { planId, startsOn: inDays(5), idempotencyKey: newKey() }));
    await expect(pauseMembership(as(staff), member.id, { resumeOn: inDays(3) })).rejects.toMatchObject({ status: 409, code: "membership_not_started" });
  });

  it("resuming shifts the end date by the paused time and is idempotent", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(4) }));
    // Pretend the pause started 2 days ago.
    await db.update(memberships).set({ pausedAt: new Date(Date.now() - 2 * DAY) }).where(eq(memberships.userId, member.id));
    const [before] = await membershipOf(member.id);

    const resumed = data(await resumeMembership(as(staff), member.id));
    expect(resumed.changed).toBe(true);
    expect(resumed.membership).toMatchObject({ status: "active", pausedAt: null, resumeOn: null });
    const shift = new Date(resumed.membership.endsAt).getTime() - before.endsAt.getTime();
    expect(shift).toBeGreaterThanOrEqual(2 * DAY);
    expect(shift).toBeLessThan(2 * DAY + 60_000);

    const again = data(await resumeMembership(as(staff), member.id));
    expect(again.changed).toBe(false);
    expect(again.membership.endsAt).toBe(resumed.membership.endsAt);
  });

  it("pause racing 10 bookings: once the pause commits, the member has zero future bookings (×20)", async () => {
    for (let i = 0; i < 20; i++) {
      const racer = await createUser("member");
      data(await sellMembership(as(staff), racer.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
      const classes = await Promise.all(Array.from({ length: 10 }, (_, k) => createClass(coach.id, { startsInMs: (k + 1) * DAY })));
      const results = await Promise.all([
        ...classes.map((c) => bookClass(as(racer), { classId: c.id, idempotencyKey: newKey() })),
        pauseMembership(as(staff), racer.id, { resumeOn: inDays(30) }),
      ]);
      expect(results.at(-1)).toMatchObject({ ok: true });
      expect(await futureBooked(racer.id)).toBe(0);
    }
  });
});

describe("the member's own view", () => {
  it("a paused membership is the current one, even next to a cancelled row that ends later", async () => {
    await db.insert(memberships).values({
      userId: member.id,
      plan: "Annual",
      status: "cancelled",
      cancelledAt: new Date(),
      startsAt: new Date(Date.now() - 10 * DAY),
      endsAt: new Date(Date.now() + 300 * DAY),
    });
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(6) }));
    const mine = await getMyMembership(as(member));
    expect(mine).toMatchObject({ status: "paused", plan: "Monthly" });
    expect(mine?.resumeOn).toBeInstanceOf(Date);
  });
});

describe("cancelling", () => {
  it("ends the membership now and releases future bookings (source membership_ended)", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    const c = await createClass(coach.id);
    await insertBooking(member.id, c.id);
    const result = data(await cancelMembership(as(staff), member.id));
    expect(result).toMatchObject({ releasedBookings: 1, membership: { status: "cancelled" } });
    expect(result.membership.cancelledAt).not.toBeNull();
    const [b] = await db.select({ s: bookings.cancellationSource }).from(bookings);
    expect(b.s).toBe("membership_ended");
    await expect(cancelMembership(as(staff), member.id)).rejects.toMatchObject({ status: 409, code: "no_current_membership" });
  });

  it("cancelling a paused membership clears the pause fields", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(4) }));
    const result = data(await cancelMembership(as(staff), member.id));
    expect(result.membership).toMatchObject({ status: "cancelled", pausedAt: null, resumeOn: null });
  });
});

describe("authorization and IDOR", () => {
  it("members and coaches cannot run lifecycle operations (403)", async () => {
    for (const role of ["member", "coach"] as const) {
      const u = as(await createUser(role));
      await expect(sellMembership(u, member.id, { planId, startsOn: today(), idempotencyKey: newKey() })).rejects.toMatchObject({ status: 403 });
      await expect(renewMembership(u, member.id, { planId, idempotencyKey: newKey() })).rejects.toMatchObject({ status: 403 });
      await expect(pauseMembership(u, member.id, { resumeOn: inDays(3) })).rejects.toMatchObject({ status: 403 });
      await expect(resumeMembership(u, member.id)).rejects.toMatchObject({ status: 403 });
      await expect(cancelMembership(u, member.id)).rejects.toMatchObject({ status: 403 });
    }
  });

  it("staff acting on a coach, staff or admin account, or an unknown/malformed id, get 404", async () => {
    const admin = await createUser("admin");
    const otherStaff = await createUser("staff");
    for (const target of [coach.id, admin.id, otherStaff.id, crypto.randomUUID(), "nope"]) {
      await expect(sellMembership(as(staff), target, { planId, startsOn: today(), idempotencyKey: newKey() })).rejects.toMatchObject({ status: 404 });
      await expect(pauseMembership(as(staff), target, { resumeOn: inDays(3) })).rejects.toMatchObject({ status: 404 });
      await expect(cancelMembership(as(staff), target)).rejects.toMatchObject({ status: 404 });
    }
    expect(await db.select().from(idempotencyKeys)).toEqual([]);
  });

  it("a deactivated member cannot be sold a membership (409 MEMBER_DEACTIVATED)", async () => {
    const { users } = await import("@/db/schema");
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, member.id));
    expect(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "MEMBER_DEACTIVATED",
    });
  });
});

describe("maintenance jobs", () => {
  it("expireMemberships marks active rows past their end as expired, nothing else", async () => {
    const stale = await createUser("member");
    await db.insert(memberships).values({ userId: stale.id, plan: "m", status: "active", startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - 1000) });
    await createActiveMembership(member.id);
    expect(await expireMemberships()).toBe(1);
    expect((await membershipOf(stale.id))[0].status).toBe("expired");
    expect((await membershipOf(member.id))[0].status).toBe("active");
    expect(await expireMemberships()).toBe(0);
  });

  it("autoResumeMemberships resumes paused rows whose resume date has come, with the same end-date shift", async () => {
    data(await sellMembership(as(staff), member.id, { planId, startsOn: today(), idempotencyKey: newKey() }));
    data(await pauseMembership(as(staff), member.id, { resumeOn: inDays(2) }));
    await db
      .update(memberships)
      .set({ pausedAt: new Date(Date.now() - 3 * DAY), resumeOn: new Date(Date.now() - 1000) })
      .where(eq(memberships.userId, member.id));
    const [before] = await membershipOf(member.id);

    expect(await autoResumeMemberships()).toBe(1);
    const [after] = await membershipOf(member.id);
    expect(after).toMatchObject({ status: "active", pausedAt: null, resumeOn: null });
    expect(after.endsAt.getTime() - before.endsAt.getTime()).toBeGreaterThanOrEqual(3 * DAY);
    expect(after.endsAt.getTime() - before.endsAt.getTime()).toBeLessThan(3 * DAY + 60_000); // exactly the paused time
    const events = await db.select({ action: auditEvents.action, actorId: auditEvents.actorId, metadata: auditEvents.metadata }).from(auditEvents).where(eq(auditEvents.action, "membership.resumed"));
    expect(events).toEqual([expect.objectContaining({ actorId: null, metadata: expect.objectContaining({ automatic: true }) })]);
    expect(await autoResumeMemberships()).toBe(0);
  });

  it("both jobs work through more rows than one batch", async () => {
    const people = await Promise.all(Array.from({ length: 5 }, () => createUser("member")));
    await db.insert(memberships).values(
      people.map((p, i) =>
        i < 3
          ? { userId: p.id, plan: "monthly", status: "active" as const, startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) }
          : { userId: p.id, plan: "monthly", status: "paused" as const, startsAt: new Date(Date.now() - 5 * DAY), endsAt: new Date(Date.now() + 20 * DAY), pausedAt: new Date(Date.now() - DAY), resumeOn: new Date(Date.now() - 1000) },
      ),
    );
    expect(await expireMemberships(new Date(), { batchSize: 2 })).toBe(3);
    expect(await autoResumeMemberships(new Date(), { batchSize: 1 })).toBe(2);
    const statuses = (await db.select({ s: memberships.status }).from(memberships)).map((r) => r.s).sort();
    expect(statuses).toEqual(["active", "active", "expired", "expired", "expired"]);
  });
});
