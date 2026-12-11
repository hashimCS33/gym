import "server-only";
import { and, asc, eq, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, users } from "@/db/schema";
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
};

export async function createClass(user: SessionUser, input: unknown) {
  assertCanAny(user.role, "class:create");
  const data = createClassSchema.parse(input);
  if (data.startsAt <= new Date()) throw new AppError(422, "starts_in_past");

  const [coach] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, data.coachId), eq(users.role, "coach")))
    .limit(1);
  if (!coach) throw new AppError(422, "invalid_coach");

  const [row] = await db.insert(gymClasses).values(data).returning(classColumns);
  return row;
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
