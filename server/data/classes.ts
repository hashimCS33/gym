import "server-only";
import { and, asc, eq, gte, isNull, lt, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, users, type ClassType } from "@/db/schema";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { AppError, notFound } from "@/server/errors";
import { createClassSchema, parseIdOr404 } from "@/server/validation";

const classColumns = {
  id: gymClasses.id,
  title: gymClasses.title,
  coachId: gymClasses.coachId,
  startsAt: gymClasses.startsAt,
  endsAt: gymClasses.endsAt,
  capacity: gymClasses.capacity,
  type: gymClasses.type,
  room: gymClasses.room,
  cancelledAt: gymClasses.cancelledAt,
  cancelReason: gymClasses.cancelReason,
};

export async function createClass(user: SessionUser, input: unknown) {
  assertCanAny(user.role, "class:create");
  const data = createClassSchema.parse(input);
  if (data.startsAt <= new Date()) throw new AppError(422, "starts_in_past");

  // FOR SHARE on the coach row conflicts with a role change's FOR NO KEY UPDATE: a class is never assigned
  // to a coach whose demotion is in flight (that change re-checks upcoming classes under its lock).
  return db.transaction(async (tx) => {
    const [coach] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, data.coachId), eq(users.role, "coach"), isNull(users.deactivatedAt)))
      .for("share");
    if (!coach) throw new AppError(422, "invalid_coach");

    const [row] = await tx.insert(gymClasses).values(data).returning(classColumns);
    return row;
  });
}

/** Roster of booked members. Coaches only see classes they coach; foreign classes are 404. */
export async function listMyClassRoster(user: SessionUser, classId: unknown) {
  assertCanAny(user.role, "roster:read:own", "roster:read:any");
  const id = parseIdOr404(classId);
  const scope: SQL = can(user.role, "roster:read:any")
    ? eq(gymClasses.id, id)
    : (and(eq(gymClasses.id, id), eq(gymClasses.coachId, user.id)) as SQL);

  const [gymClass] = await db.select(classColumns).from(gymClasses).where(scope).limit(1);
  if (!gymClass) throw notFound();

  const roster = await db
    .select({ bookingId: bookings.id, userId: users.id, name: users.name, bookedAt: bookings.createdAt })
    .from(bookings)
    .innerJoin(users, eq(users.id, bookings.userId))
    .where(and(eq(bookings.classId, id), eq(bookings.status, "booked")))
    .orderBy(asc(bookings.createdAt));

  return { class: gymClass, roster };
}

/**
 * Schedule columns for members: coach name only (no email), seat counts from the server, and the caller's
 * own active booking id. Correlated subqueries use the `bookings_class_status_idx` and partial unique indexes.
 */
function scheduleColumns(user: SessionUser) {
  return {
    ...classColumns,
    coachName: users.name,
    bookedCount: sql<number>`(
      select count(*)::int from ${bookings}
      where ${bookings.classId} = ${gymClasses.id} and ${bookings.status} = 'booked'
    )`.mapWith(Number),
    myBookingId: sql<string | null>`(
      select ${bookings.id} from ${bookings}
      where ${bookings.classId} = ${gymClasses.id} and ${bookings.userId} = ${user.id} and ${bookings.status} = 'booked'
      limit 1
    )`,
  };
}

export type ScheduleClass = Awaited<ReturnType<typeof listSchedule>>[number];

/** Classes starting in `[from, to)`, optionally of one type, earliest first. */
export async function listSchedule(user: SessionUser, range: { from: Date; to: Date; type?: ClassType }) {
  assertCanAny(user.role, "schedule:read:own");
  const filters: SQL[] = [gte(gymClasses.startsAt, range.from), lt(gymClasses.startsAt, range.to)];
  if (range.type) filters.push(eq(gymClasses.type, range.type));
  return db
    .select(scheduleColumns(user))
    .from(gymClasses)
    .innerJoin(users, eq(users.id, gymClasses.coachId))
    .where(and(...filters))
    .orderBy(asc(gymClasses.startsAt))
    .limit(200);
}

/** One class with seat counts. Malformed or unknown ids are 404. */
export async function getClassDetail(user: SessionUser, classId: unknown): Promise<ScheduleClass> {
  assertCanAny(user.role, "schedule:read:own");
  const id = parseIdOr404(classId);
  const [row] = await db
    .select(scheduleColumns(user))
    .from(gymClasses)
    .innerJoin(users, eq(users.id, gymClasses.coachId))
    .where(eq(gymClasses.id, id))
    .limit(1);
  if (!row) throw notFound();
  return row;
}
