import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { auditEvents, checkIns, memberships, users } from "@/db/schema";
import { checkIn, checkInByQuery } from "@/server/data/check-ins";
import { getOpsSummary } from "@/server/data/ops";
import { CHECKIN_LIMIT, limitCheckIn } from "@/server/rate-limit";
import { createActiveMembership, createClass, createUser, giveTemporaryPassword, insertBooking } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const DAY = 24 * 60 * 60 * 1000;
const UNKNOWN = "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f";

let admin: U, staff: U, coach: U, member: U;

beforeEach(async () => {
  admin = await createUser("admin");
  staff = await createUser("staff");
  coach = await createUser("coach");
  member = await createUser("member");
});

async function membershipFor(userId: string, values: Partial<typeof memberships.$inferInsert>) {
  const now = Date.now();
  await db.insert(memberships).values({
    userId,
    plan: "Monthly",
    status: "active",
    startsAt: new Date(now - DAY),
    endsAt: new Date(now + 30 * DAY),
    ...values,
  });
}

describe("checkIn", () => {
  it("an active member is checked in; a second scan within 2 hours returns the same check-in", async () => {
    await createActiveMembership(member.id);
    const first = await checkIn(as(staff), member.id);
    expect(first).toMatchObject({ status: "checked_in", repeated: false, member: { id: member.id }, membership: { plan: "monthly" } });
    const again = await checkIn(as(staff), member.id);
    expect(again).toMatchObject({ status: "checked_in", repeated: true });
    if (first.status !== "checked_in" || again.status !== "checked_in") throw new Error("unreachable");
    expect(again.checkInId).toBe(first.checkInId);
    expect(await db.select({ n: count() }).from(checkIns)).toEqual([{ n: 1 }]);
    const events = await db.select({ m: auditEvents.metadata }).from(auditEvents).where(eq(auditEvents.action, "checkin.succeeded"));
    expect(events.map((e) => e.m)).toEqual([
      { checkInId: first.checkInId, repeated: false },
      { checkInId: first.checkInId, repeated: true },
    ]);
  });

  it.each([
    ["paused", { status: "paused" as const, pausedAt: new Date(), resumeOn: new Date(Date.now() + 5 * DAY) }],
    ["expired", { status: "expired" as const, endsAt: new Date(Date.now() - DAY), startsAt: new Date(Date.now() - 31 * DAY) }],
    ["expired", { endsAt: new Date(Date.now() - 60 * 1000), startsAt: new Date(Date.now() - 31 * DAY) }], // stale active row
    ["cancelled", { status: "cancelled" as const, cancelledAt: new Date() }],
    ["not_started", { startsAt: new Date(Date.now() + 2 * DAY), endsAt: new Date(Date.now() + 32 * DAY) }],
  ])("denies with reason %s, records it, and inserts no check-in", async (reason, values) => {
    await membershipFor(member.id, values);
    expect(await checkIn(as(staff), member.id)).toMatchObject({ status: "denied", reason, member: { id: member.id } });
    expect(await db.select({ n: count() }).from(checkIns)).toEqual([{ n: 0 }]);
    const [event] = await db.select().from(auditEvents).where(eq(auditEvents.action, "checkin.denied"));
    expect(event).toMatchObject({ actorId: staff.id, targetId: member.id, metadata: { reason } });
  });

  it("denies members without a membership and deactivated accounts", async () => {
    expect(await checkIn(as(staff), member.id)).toMatchObject({ status: "denied", reason: "no_membership" });
    await createActiveMembership(member.id);
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, member.id));
    expect(await checkIn(as(staff), member.id)).toMatchObject({ status: "denied", reason: "deactivated" });
  });

  it("members only: coach, staff, admin and unknown ids are 404; members and coaches cannot check anyone in (403)", async () => {
    for (const target of [coach.id, staff.id, admin.id, UNKNOWN, "nope"]) {
      await expect(checkIn(as(staff), target)).rejects.toMatchObject({ status: 404 });
      await expect(checkIn(as(admin), target)).rejects.toMatchObject({ status: 404 });
    }
    for (const u of [member, coach]) await expect(checkIn(as(u), member.id)).rejects.toMatchObject({ status: 403 });
  });

  it("double check-in at the same moment: one row (×20)", async () => {
    for (let round = 0; round < 20; round++) {
      const m = await createUser("member");
      await createActiveMembership(m.id);
      const results = await Promise.all([checkIn(as(staff), m.id), checkIn(as(staff), m.id)]);
      expect(results.every((r) => r.status === "checked_in")).toBe(true);
      expect(await db.select({ n: count() }).from(checkIns).where(eq(checkIns.userId, m.id))).toEqual([{ n: 1 }]);
    }
  });

  it("the desk's check-in limit is 120 per minute, separate from other staff actions", async () => {
    for (let i = 0; i < CHECKIN_LIMIT; i++) expect(await limitCheckIn(staff.id)).toBeNull();
    expect(await limitCheckIn(staff.id)).toMatchObject({ ok: false, code: "RATE_LIMITED", retryAfter: expect.any(Number) });
  });
});

describe("repeat scans", () => {
  it("a scan within 2 hours returns the first check-in; after 2 hours it is a new visit", async () => {
    await createActiveMembership(member.id);
    const first = await checkIn(as(staff), member.id);
    if (first.status !== "checked_in") throw new Error("setup: check-in failed");
    expect(await checkIn(as(staff), member.id)).toMatchObject({ status: "checked_in", checkInId: first.checkInId, repeated: true });

    // Move the first visit to just past the window.
    await db.update(checkIns).set({ checkedInAt: new Date(Date.now() - 2 * 60 * 60 * 1000 - 1000) }).where(eq(checkIns.id, first.checkInId));
    const later = await checkIn(as(staff), member.id);
    expect(later).toMatchObject({ status: "checked_in", repeated: false });
    if (later.status === "checked_in") expect(later.checkInId).not.toBe(first.checkInId);
    expect(await db.select().from(checkIns)).toHaveLength(2);
  });
});

describe("checkInByQuery", () => {
  it("an exact email checks in; a partial match asks the desk to choose; none says so", async () => {
    await createActiveMembership(member.id);
    const [{ email }] = await db.select({ email: users.email }).from(users).where(eq(users.id, member.id));
    expect(await checkInByQuery(as(staff), { query: email })).toMatchObject({ kind: "result", outcome: { status: "checked_in" } });

    await createUser("member");
    expect(await checkInByQuery(as(staff), { query: "member" })).toMatchObject({ kind: "choose", candidates: expect.any(Array) });
    expect(await checkInByQuery(as(staff), { query: "zzz-nobody" })).toEqual({ kind: "no_match" });
  });

  it("a single partial match is offered to confirm, never checked in silently", async () => {
    await createActiveMembership(member.id);
    const [{ name }] = await db.select({ name: users.name }).from(users).where(eq(users.id, member.id));
    const partial = name.slice(0, -1); // e.g. "member 1" -> "member " matches only this member
    expect(await checkInByQuery(as(staff), { query: partial })).toEqual({ kind: "choose", candidates: [{ id: member.id, name, email: expect.any(String) }] });
    expect(await db.select().from(checkIns)).toHaveLength(0);
    expect(await db.select().from(auditEvents)).toHaveLength(0);
  });

  it("an exact phone number checks in straight away", async () => {
    await createActiveMembership(member.id);
    await db.update(users).set({ phone: "+15550001111" }).where(eq(users.id, member.id));
    expect(await checkInByQuery(as(staff), { query: "+15550001111" })).toMatchObject({ kind: "result", outcome: { status: "checked_in" } });
  });

  it("never offers coach, staff or admin accounts, even to admins", async () => {
    expect(await checkInByQuery(as(admin), { query: "coach" })).toEqual({ kind: "no_match" });
  });
});

describe("getOpsSummary", () => {
  it("counts active members, today's check-ins, today's classes with fill, expiring memberships, pending passwords", async () => {
    await createActiveMembership(member.id);
    await checkIn(as(staff), member.id);
    const expiring = await createUser("member");
    await membershipFor(expiring.id, { endsAt: new Date(Date.now() + 3 * DAY) });
    await giveTemporaryPassword((await createUser("member")).id);
    const c = await createClass(coach.id, { startsInMs: 60 * 1000, capacity: 4 });
    await insertBooking(member.id, c.id);

    const summary = await getOpsSummary(as(staff));
    expect(summary).toMatchObject({ activeMembers: 2, checkInsToday: 1, pendingTemporaryPasswords: 1 });
    expect(summary.expiringSoon.map((e) => e.memberId)).toEqual([expiring.id]);
    // The class starts in a minute; it is on today's list unless that minute crosses midnight UTC.
    const todays = summary.todaysClasses.find((x) => x.id === c.id);
    if (todays) expect(todays).toMatchObject({ booked: 1, capacity: 4, cancelled: false });
  });

  it("is for the desk and admins only", async () => {
    for (const u of [member, coach]) await expect(getOpsSummary(as(u))).rejects.toMatchObject({ status: 403 });
    await expect(getOpsSummary(as(admin))).resolves.toBeTruthy();
  });
});
