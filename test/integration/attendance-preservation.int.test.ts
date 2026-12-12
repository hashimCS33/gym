import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { bookings, gymClasses } from "@/db/schema";
import { dayKey, nextDays } from "@/lib/gym-time";
import type { OpsResult } from "@/lib/ops-result";
import { markAttendance } from "@/server/data/attendance";
import { cancelMyBooking } from "@/server/data/bookings";
import { cancelClass } from "@/server/data/class-ops";
import { deactivateMember } from "@/server/data/members";
import { cancelMembership, pauseMembership } from "@/server/data/membership-lifecycle";
import { createActiveMembership, createClass, createUser, insertBooking, newKey } from "./helpers";

// Attendance can be marked from 15 minutes before a class starts, while the class still counts as "future"
// for every cancel path. A recorded attendance is history: no cancel path may erase it or trip the
// `bookings_attendance_only_when_booked` CHECK.

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

function data<T>(r: OpsResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}`);
  return r.data;
}

let admin: U, staff: U, coach: U, member: U;
let marked: string, upcoming: string, markedClass: string;

beforeEach(async () => {
  admin = await createUser("admin");
  staff = await createUser("staff");
  coach = await createUser("coach");
  member = await createUser("member");
  await createActiveMembership(member.id);

  const soon = await createClass(coach.id, { startsInMs: 10 * MIN }); // inside the attendance window
  markedClass = soon.id;
  marked = (await insertBooking(member.id, soon.id)).id;
  await markAttendance(as(coach), marked, { attendance: "attended" });
  upcoming = (await insertBooking(member.id, (await createClass(coach.id, { startsInMs: DAY })).id)).id;
});

async function booking(id: string) {
  const [row] = await db
    .select({ status: bookings.status, attendance: bookings.attendance, markedBy: bookings.attendanceMarkedBy })
    .from(bookings)
    .where(eq(bookings.id, id));
  return row;
}

async function expectMarkedKeptAndUpcomingReleased(releasedBookings: number) {
  expect(releasedBookings).toBe(1);
  expect(await booking(marked)).toEqual({ status: "booked", attendance: "attended", markedBy: coach.id });
  expect(await booking(upcoming)).toMatchObject({ status: "cancelled", attendance: null });
}

describe("membership changes keep bookings whose attendance is recorded", () => {
  it("pausing releases only unmarked future bookings", async () => {
    const resumeOn = nextDays(dayKey(new Date()), 6)[5];
    const result = data(await pauseMembership(as(staff), member.id, { resumeOn }));
    await expectMarkedKeptAndUpcomingReleased(result.releasedBookings);
  });

  it("cancelling the membership releases only unmarked future bookings", async () => {
    const result = data(await cancelMembership(as(staff), member.id));
    await expectMarkedKeptAndUpcomingReleased(result.releasedBookings);
  });

  it("deactivating the account releases only unmarked future bookings", async () => {
    const result = data(await deactivateMember(as(admin), member.id));
    await expectMarkedKeptAndUpcomingReleased(result.releasedBookings);
  });
});

describe("cancelling a class or booking with recorded attendance is refused", () => {
  it("an admin cannot cancel a class once attendance is recorded; nothing changes", async () => {
    await expect(cancelClass(as(admin), markedClass, { reason: "Coach ill" })).rejects.toMatchObject({ status: 409, code: "attendance_recorded" });
    expect(await booking(marked)).toMatchObject({ status: "booked", attendance: "attended" });
    const [cls] = await db.select({ cancelledAt: gymClasses.cancelledAt }).from(gymClasses).where(eq(gymClasses.id, markedClass));
    expect(cls.cancelledAt).toBeNull();
  });

  it("the member cannot cancel a booking already marked attended", async () => {
    const result = await cancelMyBooking(as(member), { bookingId: marked, idempotencyKey: newKey() });
    expect(result).toEqual({ ok: false, code: "ATTENDANCE_RECORDED", status: 409 });
    expect(await booking(marked)).toMatchObject({ status: "booked", attendance: "attended" });
  });

  it("an admin correction after the start is refused too", async () => {
    await db.update(gymClasses).set({ startsAt: new Date(Date.now() - 5 * MIN) }).where(eq(gymClasses.id, markedClass));
    const result = await cancelMyBooking(as(admin), { bookingId: marked, idempotencyKey: newKey() });
    expect(result).toEqual({ ok: false, code: "ATTENDANCE_RECORDED", status: 409 });
    expect(await booking(marked)).toMatchObject({ status: "booked", attendance: "attended" });
  });
});
