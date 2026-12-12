import "server-only";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { gymClasses, users, type Role } from "@/db/schema";
import { revokeAllUserDevices } from "@/server/auth/device";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { createSession, revokeAllUserSessions } from "@/server/auth/session-store";
import { reauthRequired, STEP_UP_MAX_ATTEMPTS, STEP_UP_WINDOW_SECONDS, verifyStepUp } from "@/server/auth/step-up";
import { consumeRateLimit } from "@/server/rate-limit";
import { AppError, forbidden, notFound, unauthenticated } from "@/server/errors";
import { changePasswordSchema, parseIdOr404, setRoleSchema } from "@/server/validation";

/** The caller's own name, email, phone and role, for /account. Scoped to the session user only. */
export async function getMyProfile(user: SessionUser) {
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email, phone: users.phone, role: users.role })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  if (!row) throw unauthenticated();
  return row;
}

/**
 * Changes the caller's password, revokes ALL their sessions and devices and returns a fresh token for this
 * client. Wrong current passwords count against the step-up limit (5 / 15 min), so a stolen session cannot
 * use this to guess the password. Also completes a staff-issued temporary password: the flag and expiry are
 * cleared, the new password must differ from the temporary one, and the fresh session is unflagged.
 */
export async function changeMyPassword(user: SessionUser, input: unknown): Promise<string> {
  assertCanAny(user.role, "account:password:own");
  const { currentPassword, newPassword } = changePasswordSchema.parse(input);
  const limit = await consumeRateLimit("stepup", user.id, STEP_UP_MAX_ATTEMPTS, STEP_UP_WINDOW_SECONDS);
  if (!limit.allowed) throw new AppError(429, "too_many_attempts", { "Retry-After": String(limit.retryAfter) });

  const [row] = await db
    .select({ passwordHash: users.passwordHash, mustChangePassword: users.mustChangePassword })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  if (!row) throw notFound();
  if (!(await verifyPassword(row.passwordHash, currentPassword))) throw new AppError(403, "invalid_credentials");
  if (row.mustChangePassword && newPassword === currentPassword) throw new AppError(422, "password_reused");

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(newPassword), mustChangePassword: false, passwordExpiresAt: null })
    .where(eq(users.id, user.id));
  await Promise.all([revokeAllUserSessions(user.id), revokeAllUserDevices(user.id)]);
  return createSession({ id: user.id, role: user.role });
}

/** Granting or removing admin is high impact: it needs the acting admin's password (step-up). */
const touchesAdmin = (from: Role, to: Role) => from !== to && (from === "admin" || to === "admin");

/**
 * Admin-only role change. Revokes all of the target's sessions so the new role applies immediately.
 *
 * - Changes to or from `admin` need `currentPassword` (step-up, rate-limited), verified before any lock.
 * - One transaction locks the actor, the target and every admin row (`FOR NO KEY UPDATE`, id order, so
 *   concurrent role changes serialize without deadlocks) and re-checks under the lock that the actor is
 *   still an admin. Two admins demoting each other at once: the second finds itself demoted → 403. With
 *   self-changes refused, at least one admin always remains.
 * - A coach with upcoming classes cannot lose the coach role (409). `createClass` locks the coach row
 *   `FOR SHARE`, so a class cannot be assigned while this change is in flight.
 */
export async function setUserRole(admin: SessionUser, userId: unknown, input: unknown) {
  assertCanAny(admin.role, "user:role:update");
  const id = parseIdOr404(userId);
  const { role, currentPassword } = setRoleSchema.parse(input);
  if (id === admin.id) throw new AppError(409, "cannot_change_own_role");

  const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, id)).limit(1);
  if (!target) throw notFound();
  const reauthenticated = touchesAdmin(target.role, role);
  if (reauthenticated) await verifyStepUp(admin, currentPassword);

  const row = await db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(or(inArray(users.id, [admin.id, id]), eq(users.role, "admin")))
      .orderBy(asc(users.id))
      .for("no key update");

    if (locked.find((u) => u.id === admin.id)?.role !== "admin") throw forbidden();
    const current = locked.find((u) => u.id === id);
    if (!current) throw notFound();
    if (touchesAdmin(current.role, role) && !reauthenticated) throw reauthRequired();

    if (current.role === "coach" && role !== "coach") {
      const [upcoming] = await tx
        .select({ id: gymClasses.id })
        .from(gymClasses)
        .where(and(eq(gymClasses.coachId, id), gt(gymClasses.endsAt, new Date()), isNull(gymClasses.cancelledAt)))
        .limit(1);
      if (upcoming) throw new AppError(409, "coach_has_upcoming_classes");
    }

    const [updated] = await tx
      .update(users)
      .set({ role })
      .where(eq(users.id, id))
      .returning({ id: users.id, role: users.role });
    return updated;
  });

  await revokeAllUserSessions(id);
  return row;
}
