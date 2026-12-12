import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db";
import type { Tx } from "@/db/client";
import { bookings, gymClasses, users } from "@/db/schema";
import { weeklyOccurrences } from "@/lib/class-series";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { notFound } from "@/server/errors";
import { cancelClassSchema, createClassSeriesSchema, parseIdOr404, updateClassSchema } from "@/server/validation";
import { recordAudit } from "./audit";
import { withLockedTx } from "./idempotent-tx";
import { busyError, opsError } from "./ops-tx";

// Admin class operations. Lock order (global): users row → gym_classes row (FOR UPDATE) → bookings. A coach row
// is locked FOR SHARE before the class, so a class is never handed to a coach being deactivated or demoted
// (those lock the coach FOR NO KEY UPDATE and then check upcoming classes).

const classColumns = {
  id: gymClasses.id,
  title: gymClasses.title,
  type: gymClasses.type,
  room: gymClasses.room,
  coachId: gymClasses.coachId,
  startsAt: gymClasses.startsAt,
  endsAt: gymClasses.endsAt,
  capacity: gymClasses.capacity,
  cancelledAt: gymClasses.cancelledAt,
  cancelReason: gymClasses.cancelReason,
  seriesId: gymClasses.seriesId,
};

const busy = (): never => {
  throw busyError();
};

async function lockActiveCoach(tx: Tx, coachId: string) {
  const [coach] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, coachId), eq(users.role, "coach"), isNull(users.deactivatedAt)))
    .for("share");
  if (!coach) throw opsError("INVALID_COACH");
}

async function lockClass(tx: Tx, id: string) {
  const [row] = await tx.select(classColumns).from(gymClasses).where(eq(gymClasses.id, id)).for("update");
  if (!row) throw notFound();
  return row;
}

/** Coaches a class can be given to (admin forms). */
export async function listCoaches(admin: SessionUser) {
  assertCanAny(admin.role, "class:manage");
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.role, "coach"), isNull(users.deactivatedAt)))
    .orderBy(asc(users.name))
    .limit(200);
}

const EDITABLE = ["title", "type", "room", "coachId", "startsAt", "endsAt", "capacity"] as const;

/**
 * Edits a future, non-cancelled class (admin). Capacity can't drop below the booked count (exact under the class
 * lock, which every booking writer holds); merged times must stay in the future with the end after the start.
 */
export async function updateClass(admin: SessionUser, classId: unknown, input: unknown) {
  assertCanAny(admin.role, "class:manage");
  const id = parseIdOr404(classId);
  const changes = updateClassSchema.parse(input);

  return withLockedTx(
    "class.update",
    async (tx) => {
      if (changes.coachId) await lockActiveCoach(tx, changes.coachId);
      const current = await lockClass(tx, id);
      const now = new Date();
      if (current.cancelledAt) throw opsError("CLASS_CANCELLED");
      if (current.startsAt <= now) throw opsError("CLASS_STARTED");

      const startsAt = changes.startsAt ?? current.startsAt;
      const endsAt = changes.endsAt ?? current.endsAt;
      if (startsAt <= now) throw opsError("STARTS_IN_PAST");
      if (endsAt <= startsAt) throw opsError("INVALID_TIMES");
      if (changes.capacity !== undefined && changes.capacity < current.capacity) {
        const [{ booked }] = await tx
          .select({ booked: count() })
          .from(bookings)
          .where(and(eq(bookings.classId, id), eq(bookings.status, "booked")));
        if (changes.capacity < booked) throw opsError("CAPACITY_BELOW_BOOKED");
      }

      const fields = EDITABLE.filter((f) => {
        const next = changes[f];
        if (next === undefined) return false;
        const prev = current[f];
        return next instanceof Date && prev instanceof Date ? next.getTime() !== prev.getTime() : next !== prev;
      });
      if (fields.length === 0) return current;

      const [updated] = await tx
        .update(gymClasses)
        .set({
          title: changes.title,
          type: changes.type,
          room: changes.room,
          coachId: changes.coachId,
          startsAt: changes.startsAt,
          endsAt: changes.endsAt,
          capacity: changes.capacity,
        })
        .where(eq(gymClasses.id, id))
        .returning(classColumns);
      await recordAudit(tx, { actorId: admin.id, action: "class.updated", targetType: "class", targetId: id, metadata: { fields } });
      return updated;
    },
    busy,
  );
}

/**
 * Cancels a future class (admin) and every booking on it (source `class_cancelled`), in one transaction under
 * the class lock, so no booking can commit afterwards (`bookClass` re-checks `cancelled_at` under that lock).
 * Cancelling an already cancelled class changes nothing. Once attendance is recorded on any booking (from 15
 * minutes before the start) the class is happening: 409 ATTENDANCE_RECORDED, so that history is never erased.
 */
export async function cancelClass(admin: SessionUser, classId: unknown, input: unknown) {
  assertCanAny(admin.role, "class:manage");
  const id = parseIdOr404(classId);
  const { reason } = cancelClassSchema.parse(input);

  return withLockedTx(
    "class.cancel",
    async (tx) => {
      const current = await lockClass(tx, id);
      if (current.cancelledAt) return { changed: false, releasedBookings: 0 };
      const now = new Date();
      if (current.startsAt <= now) throw opsError("CLASS_STARTED");
      const [marked] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.classId, id), eq(bookings.status, "booked"), isNotNull(bookings.attendance)))
        .limit(1);
      if (marked) throw opsError("ATTENDANCE_RECORDED");

      const released = await tx
        .update(bookings)
        .set({ status: "cancelled", cancelledAt: now, cancellationSource: "class_cancelled" })
        .where(and(eq(bookings.classId, id), eq(bookings.status, "booked")))
        .returning({ id: bookings.id });
      await tx.update(gymClasses).set({ cancelledAt: now, cancelReason: reason }).where(eq(gymClasses.id, id));
      await recordAudit(tx, {
        actorId: admin.id,
        action: "class.cancelled",
        targetType: "class",
        targetId: id,
        metadata: { reason, releasedBookings: released.length },
      });
      return { changed: true, releasedBookings: released.length };
    },
    busy,
  );
}

/** Weekly series (admin): 2–12 classes in one transaction, sharing a `series_id`. Audited once. */
export async function createClassSeries(admin: SessionUser, input: unknown) {
  assertCanAny(admin.role, "class:manage");
  const { weeks, startsAt, endsAt, ...fields } = createClassSeriesSchema.parse(input);
  if (startsAt <= new Date()) throw opsError("STARTS_IN_PAST");
  const seriesId = randomUUID();

  return withLockedTx(
    "class.series",
    async (tx) => {
      await lockActiveCoach(tx, fields.coachId);
      const rows = await tx
        .insert(gymClasses)
        .values(weeklyOccurrences(startsAt, endsAt, weeks).map((o) => ({ ...fields, ...o, seriesId })))
        .returning({ id: gymClasses.id, startsAt: gymClasses.startsAt });
      const classIds = rows.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).map((r) => r.id);
      await recordAudit(tx, {
        actorId: admin.id,
        action: "class.series_created",
        targetType: "class",
        targetId: classIds[0],
        metadata: { seriesId, occurrences: weeks },
      });
      return { seriesId, classIds };
    },
    busy,
  );
}
