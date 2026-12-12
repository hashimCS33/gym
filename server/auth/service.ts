import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AppError, safeErrorSummary } from "@/server/errors";
import { loginSchema } from "@/server/validation";
import { isTrustedDevice, issueDeviceToken } from "./device";
import { getDummyHash, verifyPassword } from "./password";
import { consumeLoginAttempt, resetLoginAttempts } from "./rate-limit";
import { createSession, deleteSession, type SessionUser } from "./session-store";

const invalidCredentials = () => new AppError(401, "invalid_credentials");

const credentialColumns = {
  role: users.role,
  passwordHash: users.passwordHash,
  deactivatedAt: users.deactivatedAt,
  mustChangePassword: users.mustChangePassword,
  passwordExpiresAt: users.passwordExpiresAt,
};

const credentialsOf = (id: string) => db.select(credentialColumns).from(users).where(eq(users.id, id)).limit(1);

type Credentials = { [K in keyof typeof credentialColumns]: (typeof users.$inferSelect)[K] };

/** Same account state as when the password was checked (role, password, active, temporary-password state). */
const unchanged = (a: Credentials, b: Credentials) =>
  a.role === b.role &&
  a.passwordHash === b.passwordHash &&
  (a.deactivatedAt === null) === (b.deactivatedAt === null) &&
  a.mustChangePassword === b.mustChangePassword &&
  a.passwordExpiresAt?.getTime() === b.passwordExpiresAt?.getTime();

/**
 * Validates input, rate-limits, verifies the password and issues a fresh session token plus a rotated
 * device token (see device.ts). `deviceToken` is the browser's current device cookie, if any.
 *
 * A staff-issued temporary password yields a password-change-only session (15-min idle, ends at the
 * password's expiry) and no device token. Deactivated accounts and expired temporary passwords fail with the
 * same generic 401 as a wrong password, after the same Argon2 verification.
 */
export async function login(
  input: unknown,
  ip: string,
  { deviceToken }: { deviceToken?: string } = {},
): Promise<{ token: string; user: SessionUser; deviceToken?: string }> {
  const { email, password } = loginSchema.parse(input);
  await consumeLoginAttempt(ip, email, { trustedDevice: await isTrustedDevice(deviceToken, email) });

  const [user] = await db
    .select({ id: users.id, ...credentialColumns })
    .from(users)
    .where(eq(sql`lower(${users.email})`, email.toLowerCase()))
    .limit(1);

  // Always run one Argon2 verification so unknown emails and wrong passwords take the same time.
  const valid = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), password);
  if (!user || !valid) throw invalidCredentials();
  if (user.deactivatedAt) throw invalidCredentials();
  const temporary = user.mustChangePassword;
  if (temporary && (!user.passwordExpiresAt || user.passwordExpiresAt.getTime() <= Date.now())) throw invalidCredentials();

  await resetLoginAttempts(ip, email);
  const sessionUser: SessionUser = temporary ? { id: user.id, role: user.role, mustChangePassword: true } : { id: user.id, role: user.role };
  const token = await createSession(sessionUser, temporary ? { expiresAt: user.passwordExpiresAt! } : {});

  // Race: a role/password change, a deactivation or a reissued temporary password may have committed (and
  // revoked all sessions) between the read above and createSession. The session is already in the user's
  // set, so any revoke-all that runs after this re-read deletes it; a change committed before it is detected
  // here. Either way no stale session survives.
  const [current] = await credentialsOf(user.id);
  if (!current || !unchanged(current, user)) {
    await deleteSession(token);
    throw invalidCredentials();
  }

  if (temporary) return { token, user: sessionUser };
  return { token, user: sessionUser, deviceToken: await issueDeviceToken(user.id, email, deviceToken) };
}

/**
 * Deletes this browser's session. Never throws: callers always clear the cookie afterwards, so a Redis outage
 * cannot leave a user stuck signed in (the orphaned session record then simply idles out). Failures are logged.
 */
export async function logout(token: string | undefined): Promise<void> {
  if (!token) return;
  try {
    await deleteSession(token);
  } catch (error) {
    console.error("logout: session delete failed", safeErrorSummary(error));
  }
}
