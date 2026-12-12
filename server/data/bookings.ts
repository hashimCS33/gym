import "server-only";
import { and, count, desc, eq, gt, lte, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Tx } from "@/db/client";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { fail, ok, type BookingDto, type BookingResult } from "@/lib/booking-result";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { isUniqueViolation, notFound } from "@/server/errors";
import type { IdempotencyScope } from "@/server/request-hash";
import { bookClassInputSchema, cancelBookingInputSchema, idSchema, parseIdOr404 } from "@/server/validation";
import { LOCKING_TX_CONCURRENCY, withIdempotentTx } from "./idempotent-tx";

const bookingColumns = {
  id: bookings.id,
  userId: bookings.userId,
  classId: bookings.classId,
  status: bookings.status,
  cancelledAt: bookings.cancelledAt,
  createdAt: bookings.createdAt,
};

type BookingRow = { [K in keyof typeof bookingColumns]: (typeof bookings.$inferSelect)[K] };

function toBookingDto(row: BookingRow): BookingDto {
  return {
    id: row.id,
    userId: row.userId,
    classId: row.classId,
    status: row.status,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Ownership scope; cross-user access only with the explicit `:any` permission. */
function bookingScope(user: SessionUser, id: string, anyPermission: "booking:read:any" | "booking:cancel:any"): SQL {
  return can(user.role, anyPermission)
    ? eq(bookings.id, id)
    : (and(eq(bookings.id, id), eq(bookings.userId, user.id)) as SQL);
}

export async function listMyBookings(user: SessionUser) {
  assertCanAny(user.role, "booking:read:own");
  return db
    .select({
      ...bookingColumns,
      cancellationSource: bookings.cancellationSource,
      classTitle: gymClasses.title,
      classStartsAt: gymClasses.startsAt,
      classEndsAt: gymClasses.endsAt,
      classType: gymClasses.type,
      room: gymClasses.room,
      coachName: users.name,
    })
    .from(bookings)
    .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
    .innerJoin(users, eq(users.id, gymClasses.coachId))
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

/** Kept for callers and tests: booking mutations share the process-wide locking-transaction cap. */
export const BOOKING_TX_CONCURRENCY = LOCKING_TX_CONCURRENCY;

/** Booking mutations: idempotency key → class row (FOR UPDATE) → booking rows (see `withIdempotentTx`). */
function bookingTx(
  user: SessionUser,
  scope: IdempotencyScope,
  key: string,
  payload: Record<string, string>,
  work: (tx: Tx) => Promise<BookingResult>,
): Promise<BookingResult> {
  return withIdempotentTx(user, scope, key, payload, work, {
    busy: () => fail("BUSY", 1),
    mismatch: () => fail("IDEMPOTENCY_MISMATCH"),
    label: `booking ${scope}`,
  });
}

/**
 * Books a class for the session user. Input: `{ classId, idempotencyKey }` (both UUIDs, strict).
 * Checks, in order: active membership, not started, not already booked, seats left.
 */
export async function bookClass(user: SessionUser, input: unknown): Promise<BookingResult> {
  if (!can(user.role, "booking:create:own")) return fail("FORBIDDEN");
  const { classId, idempotencyKey } = bookClassInputSchema.parse(input);

  return bookingTx(user, "booking.create", idempotencyKey, { classId }, async (tx) => {
    // Lock order: membership (FOR SHARE) before the class row. A pause, cancellation or deactivation holds the
    // membership FOR NO KEY UPDATE while it releases bookings, so a booking can neither slip in during that
    // nor commit after it; once it commits, this re-reads the row and finds it no longer active.
    const now = new Date();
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
      .limit(1)
      .for("share");

    const [gymClass] = await tx
      .select({ id: gymClasses.id, startsAt: gymClasses.startsAt, capacity: gymClasses.capacity, cancelledAt: gymClasses.cancelledAt })
      .from(gymClasses)
      .where(eq(gymClasses.id, classId))
      .for("update");
    // Same result order as before: an unknown class is NOT_FOUND even without a membership.
    if (!gymClass) return fail("NOT_FOUND");
    if (!membership) return fail("FORBIDDEN");
    // Under the class lock: `cancelClass` holds it while cancelling, so no booking commits after it.
    if (gymClass.cancelledAt) return fail("CLASS_CANCELLED");

    if (gymClass.startsAt <= now) return fail("CLASS_STARTED");

    const [existing] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(eq(bookings.classId, classId), eq(bookings.userId, user.id), eq(bookings.status, "booked")))
      .limit(1);
    if (existing) return fail("ALREADY_BOOKED");

    // Exact under the class row lock: every writer of this class's bookings holds it.
    const [{ booked }] = await tx
      .select({ booked: count() })
      .from(bookings)
      .where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));
    if (booked >= gymClass.capacity) return fail("CLASS_FULL");

    try {
      // Savepoint: a unique violation (backstop for any writer that skipped the lock) rolls back only
      // the insert, so the ALREADY_BOOKED result can still be stored and committed.
      const row = await tx.transaction(async (sp) => {
        const [inserted] = await sp.insert(bookings).values({ userId: user.id, classId }).returning(bookingColumns);
        return inserted;
      });
      return ok(toBookingDto(row), 201);
    } catch (error) {
      if (isUniqueViolation(error, "bookings_user_class_booked_uniq")) return fail("ALREADY_BOOKED");
      throw error;
    }
  });
}

/**
 * Cancels a booking. Input: `{ bookingId, idempotencyKey }`. Members can only cancel their own bookings
 * (foreign or unknown ids are 404) and only before the class starts (409 CLASS_STARTED); admins hold the
 * explicit `booking:cancel:any`. Cancelling an already cancelled booking succeeds with the same booking.
 */
export async function cancelMyBooking(user: SessionUser, input: unknown): Promise<BookingResult> {
  if (!can(user.role, "booking:cancel:own") && !can(user.role, "booking:cancel:any")) return fail("FORBIDDEN");
  const { bookingId, idempotencyKey } = cancelBookingInputSchema.parse(input);
  if (!idSchema.safeParse(bookingId).success) return fail("NOT_FOUND");
  const scope = bookingScope(user, bookingId, "booking:cancel:any");

  return bookingTx(user, "booking.cancel", idempotencyKey, { bookingId }, async (tx) => {
    // Unlocked read of the (immutable) class id, so the class row can be locked first.
    const [target] = await tx.select({ classId: bookings.classId }).from(bookings).where(scope).limit(1);
    if (!target) return fail("NOT_FOUND");

    const [gymClass] = await tx
      .select({ startsAt: gymClasses.startsAt })
      .from(gymClasses)
      .where(eq(gymClasses.id, target.classId))
      .for("update");

    const [booking] = await tx
      .select({ ...bookingColumns, attendance: bookings.attendance })
      .from(bookings)
      .where(scope)
      .for("update");
    if (!booking) return fail("NOT_FOUND");
    if (booking.status === "cancelled") return ok(toBookingDto(booking));
    // Members cannot release a spot once the class has started; admins (`:any`) can, for corrections.
    if (!can(user.role, "booking:cancel:any") && gymClass.startsAt <= new Date()) return fail("CLASS_STARTED");
    // Recorded attendance (marking opens 15 minutes before the start) is history: never cancel it away.
    if (booking.attendance !== null) return fail("ATTENDANCE_RECORDED");

    const [updated] = await tx
      .update(bookings)
      .set({ status: "cancelled", cancelledAt: new Date(), cancellationSource: booking.userId === user.id ? "member" : "staff" })
      .where(eq(bookings.id, booking.id))
      .returning(bookingColumns);
    return ok(toBookingDto(updated));
  });
}
