import "server-only";
import { and, count, desc, eq, gt, lte, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, memberships } from "@/db/schema";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { AppError, isUniqueViolation, notFound } from "@/server/errors";
import { bookClassSchema, parseIdOr404 } from "@/server/validation";

const bookingColumns = {
  id: bookings.id,
  userId: bookings.userId,
  classId: bookings.classId,
  status: bookings.status,
  cancelledAt: bookings.cancelledAt,
  createdAt: bookings.createdAt,
};

/** Ownership scope; cross-user access only with the explicit `:any` permission. */
function bookingScope(user: SessionUser, id: string, anyPermission: "booking:read:any" | "booking:cancel:any"): SQL {
  return can(user.role, anyPermission)
    ? eq(bookings.id, id)
    : (and(eq(bookings.id, id), eq(bookings.userId, user.id)) as SQL);
}

export async function listMyBookings(user: SessionUser) {
  assertCanAny(user.role, "booking:read:own");
  return db
    .select({ ...bookingColumns, classTitle: gymClasses.title, classStartsAt: gymClasses.startsAt })
    .from(bookings)
    .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
    .where(eq(bookings.userId, user.id))
    .orderBy(desc(bookings.createdAt))
    .limit(100);
}

export async function getBooking(user: SessionUser, bookingId: unknown) {
  assertCanAny(user.role, "booking:read:own", "booking:read:any");
  const id = parseIdOr404(bookingId);
  const [row] = await db
    .select(bookingColumns)
    .from(bookings)
    .where(bookingScope(user, id, "booking:read:any"))
    .limit(1);
  if (!row) throw notFound();
  return row;
}

export async function cancelMyBooking(user: SessionUser, bookingId: unknown) {
  assertCanAny(user.role, "booking:cancel:own", "booking:cancel:any");
  const id = parseIdOr404(bookingId);
  const scope = bookingScope(user, id, "booking:cancel:any");

  const [row] = await db
    .update(bookings)
    .set({ status: "cancelled", cancelledAt: new Date() })
    .where(and(scope, eq(bookings.status, "booked")))
    .returning(bookingColumns);
  if (row) return row;

  const [visible] = await db.select({ id: bookings.id }).from(bookings).where(scope).limit(1);
  throw visible ? new AppError(409, "booking_not_active") : notFound();
}

/**
 * Books a class in one transaction. The class row is locked (FOR UPDATE), so concurrent bookings
 * for the same class are serialized and the capacity count is exact. Double booking is enforced
 * by the partial unique index `bookings_user_class_booked_uniq`, mapped to 409.
 */
export async function bookClass(user: SessionUser, input: unknown) {
  assertCanAny(user.role, "booking:create:own");
  const { classId } = bookClassSchema.parse(input);

  try {
    return await db.transaction(async (tx) => {
      const [gymClass] = await tx
        .select({ id: gymClasses.id, startsAt: gymClasses.startsAt, capacity: gymClasses.capacity })
        .from(gymClasses)
        .where(eq(gymClasses.id, classId))
        .for("update");
      if (!gymClass) throw notFound();

      const now = new Date();
      if (gymClass.startsAt <= now) throw new AppError(409, "class_already_started");

      const [membership] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, user.id),
            eq(memberships.status, "active"),
            lte(memberships.startsAt, now),
            gt(memberships.endsAt, now),
          ),
        )
        .limit(1);
      if (!membership) throw new AppError(403, "membership_required");

      // Insert first: a duplicate fails on the unique index before capacity is considered.
      const [booking] = await tx.insert(bookings).values({ userId: user.id, classId }).returning(bookingColumns);

      const [{ booked }] = await tx
        .select({ booked: count() })
        .from(bookings)
        .where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));
      if (booked > gymClass.capacity) throw new AppError(409, "class_full"); // rolls back the insert

      return booking;
    });
  } catch (error) {
    if (isUniqueViolation(error, "bookings_user_class_booked_uniq")) throw new AppError(409, "already_booked");
    throw error;
  }
}
