import "server-only";
import { fail, type Failure } from "@/lib/booking-result";
import { opsFail, type OpsFailure } from "@/lib/ops-result";
import { redis, redisKey } from "@/server/redis";

export const BOOKING_MUTATION_LIMIT = 30;
export const BOOKING_MUTATION_WINDOW_SECONDS = 60;

/**
 * Fixed-window counter in Redis (`app:ratelimit-<bucket>:<id>`, TTL = window). Counts every call.
 * The login limiter in `server/auth/rate-limit.ts` predates this and is intentionally left as is.
 */
export async function consumeRateLimit(
  bucket: string,
  id: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: true } | { allowed: false; retryAfter: number }> {
  const key = redisKey(`ratelimit-${bucket}`, id);
  const results = await redis.multi().incr(key).expire(key, windowSeconds, "NX").ttl(key).exec();
  if (!results) throw new Error("Redis transaction aborted");
  for (const [error] of results) if (error) throw error;
  const count = Number(results[0][1]);
  if (count <= limit) return { allowed: true };
  const ttl = Number(results[2][1]);
  return { allowed: false, retryAfter: ttl > 0 ? ttl : windowSeconds };
}

/** Per-user cap on booking mutations (book + cancel, replays included). Null when allowed. */
export async function limitBookingMutation(userId: string): Promise<Failure | null> {
  const result = await consumeRateLimit("booking", userId, BOOKING_MUTATION_LIMIT, BOOKING_MUTATION_WINDOW_SECONDS);
  return result.allowed ? null : fail("RATE_LIMITED", result.retryAfter);
}

export const CHECKIN_LIMIT = 120;
export const CHECKIN_WINDOW_SECONDS = 60;

/** Per-desk cap on check-ins (`app:ratelimit-checkin:<id>`), separate from other staff mutations. Null when allowed. */
export async function limitCheckIn(userId: string): Promise<OpsFailure | null> {
  const result = await consumeRateLimit("checkin", userId, CHECKIN_LIMIT, CHECKIN_WINDOW_SECONDS);
  return result.allowed ? null : opsFail("RATE_LIMITED", { retryAfter: result.retryAfter });
}

export const STAFF_MUTATION_LIMIT = 60;
export const STAFF_MUTATION_WINDOW_SECONDS = 60;

/** Per-user cap on front-desk and admin mutations (`app:ratelimit-staff:<id>`). Null when allowed. */
export async function limitStaffMutation(userId: string): Promise<OpsFailure | null> {
  const result = await consumeRateLimit("staff", userId, STAFF_MUTATION_LIMIT, STAFF_MUTATION_WINDOW_SECONDS);
  return result.allowed ? null : opsFail("RATE_LIMITED", { retryAfter: result.retryAfter });
}
