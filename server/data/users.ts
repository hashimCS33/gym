import "server-only";
import { asc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { users, type Role } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { revokeAccess, revokeAccessAfterCommit } from "@/server/auth/revoke";
import { createSession } from "@/server/auth/session-store";
import { reauthRequired, STEP_UP_MAX_ATTEMPTS, STEP_UP_WINDOW_SECONDS, verifyStepUp } from "@/server/auth/step-up";
import { consumeRateLimit } from "@/server/rate-limit";
import { AppError, forbidden, notFound, safeErrorSummary, unauthenticated } from "@/server/errors";
import { changePasswordSchema, parseIdOr404, setRoleSchema } from "@/server/validation";
import { coachHasUpcomingClasses } from "./scope";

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
 * Revocation runs before and after the update (see `server/auth/revoke.ts`). If Redis fails before the update,
 * the password is unchanged. If the fresh session cannot be created after it, the password HAS changed and
 * the caller is signed out: that is reported as 503 `password_changed_sign_in`, never as "nothing changed".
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

  const passwordHash = await hashPassword(newPassword);
  await revokeAccess(user.id);
  await db.update(users).set({ passwordHash, mustChangePassword: false, passwordExpiresAt: null }).where(eq(users.id, user.id));
  await revokeAccessAfterCommit(user.id, "account.change-password");
  try {
    return await createSession({ id: user.id, role: user.role });
  } catch (error) {
    console.error("changeMyPassword: password changed but the new session failed", safeErrorSummary(error));
    throw new AppError(503, "password_changed_sign_in");
  }
}

/** Granting or removing admin is high impact: it needs the acting admin's password (step-up). */
const touchesAdmin = (from: Role, to: Role) => from !== to && (from === "admin" || to === "admin");

/**
 * Admin-only role change. Revokes all of the target's sessions and devices before and after the commit (see
 * `server/auth/revoke.ts`) so no session keeps the old role.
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
  // Predictable outcomes first, so they sign no one out (both re-checked under the lock below).
  if (target.role === role) return { id, role };
  if (target.role === "coach" && (await coachHasUpcomingClasses(db, id))) throw new AppError(409, "coach_has_upcoming_classes");
  await revokeAccess(id);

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

    if (current.role === "coach" && role !== "coach" && (await coachHasUpcomingClasses(tx, id))) throw new AppError(409, "coach_has_upcoming_classes");

    const [updated] = await tx
      .update(users)
      .set({ role })
      .where(eq(users.id, id))
      .returning({ id: users.id, role: users.role });
    return updated;
  });

  await revokeAccessAfterCommit(id, "user.set-role");
  return row;
}
