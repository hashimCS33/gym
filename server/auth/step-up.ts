import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AppError } from "@/server/errors";
import { consumeRateLimit } from "@/server/rate-limit";
import { verifyPassword } from "./password";
import type { SessionUser } from "./session-store";

export const STEP_UP_MAX_ATTEMPTS = 5;
export const STEP_UP_WINDOW_SECONDS = 15 * 60;

export const reauthRequired = () => new AppError(403, "reauth_required");

/**
 * Re-authentication for high-impact actions (granting or removing admin): the acting user re-enters their
 * current password. Every attempt counts against a per-user limit, so a hijacked session cannot use this
 * as a password-guessing oracle.
 */
export async function verifyStepUp(user: SessionUser, password: string | undefined): Promise<void> {
  if (!password) throw reauthRequired();
  const limit = await consumeRateLimit("stepup", user.id, STEP_UP_MAX_ATTEMPTS, STEP_UP_WINDOW_SECONDS);
  if (!limit.allowed) throw new AppError(429, "too_many_attempts", { "Retry-After": String(limit.retryAfter) });

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!row || !(await verifyPassword(row.passwordHash, password))) throw reauthRequired();
}
