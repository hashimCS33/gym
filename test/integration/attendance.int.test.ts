import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { auditEvents, bookings } from "@/db/schema";
import { markAttendance, listMyCoachedClasses } from "@/server/data/attendance";
import { cancelClass } from "@/server/data/class-ops";
import { createClass, createUser, insertBooking } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const UNKNOWN = "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f";

let admin: U, staff: U, coach: U, otherCoach: U, member: U;

beforeEach(async () => {
  admin = await createUser("admin");
  staff = await createUser("staff");
  coach = await createUser("coach");
  otherCoach = await createUser("coach");
  member = await createUser("member");
});

async function bookingIn(startsInMs: number, coachId = coach.id) {
  const c = await createClass(coachId, { startsInMs });
  return { classId: c.id, bookingId: (await insertBooking(member.id, c.id)).id };
}

describe("markAttendance", () => {
  it("the class's coach marks attended, then no-show; repeating a mark changes nothing and is audited once", async () => {
    const { bookingId } = await bookingIn(-10 * MIN);
    expect(await markAttendance(as(coach), bookingId, { attendance: "attended" })).toEqual({ bookingId, attendance: "attended", changed: true });
    expect(await markAttendance(as(coach), bookingId, { attendance: "attended" })).toEqual({ bookingId, attendance: "attended", changed: false });
    expect(await markAttendance(as(coach), bookingId, { attendance: "no_show" })).toMatchObject({ attendance: "no_show", changed: true });

    const [row] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
    expect(row).toMatchObject({ attendance: "no_show", attendanceMarkedBy: coach.id, attendanceMarkedAt: expect.any(Date) });
    const events = await db.select().from(auditEvents).where(eq(auditEvents.action, "attendance.marked"));
    expect(events.map((e) => e.metadata)).toEqual(
      expect.arrayContaining([{ bookingId, attendance: "attended" }, { bookingId, attendance: "no_show" }]),
    );
    expect(events).toHaveLength(2);
  });

  it("only from 15 minutes before the start until 24 hours after the end", async () => {
    const early = await bookingIn(HOUR);
    await expect(markAttendance(as(coach), early.bookingId, { attendance: "attended" })).rejects.toMatchObject({ status: 409, code: "attendance_window_closed" });
    const soon = await bookingIn(10 * MIN);
    await expect(markAttendance(as(coach), soon.bookingId, { attendance: "attended" })).resolves.toMatchObject({ changed: true });
    const late = await bookingIn(-26 * HOUR); // ended 25 h ago
    await expect(markAttendance(as(coach), late.bookingId, { attendance: "no_show" })).rejects.toMatchObject({ status: 409, code: "attendance_window_closed" });
    const lastCall = await bookingIn(-24 * HOUR); // ended 23 h ago
    await expect(markAttendance(as(coach), lastCall.bookingId, { attendance: "no_show" })).resolves.toMatchObject({ changed: true });
  });

  it("another coach's booking, unknown and malformed ids are 404; members and staff are 403; admins may mark any", async () => {
    const { bookingId } = await bookingIn(-10 * MIN);
    await expect(markAttendance(as(otherCoach), bookingId, { attendance: "attended" })).rejects.toMatchObject({ status: 404 });
    await expect(markAttendance(as(coach), UNKNOWN, { attendance: "attended" })).rejects.toMatchObject({ status: 404 });
    await expect(markAttendance(as(coach), "x", { attendance: "attended" })).rejects.toMatchObject({ status: 404 });
    for (const u of [member, staff]) await expect(markAttendance(as(u), bookingId, { attendance: "attended" })).rejects.toMatchObject({ status: 403 });
    await expect(markAttendance(as(admin), bookingId, { attendance: "attended" })).resolves.toMatchObject({ changed: true });
  });

  it("cancelled bookings cannot be marked; strict input", async () => {
    const { classId, bookingId } = await bookingIn(20 * MIN);
    await expect(markAttendance(as(coach), bookingId, { attendance: "late" })).rejects.toThrow();
    await expect(markAttendance(as(coach), bookingId, { attendance: "attended", userId: member.id })).rejects.toThrow();
    await cancelClass(as(admin), classId, { reason: "Coach ill" });
    await expect(markAttendance(as(coach), bookingId, { attendance: "attended" })).rejects.toMatchObject({ status: 409, code: "booking_cancelled" });
  });
});

describe("listMyCoachedClasses", () => {
  it("today and the next 7 days of the coach's own classes, with member names only", async () => {
    const mine = await bookingIn(2 * HOUR);
    await bookingIn(2 * HOUR, otherCoach.id);
    await createClass(coach.id, { startsInMs: 9 * 24 * HOUR }); // beyond the window

    const classes = await listMyCoachedClasses(as(coach));
    expect(classes.map((c) => c.id)).toEqual([mine.classId]);
    expect(classes[0].roster).toEqual([{ bookingId: mine.bookingId, name: expect.any(String), attendance: null }]);
    expect(JSON.stringify(classes)).not.toMatch(/@/); // no emails
  });

  it("is for coaches (and admins viewing their own); members and staff get 403", async () => {
    for (const u of [member, staff]) await expect(listMyCoachedClasses(as(u))).rejects.toMatchObject({ status: 403 });
  });
});
