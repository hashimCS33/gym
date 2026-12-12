import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AppError } from "@/server/errors";
import { loginSchema } from "@/server/validation";
import { isTrustedDevice, issueDeviceToken } from "./device";
import { getDummyHash, verifyPassword } from "./password";
import { consumeLoginAttempt, resetLoginAttempts } from "./rate-limit";
import { createSession, deleteSession, type SessionUser } from "./session-store";

const invalidCredentials = () => new AppError(401, "invalid_credentials");

const credentialsOf = (id: string) =>
  db.select({ role: users.role, passwordHash: users.passwordHash }).from(users).where(eq(users.id, id)).limit(1);

/**
 * Validates input, rate-limits, verifies the password and issues a fresh session token plus a rotated
 * device token (see device.ts). `deviceToken` is the browser's current device cookie, if any.
 */
export async function login(
  input: unknown,
  ip: string,
  { deviceToken }: { deviceToken?: string } = {},
): Promise<{ token: string; user: SessionUser; deviceToken: string }> {
  const { email, password } = loginSchema.parse(input);
  await consumeLoginAttempt(ip, email, { trustedDevice: await isTrustedDevice(deviceToken, email) });

  const [user] = await db
    .select({ id: users.id, role: users.role, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(sql`lower(${users.email})`, email.toLowerCase()))
    .limit(1);

  // Always run one Argon2 verification so unknown emails and wrong passwords take the same time.
  const valid = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), password);
  if (!user || !valid) throw invalidCredentials();

  await resetLoginAttempts(ip, email);
  const sessionUser = { id: user.id, role: user.role };
  const token = await createSession(sessionUser);

  // Race: a role or password change may have committed (and revoked all sessions) between the read above
  // and createSession. The session is already in the user's set, so any revoke-all that runs after this
  // re-read deletes it; a change committed before it is detected here. Either way no stale session survives.
  const [current] = await credentialsOf(user.id);
  if (!current || current.role !== user.role || current.passwordHash !== user.passwordHash) {
    await deleteSession(token);
    throw invalidCredentials();
  }

  return { token, user: sessionUser, deviceToken: await issueDeviceToken(user.id, email, deviceToken) };
}

export async function logout(token: string | undefined): Promise<void> {
  if (token) await deleteSession(token);
}
