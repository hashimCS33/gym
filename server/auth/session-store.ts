import "server-only";
import { z } from "zod";
import { userRole, type Role } from "@/db/schema/enums";
import { redis, redisKey } from "@/server/redis";
import { SESSION_IDLE_TTL, SESSION_MAX_AGE } from "./cookie";
import { generateSessionToken, hashToken, isWellFormedToken } from "./tokens";

/**
 * `mustChangePassword` is present (and true) only on sessions created from a staff-issued temporary password:
 * such a session may only change the password or sign out (enforced by `requireUser`).
 */
export type SessionUser = { id: string; role: Role; mustChangePassword?: true };

/** Idle TTL of a password-change-only session (seconds). */
export const PENDING_PASSWORD_IDLE_TTL = 15 * 60;

const storedSessionSchema = z.strictObject({
  userId: z.uuid(),
  role: z.enum(userRole.enumValues),
  createdAt: z.number().int(),
  mustChangePassword: z.literal(true).optional(),
  /** Hard end (epoch ms), e.g. the temporary password's expiry. */
  expiresAt: z.number().int().optional(),
});

type StoredSession = z.infer<typeof storedSessionSchema>;

/** Seconds the Redis record may live from now: the idle TTL, never past a hard end. */
function ttlFor(session: Pick<StoredSession, "mustChangePassword" | "expiresAt">, now = Date.now()): number {
  const idle = session.mustChangePassword ? PENDING_PASSWORD_IDLE_TTL : SESSION_IDLE_TTL;
  if (session.expiresAt === undefined) return idle;
  return Math.max(1, Math.min(idle, Math.ceil((session.expiresAt - now) / 1000)));
}

const sessionKey = (sessionId: string) => redisKey("session", sessionId);
const userSessionsKey = (userId: string) => redisKey("user-sessions", userId);

async function execOrThrow(pipeline: ReturnType<typeof redis.multi>) {
  const results = await pipeline.exec();
  if (!results) throw new Error("Redis transaction aborted");
  for (const [error] of results) if (error) throw error;
  return results;
}

/**
 * New random token per call (login always rotates, preventing session fixation). Returns the raw token.
 * `expiresAt` caps the session's lifetime (used for temporary-password sessions).
 */
export async function createSession(user: SessionUser, { expiresAt }: { expiresAt?: Date } = {}): Promise<string> {
  const token = generateSessionToken();
  const sessionId = hashToken(token);
  const stored: StoredSession = { userId: user.id, role: user.role, createdAt: Date.now() };
  if (user.mustChangePassword) stored.mustChangePassword = true;
  if (expiresAt) stored.expiresAt = expiresAt.getTime();
  const record = JSON.stringify(stored);
  await execOrThrow(
    redis
      .multi()
      .set(sessionKey(sessionId), record, "EX", ttlFor(stored))
      .sadd(userSessionsKey(user.id), sessionId)
      .expire(userSessionsKey(user.id), SESSION_MAX_AGE),
  );
  return token;
}

/** Resolves a raw cookie token to its user, sliding the idle TTL. Null if missing, expired or malformed. */
export async function readSession(token: string): Promise<SessionUser | null> {
  if (!isWellFormedToken(token)) return null;
  const sessionId = hashToken(token);
  const raw = await redis.get(sessionKey(sessionId));
  if (!raw) return null;

  let parsed: StoredSession;
  try {
    parsed = storedSessionSchema.parse(JSON.parse(raw));
  } catch {
    await redis.del(sessionKey(sessionId));
    return null;
  }

  const now = Date.now();
  if (now - parsed.createdAt > SESSION_MAX_AGE * 1000 || (parsed.expiresAt !== undefined && now >= parsed.expiresAt)) {
    await deleteSessionById(sessionId, parsed.userId);
    return null;
  }

  await redis.expire(sessionKey(sessionId), ttlFor(parsed, now));
  // Unflagged sessions keep the exact `{ id, role }` shape.
  return parsed.mustChangePassword ? { id: parsed.userId, role: parsed.role, mustChangePassword: true } : { id: parsed.userId, role: parsed.role };
}

async function deleteSessionById(sessionId: string, userId?: string) {
  const pipeline = redis.multi().del(sessionKey(sessionId));
  if (userId) pipeline.srem(userSessionsKey(userId), sessionId);
  await execOrThrow(pipeline);
}

export async function deleteSession(token: string): Promise<void> {
  if (!isWellFormedToken(token)) return;
  const sessionId = hashToken(token);
  const raw = await redis.get(sessionKey(sessionId));
  let userId: string | undefined;
  try {
    userId = raw ? storedSessionSchema.parse(JSON.parse(raw)).userId : undefined;
  } catch {
    userId = undefined;
  }
  await deleteSessionById(sessionId, userId);
}

/**
 * Revokes every session of a user (password change, role change). Removes only the ids it read from the index,
 * never the whole index: a session a racing login adds meanwhile stays listed, so the next revoke-all ends it.
 */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  const sessionIds = await redis.smembers(userSessionsKey(userId));
  if (sessionIds.length === 0) return;
  const pipeline = redis.multi();
  for (const id of sessionIds) pipeline.del(sessionKey(id));
  pipeline.srem(userSessionsKey(userId), ...sessionIds);
  await execOrThrow(pipeline);
}
