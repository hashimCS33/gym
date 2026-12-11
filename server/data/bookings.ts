import "server-only";
import { and, count, desc, eq, gt, lte, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Tx } from "@/db/client";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { fail, ok, type BookingDto, type BookingResult } from "@/lib/booking-result";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { isUniqueViolation, notFound, pgErrorCode, safeErrorSummary } from "@/server/errors";
import { requestHash, type IdempotencyScope } from "@/server/request-hash";
import { bookClassInputSchema, cancelBookingInputSchema, idSchema, parseIdOr404 } from "@/server/validation";
import { claimKey, storeResult } from "./idempotency";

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

/** lock_not_available, query_canceled (statement_timeout), deadlock_detected, serialization_failure. */
const TRANSIENT_PG_CODES = new Set(["55P03", "57014", "40P01", "40001"]);

/**
 * Runs one idempotent booking mutation in a single READ COMMITTED transaction:
 * claim the key → `work` (which locks the class row, then touches bookings) → store the result → commit.
 *
 * - Replays return the stored result without doing any work; a key reused with another payload is 422.
 * - Business rejections are returned (not thrown), so they commit with their stored response and replay.
 * - Unexpected errors roll everything back, including the key, so the client can retry with it.
 *   Lock/statement timeouts and deadlocks become `BUSY` (503, Retry-After); anything else is rethrown.
 *
 * Lock order on every path: idempotency key → class row (FOR UPDATE) → booking rows. Same-key requests
 * serialize on the key; different keys for one class serialize on the class row; no cycle is possible.
 */
async function withIdempotentTx(
  user: SessionUser,
  scope: IdempotencyScope,
  key: string,
  payload: Record<string, string>,
  work: (tx: Tx) => Promise<BookingResult>,
): Promise<BookingResult> {
  const hash = requestHash(scope, payload);
  try {
    return await db.transaction(
      async (tx) => {
        // Fail fast with BUSY instead of piling up connections (SET takes no bind parameters, so literals).
        await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
        await tx.execute(sql`SET LOCAL statement_timeout = '10s'`);

        const claim = await claimKey(tx, { userId: user.id, scope, key, hash });
        if (claim.kind === "replay") return claim.result as BookingResult;
        if (claim.kind === "mismatch") return fail("IDEMPOTENCY_MISMATCH");
        if (claim.kind === "in-flight") return fail("BUSY", 1);

        const result = await work(tx);
        await storeResult(tx, claim.id, result);
        return result;
      },
      { isolationLevel: "read committed" },
    );
  } catch (error) {
    const code = pgErrorCode(error);
    if (code && TRANSIENT_PG_CODES.has(code)) {
      console.warn(`booking ${scope} rolled back (transient)`, safeErrorSummary(error));
      return fail("BUSY", 1);
    }
    throw error;
  }
}

/**
 * Books a class for the session user. Input: `{ classId, idempotencyKey }` (both UUIDs, strict).
 * Checks, in order: active membership, not started, not already booked, seats left.
 */
export async function bookClass(user: SessionUser, input: unknown): Promise<BookingResult> {
  if (!can(user.role, "booking:create:own")) return fail("FORBIDDEN");
  const { classId, idempotencyKey } = bookClassInputSchema.parse(input);

  return withIdempotentTx(user, "booking.create", idempotencyKey, { classId }, async (tx) => {
    const [gymClass] = await tx
      .select({ id: gymClasses.id, startsAt: gymClasses.startsAt, capacity: gymClasses.capacity })
      .from(gymClasses)
      .where(eq(gymClasses.id, classId))
      .for("update");
    if (!gymClass) return fail("NOT_FOUND");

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
      .limit(1);
    if (!membership) return fail("FORBIDDEN");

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
 * (foreign or unknown ids are 404); admins hold the explicit `booking:cancel:any`. Cancelling an already
 * cancelled booking succeeds with the same booking (idempotent).
 */
export async function cancelMyBooking(user: SessionUser, input: unknown): Promise<BookingResult> {
  if (!can(user.role, "booking:cancel:own") && !can(user.role, "booking:cancel:any")) return fail("FORBIDDEN");
  const { bookingId, idempotencyKey } = cancelBookingInputSchema.parse(input);
  if (!idSchema.safeParse(bookingId).success) return fail("NOT_FOUND");
  const scope = bookingScope(user, bookingId, "booking:cancel:any");

  return withIdempotentTx(user, "booking.cancel", idempotencyKey, { bookingId }, async (tx) => {
    // Unlocked read of the (immutable) class id, so the class row can be locked first.
    const [target] = await tx.select({ classId: bookings.classId }).from(bookings).where(scope).limit(1);
    if (!target) return fail("NOT_FOUND");

    await tx.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.id, target.classId)).for("update");

    const [booking] = await tx.select(bookingColumns).from(bookings).where(scope).for("update");
    if (!booking) return fail("NOT_FOUND");
    if (booking.status === "cancelled") return ok(toBookingDto(booking));

    const [updated] = await tx
      .update(bookings)
      .set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(bookings.id, booking.id))
      .returning(bookingColumns);
    return ok(toBookingDto(updated));
  });
}
