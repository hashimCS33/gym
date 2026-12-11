import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { createSession, revokeAllUserSessions } from "@/server/auth/session-store";
import { AppError, notFound } from "@/server/errors";
import { changePasswordSchema, parseIdOr404, setRoleSchema } from "@/server/validation";

/** Changes the caller's password, revokes ALL their sessions and returns a fresh token for this client. */
export async function changeMyPassword(user: SessionUser, input: unknown): Promise<string> {
  assertCanAny(user.role, "account:password:own");
  const { currentPassword, newPassword } = changePasswordSchema.parse(input);

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!row) throw notFound();
  if (!(await verifyPassword(row.passwordHash, currentPassword))) throw new AppError(403, "invalid_credentials");

  await db.update(users).set({ passwordHash: await hashPassword(newPassword) }).where(eq(users.id, user.id));
  await revokeAllUserSessions(user.id);
  return createSession(user);
}

/** Admin-only role change. Revokes all of the target's sessions so the new role applies immediately. */
export async function setUserRole(admin: SessionUser, userId: unknown, input: unknown) {
  assertCanAny(admin.role, "user:role:update");
  const id = parseIdOr404(userId);
  const { role } = setRoleSchema.parse(input);
  if (id === admin.id) throw new AppError(409, "cannot_change_own_role");

  const [row] = await db.update(users).set({ role }).where(eq(users.id, id)).returning({ id: users.id, role: users.role });
  if (!row) throw notFound();
  await revokeAllUserSessions(id);
  return row;
}
