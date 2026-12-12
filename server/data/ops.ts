import "server-only";
import { and, asc, count, eq, gt, gte, isNull, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { bookings, checkIns, gymClasses, memberships, users } from "@/db/schema";
import { dayKey, dayRange } from "@/lib/gym-time";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Front-desk overview. "Today" is the gym's calendar day (GYM_TIME_ZONE, currently UTC). Active members hold an
 * active, started, unexpired membership on a non-deactivated account.
 */
export async function getOpsSummary(user: SessionUser) {
  assertCanAny(user.role, "ops:read");
  const now = new Date();
  const { from, to } = dayRange(dayKey(now));

  const [[active], [checkins], todaysClasses, expiringSoon, [pending]] = await Promise.all([
    db
      .select({ n: count() })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.status, "active"), lte(memberships.startsAt, now), gt(memberships.endsAt, now), isNull(users.deactivatedAt))),
    db.select({ n: count() }).from(checkIns).where(and(gte(checkIns.checkedInAt, from), lt(checkIns.checkedInAt, to))),
    db
      .select({
        id: gymClasses.id,
        title: gymClasses.title,
        startsAt: gymClasses.startsAt,
        endsAt: gymClasses.endsAt,
        capacity: gymClasses.capacity,
        coachName: users.name,
        cancelledAt: gymClasses.cancelledAt,
        booked: sql<number>`(
          select count(*)::int from ${bookings}
          where ${bookings.classId} = ${gymClasses.id} and ${bookings.status} = 'booked'
        )`.mapWith(Number),
      })
      .from(gymClasses)
      .innerJoin(users, eq(users.id, gymClasses.coachId))
      .where(and(gte(gymClasses.startsAt, from), lt(gymClasses.startsAt, to)))
      .orderBy(asc(gymClasses.startsAt))
      .limit(50),
    db
      .select({ memberId: users.id, name: users.name, plan: memberships.plan, endsAt: memberships.endsAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.status, "active"),
          gt(memberships.endsAt, now),
          lte(memberships.endsAt, new Date(now.getTime() + WEEK_MS)),
          isNull(users.deactivatedAt),
        ),
      )
      .orderBy(asc(memberships.endsAt))
      .limit(10),
    db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.mustChangePassword, true), gt(users.passwordExpiresAt, now), isNull(users.deactivatedAt))),
  ]);

  return {
    activeMembers: active.n,
    checkInsToday: checkins.n,
    todaysClasses: todaysClasses.map(({ cancelledAt, ...c }) => ({ ...c, cancelled: cancelledAt !== null })),
    expiringSoon,
    pendingTemporaryPasswords: pending.n,
  };
}

export type OpsSummary = Awaited<ReturnType<typeof getOpsSummary>>;
