import "server-only";
import { z } from "zod";
import { userRole, type Role } from "@/db/schema/enums";
import { redis, redisKey } from "@/server/redis";
import { SESSION_IDLE_TTL, SESSION_MAX_AGE } from "./cookie";
import { generateSessionToken, hashToken, isWellFormedToken } from "./tokens";

export type SessionUser = { id: string; role: Role };

const storedSessionSchema = z.strictObject({
  userId: z.uuid(),
  role: z.enum(userRole.enumValues),
  createdAt: z.number().int(),
});

const sessionKey = (sessionId: string) => redisKey("session", sessionId);
const userSessionsKey = (userId: string) => redisKey("user-sessions", userId);

async function execOrThrow(pipeline: ReturnType<typeof redis.multi>) {
  const results = await pipeline.exec();
  if (!results) throw new Error("Redis transaction aborted");
  for (const [error] of results) if (error) throw error;
  return results;
}

/** New random token per call (login always rotates, preventing session fixation). Returns the raw token. */
export async function createSession(user: SessionUser): Promise<string> {
  const token = generateSessionToken();
  const sessionId = hashToken(token);
  const record = JSON.stringify({ userId: user.id, role: user.role, createdAt: Date.now() });
  await execOrThrow(
    redis
      .multi()
      .set(sessionKey(sessionId), record, "EX", SESSION_IDLE_TTL)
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

  let parsed: z.infer<typeof storedSessionSchema>;
  try {
    parsed = storedSessionSchema.parse(JSON.parse(raw));
  } catch {
    await redis.del(sessionKey(sessionId));
    return null;
  }

  if (Date.now() - parsed.createdAt > SESSION_MAX_AGE * 1000) {
    await deleteSessionById(sessionId, parsed.userId);
    return null;
  }

  await redis.expire(sessionKey(sessionId), SESSION_IDLE_TTL);
  return { id: parsed.userId, role: parsed.role };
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

/** Revokes every session of a user (password change, role change). */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  const sessionIds = await redis.smembers(userSessionsKey(userId));
  const pipeline = redis.multi();
  for (const id of sessionIds) pipeline.del(sessionKey(id));
  pipeline.del(userSessionsKey(userId));
  await execOrThrow(pipeline);
}
