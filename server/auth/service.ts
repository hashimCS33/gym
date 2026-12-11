import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AppError } from "@/server/errors";
import { loginSchema } from "@/server/validation";
import { getDummyHash, verifyPassword } from "./password";
import { consumeLoginAttempt, resetLoginAttempts } from "./rate-limit";
import { createSession, deleteSession, type SessionUser } from "./session-store";

const invalidCredentials = () => new AppError(401, "invalid_credentials");

/** Validates input, rate-limits, verifies the password and issues a fresh session token. */
export async function login(input: unknown, ip: string): Promise<{ token: string; user: SessionUser }> {
  const { email, password } = loginSchema.parse(input);
  await consumeLoginAttempt(ip, email);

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
  return { token: await createSession(sessionUser), user: sessionUser };
}

export async function logout(token: string | undefined): Promise<void> {
  if (token) await deleteSession(token);
}
