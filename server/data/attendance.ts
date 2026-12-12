import "server-only";
import { and, asc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { attendanceStatus, bookings, gymClasses, users } from "@/db/schema";
import { attendanceWindow } from "@/lib/attendance";
import { dayKey, dayRange, nextDays } from "@/lib/gym-time";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { notFound } from "@/server/errors";
import { parseIdOr404 } from "@/server/validation";
import { recordAudit } from "./audit";
import { withLockedTx } from "./idempotent-tx";
import { busyError, opsError } from "./ops-tx";

const markAttendanceSchema = z.strictObject({ attendance: z.enum(attendanceStatus.enumValues) });

const busy = (): never => {
  throw busyError();
};

/**
 * Marks a booking attended or no-show. Coaches only for classes they coach (anything else is 404); admins any.
 * Open from 15 minutes before the start until 24 hours after the end. The class row lock serializes marks with
 * cancellations; repeating the current mark changes nothing (and records nothing).
 */
export async function markAttendance(user: SessionUser, bookingId: unknown, input: unknown) {
  assertCanAny(user.role, "attendance:mark:own", "attendance:mark:any");
  const id = parseIdOr404(bookingId);
  const { attendance } = markAttendanceSchema.parse(input);
  const any = can(user.role, "attendance:mark:any");

  const scope: SQL = any ? eq(bookings.id, id) : (and(eq(bookings.id, id), eq(gymClasses.coachId, user.id)) as SQL);
  const [target] = await db
    .select({ classId: bookings.classId })
    .from(bookings)
    .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
    .where(scope)
    .limit(1);
  if (!target) throw notFound();

  return withLockedTx(
    "attendance.mark",
    async (tx) => {
      const [cls] = await tx
        .select({ startsAt: gymClasses.startsAt, endsAt: gymClasses.endsAt, coachId: gymClasses.coachId })
        .from(gymClasses)
        .where(eq(gymClasses.id, target.classId))
        .for("update");
      // Re-check the scope under the lock: the class may have been handed to another coach meanwhile.
      if (!cls || (!any && cls.coachId !== user.id)) throw notFound();
      const [booking] = await tx
        .select({ status: bookings.status, attendance: bookings.attendance })
        .from(bookings)
        .where(eq(bookings.id, id))
        .for("update");
      if (!booking) throw notFound();
      if (booking.status !== "booked") throw opsError("BOOKING_CANCELLED");
      const now = new Date();
      if (attendanceWindow(cls, now) !== "open") throw opsError("ATTENDANCE_WINDOW_CLOSED");
      if (booking.attendance === attendance) return { bookingId: id, attendance, changed: false };

      await tx.update(bookings).set({ attendance, attendanceMarkedAt: now, attendanceMarkedBy: user.id }).where(eq(bookings.id, id));
      await recordAudit(tx, { actorId: user.id, action: "attendance.marked", targetType: "booking", targetId: id, metadata: { bookingId: id, attendance } });
      return { bookingId: id, attendance, changed: true };
    },
    busy,
  );
}

/** The caller's own classes from the start of today through the next 7 days, each with its roster (names only). */
export async function listMyCoachedClasses(user: SessionUser) {
  assertCanAny(user.role, "roster:read:own", "roster:read:any");
  const today = dayKey(new Date());
  const from = dayRange(today).from;
  const to = dayRange(nextDays(today, 8)[7]).to;

  const classes = await db
    .select({
      id: gymClasses.id,
      title: gymClasses.title,
      type: gymClasses.type,
      room: gymClasses.room,
      startsAt: gymClasses.startsAt,
      endsAt: gymClasses.endsAt,
      capacity: gymClasses.capacity,
      cancelledAt: gymClasses.cancelledAt,
      cancelReason: gymClasses.cancelReason,
    })
    .from(gymClasses)
    .where(and(eq(gymClasses.coachId, user.id), gte(gymClasses.startsAt, from), lt(gymClasses.startsAt, to)))
    .orderBy(asc(gymClasses.startsAt))
    .limit(100);
  if (classes.length === 0) return [];

  const rows = await db
    .select({ classId: bookings.classId, bookingId: bookings.id, name: users.name, attendance: bookings.attendance })
    .from(bookings)
    .innerJoin(users, eq(users.id, bookings.userId))
    .where(and(inArray(bookings.classId, classes.map((c) => c.id)), eq(bookings.status, "booked")))
    .orderBy(asc(users.name), asc(bookings.id));

  return classes.map((c) => ({
    ...c,
    roster: rows.filter((r) => r.classId === c.id).map(({ bookingId, name, attendance }) => ({ bookingId, name, attendance })),
  }));
}

export type CoachedClass = Awaited<ReturnType<typeof listMyCoachedClasses>>[number];
