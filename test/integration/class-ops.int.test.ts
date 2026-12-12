import { and, count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { auditEvents, bookings, gymClasses, users } from "@/db/schema";
import { bookClass } from "@/server/data/bookings";
import { cancelClass, createClassSeries, listCoaches, updateClass } from "@/server/data/class-ops";
import { createClass as createClass_, getClassDetail } from "@/server/data/classes";
import { deactivateMember } from "@/server/data/members";
import { setUserRole } from "@/server/data/users";
import { createActiveMembership, createClass, createUser, insertBooking, newKey } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const UNKNOWN = "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f";

let admin: U, staff: U, coach: U, member: U;

beforeEach(async () => {
  admin = await createUser("admin");
  staff = await createUser("staff");
  coach = await createUser("coach");
  member = await createUser("member");
  await createActiveMembership(member.id);
});

async function bookedOn(classId: string) {
  const [{ n }] = await db.select({ n: count() }).from(bookings).where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));
  return n;
}

async function auditsFor(action: string) {
  return db.select().from(auditEvents).where(eq(auditEvents.action, action));
}

describe("updateClass", () => {
  it("edits a future class and records which fields changed", async () => {
    const c = await createClass(coach.id, { capacity: 10 });
    const updated = await updateClass(as(admin), c.id, { title: "Evening strength", capacity: 12 });
    expect(updated).toMatchObject({ id: c.id, title: "Evening strength", capacity: 12 });
    const [event] = await auditsFor("class.updated");
    expect(event).toMatchObject({ actorId: admin.id, targetType: "class", targetId: c.id, metadata: { fields: ["title", "capacity"] } });
  });

  it("only admins: staff, coaches and members get 403; unknown or malformed ids get 404", async () => {
    const c = await createClass(coach.id);
    for (const u of [staff, coach, member]) {
      await expect(updateClass(as(u), c.id, { title: "x" })).rejects.toMatchObject({ status: 403 });
    }
    await expect(updateClass(as(admin), UNKNOWN, { title: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(updateClass(as(admin), "nope", { title: "x" })).rejects.toMatchObject({ status: 404 });
  });

  it("refuses started or cancelled classes, capacity below the booked count, past or inverted times", async () => {
    const started = await createClass(coach.id, { startsInMs: -10 * 60 * 1000 });
    await expect(updateClass(as(admin), started.id, { title: "x" })).rejects.toMatchObject({ status: 409, code: "class_started" });

    const c = await createClass(coach.id, { capacity: 5 });
    for (let i = 0; i < 3; i++) await insertBooking((await createUser("member")).id, c.id);
    await expect(updateClass(as(admin), c.id, { capacity: 2 })).rejects.toMatchObject({ status: 409, code: "capacity_below_booked" });
    expect(await updateClass(as(admin), c.id, { capacity: 3 })).toMatchObject({ capacity: 3 });

    await expect(updateClass(as(admin), c.id, { startsAt: new Date(Date.now() - HOUR).toISOString() })).rejects.toMatchObject({ status: 422 });
    const [row] = await db.select({ startsAt: gymClasses.startsAt }).from(gymClasses).where(eq(gymClasses.id, c.id));
    await expect(updateClass(as(admin), c.id, { endsAt: new Date(row.startsAt.getTime() - HOUR).toISOString() })).rejects.toMatchObject({
      status: 422,
      code: "invalid_times",
    });

    await cancelClass(as(admin), c.id, { reason: "Coach ill" });
    await expect(updateClass(as(admin), c.id, { title: "x" })).rejects.toMatchObject({ status: 409, code: "class_cancelled" });
  });

  it("the coach must be an active coach", async () => {
    const c = await createClass(coach.id);
    await expect(updateClass(as(admin), c.id, { coachId: member.id })).rejects.toMatchObject({ status: 422, code: "invalid_coach" });
    const other = await createUser("coach");
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, other.id));
    await expect(updateClass(as(admin), c.id, { coachId: other.id })).rejects.toMatchObject({ status: 422, code: "invalid_coach" });
  });

  it("strict input: unknown fields and empty edits are rejected", async () => {
    const c = await createClass(coach.id);
    await expect(updateClass(as(admin), c.id, { title: "x", cancelledAt: null })).rejects.toThrow();
    await expect(updateClass(as(admin), c.id, {})).rejects.toThrow();
  });

  it("capacity cut racing bookings: booked never exceeds capacity (×20)", async () => {
    for (let round = 0; round < 20; round++) {
      const c = await createClass(coach.id, { capacity: 10 });
      const members = await Promise.all(Array.from({ length: 6 }, () => createUser("member")));
      await Promise.all(members.map((m) => createActiveMembership(m.id)));
      const cut = updateClass(as(admin), c.id, { capacity: 3 }).catch((e: { code?: string }) => e.code);
      const books = members.map((m) => bookClass(as(m), { classId: c.id, idempotencyKey: newKey() }));
      await Promise.all([cut, ...books]);
      const [row] = await db.select({ capacity: gymClasses.capacity }).from(gymClasses).where(eq(gymClasses.id, c.id));
      expect(await bookedOn(c.id)).toBeLessThanOrEqual(row.capacity);
    }
  });
});

describe("cancelClass", () => {
  it("cancels every booking with source class_cancelled, keeps the reason, and is idempotent", async () => {
    const c = await createClass(coach.id);
    await insertBooking(member.id, c.id);
    await insertBooking((await createUser("member")).id, c.id);

    expect(await cancelClass(as(admin), c.id, { reason: "  Coach ill  " })).toEqual({ changed: true, releasedBookings: 2 });
    expect(await bookedOn(c.id)).toBe(0);
    const rows = await db.select({ s: bookings.cancellationSource }).from(bookings).where(eq(bookings.classId, c.id));
    expect(rows.every((r) => r.s === "class_cancelled")).toBe(true);
    const [cls] = await db.select({ at: gymClasses.cancelledAt, reason: gymClasses.cancelReason }).from(gymClasses).where(eq(gymClasses.id, c.id));
    expect(cls.at).toBeInstanceOf(Date);
    expect(cls.reason).toBe("Coach ill");

    expect(await cancelClass(as(admin), c.id, { reason: "again" })).toEqual({ changed: false, releasedBookings: 0 });
    const events = await auditsFor("class.cancelled");
    expect(events).toHaveLength(1);
    expect(events[0].metadata).toEqual({ reason: "Coach ill", releasedBookings: 2 });
  });

  it("members see it: the class detail is cancelled and booking it is CLASS_CANCELLED", async () => {
    const c = await createClass(coach.id);
    await cancelClass(as(admin), c.id, { reason: "Room flooded" });
    expect(await getClassDetail(as(member), c.id)).toMatchObject({ cancelledAt: expect.any(Date), cancelReason: "Room flooded", bookedCount: 0 });
    expect(await bookClass(as(member), { classId: c.id, idempotencyKey: newKey() })).toMatchObject({ ok: false, code: "CLASS_CANCELLED" });
    // Result order is unchanged: without a membership the answer is still FORBIDDEN.
    const lapsed = await createUser("member");
    expect(await bookClass(as(lapsed), { classId: c.id, idempotencyKey: newKey() })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("needs a reason (1–200 characters); started classes cannot be cancelled; only admins; 404 for unknown", async () => {
    const c = await createClass(coach.id);
    await expect(cancelClass(as(admin), c.id, { reason: "   " })).rejects.toThrow();
    await expect(cancelClass(as(admin), c.id, { reason: "x".repeat(201) })).rejects.toThrow();
    await expect(cancelClass(as(admin), c.id, {})).rejects.toThrow();
    const started = await createClass(coach.id, { startsInMs: -10 * 60 * 1000 });
    await expect(cancelClass(as(admin), started.id, { reason: "late" })).rejects.toMatchObject({ status: 409, code: "class_started" });
    for (const u of [staff, coach, member]) await expect(cancelClass(as(u), c.id, { reason: "x" })).rejects.toMatchObject({ status: 403 });
    await expect(cancelClass(as(admin), UNKNOWN, { reason: "x" })).rejects.toMatchObject({ status: 404 });
  });

  it("cancelClass racing bookings: no booked rows remain on the class (×20)", async () => {
    for (let round = 0; round < 20; round++) {
      const c = await createClass(coach.id, { capacity: 20 });
      const members = await Promise.all(Array.from({ length: 5 }, () => createUser("member")));
      await Promise.all(members.map((m) => createActiveMembership(m.id)));
      await Promise.all([
        cancelClass(as(admin), c.id, { reason: "race" }),
        ...members.map((m) => bookClass(as(m), { classId: c.id, idempotencyKey: newKey() })),
      ]);
      expect(await bookedOn(c.id)).toBe(0);
    }
  });

  it("a coach whose only upcoming classes are cancelled can be deactivated or change role", async () => {
    const c = await createClass(coach.id);
    await expect(deactivateMember(as(admin), coach.id)).rejects.toMatchObject({ status: 409, code: "coach_has_upcoming_classes" });
    await cancelClass(as(admin), c.id, { reason: "Coach leaving" });
    const other = await createUser("coach");
    await createClass(other.id).then((x) => cancelClass(as(admin), x.id, { reason: "Coach leaving" }));
    expect(await setUserRole(as(admin), other.id, { role: "member" })).toMatchObject({ role: "member" });
    expect(await deactivateMember(as(admin), coach.id)).toMatchObject({ ok: true });
  });
});

describe("createClassSeries", () => {
  const base = () => {
    const startsAt = new Date(Date.now() + DAY);
    return {
      title: "Morning yoga",
      coachId: coach.id,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + HOUR).toISOString(),
      capacity: 12,
      type: "yoga" as const,
    };
  };

  it("creates N weekly classes sharing one series id, in one transaction, audited once", async () => {
    const { seriesId, classIds } = await createClassSeries(as(admin), { ...base(), weeks: 4 });
    expect(classIds).toHaveLength(4);
    const rows = await db.select().from(gymClasses).where(eq(gymClasses.seriesId, seriesId)).orderBy(gymClasses.startsAt);
    expect(rows).toHaveLength(4);
    for (let i = 1; i < rows.length; i++) expect(rows[i].startsAt.getTime() - rows[i - 1].startsAt.getTime()).toBe(7 * DAY);
    const [event] = await auditsFor("class.series_created");
    expect(event.metadata).toEqual({ seriesId, occurrences: 4 });
  });

  it("2–12 weeks only; the coach must be an active coach; only admins", async () => {
    await expect(createClassSeries(as(admin), { ...base(), weeks: 1 })).rejects.toThrow();
    await expect(createClassSeries(as(admin), { ...base(), weeks: 13 })).rejects.toThrow();
    await expect(createClassSeries(as(admin), { ...base(), coachId: member.id, weeks: 2 })).rejects.toMatchObject({ status: 422 });
    for (const u of [staff, coach, member]) await expect(createClassSeries(as(u), { ...base(), weeks: 2 })).rejects.toMatchObject({ status: 403 });
    expect(await db.select({ n: count() }).from(gymClasses)).toEqual([{ n: 0 }]);
  });
});

describe("createClass", () => {
  it("refuses a deactivated coach, like edits and series do", async () => {
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, coach.id));
    const startsAt = new Date(Date.now() + DAY);
    await expect(
      createClass_(as(admin), { title: "Spin", coachId: coach.id, startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + HOUR).toISOString(), capacity: 8 }),
    ).rejects.toMatchObject({ status: 422, code: "invalid_coach" });
  });
});

describe("listCoaches", () => {
  it("active coaches only, names and ids; admins only", async () => {
    const away = await createUser("coach");
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, away.id));
    const list = await listCoaches(as(admin));
    expect(list.map((c) => c.id)).toEqual([coach.id]);
    expect(Object.keys(list[0]).sort()).toEqual(["id", "name"]);
    for (const u of [staff, coach, member]) await expect(listCoaches(as(u))).rejects.toMatchObject({ status: 403 });
  });
});
