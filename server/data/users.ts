import "server-only";
import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { gymClasses, users, type Role } from "@/db/schema";
import { revokeAllUserDevices } from "@/server/auth/device";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { createSession, revokeAllUserSessions } from "@/server/auth/session-store";
import { reauthRequired, verifyStepUp } from "@/server/auth/step-up";
import { AppError, forbidden, notFound } from "@/server/errors";
import { changePasswordSchema, parseIdOr404, setRoleSchema } from "@/server/validation";

/** Changes the caller's password, revokes ALL their sessions and returns a fresh token for this client. */
export async function changeMyPassword(user: SessionUser, input: unknown): Promise<string> {
  assertCanAny(user.role, "account:password:own");
  const { currentPassword, newPassword } = changePasswordSchema.parse(input);

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!row) throw notFound();
  if (!(await verifyPassword(row.passwordHash, currentPassword))) throw new AppError(403, "invalid_credentials");

  await db.update(users).set({ passwordHash: await hashPassword(newPassword) }).where(eq(users.id, user.id));
  await Promise.all([revokeAllUserSessions(user.id), revokeAllUserDevices(user.id)]);
  return createSession(user);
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
        .where(and(eq(gymClasses.coachId, id), gt(gymClasses.endsAt, new Date())))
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
