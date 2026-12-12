import "server-only";
import { AppError } from "@/server/errors";
import { redis, redisKey } from "@/server/redis";
import { hashToken } from "./tokens";

export const LOGIN_WINDOW_SECONDS = 15 * 60;
/** Per IP+email: normal typo budget for one client. */
export const LOGIN_MAX_ATTEMPTS = 5;
/** Per email from any IP: bounds guessing even if the client IP is spoofed or rotated. */
export const LOGIN_MAX_ATTEMPTS_PER_EMAIL = 20;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

// Keyed by hashes so neither raw IPs nor emails are stored in Redis.
const ipEmailKey = (ip: string, email: string) => redisKey("ratelimit-login", hashToken(`${ip}|${normalizeEmail(email)}`));
const emailKey = (email: string) => redisKey("ratelimit-login-email", hashToken(normalizeEmail(email)));

async function hit(key: string): Promise<number> {
  const results = await redis.multi().incr(key).expire(key, LOGIN_WINDOW_SECONDS, "NX").exec();
  const [error, value] = results?.[0] ?? [new Error("Redis transaction aborted"), null];
  if (error) throw error;
  return Number(value);
}

/**
 * Fixed windows: counts every attempt; throws 429 once either limit is exceeded. A trusted device of this
 * account (see device.ts) is exempt from the per-email cap and does not consume it, so an attacker filling
 * that cap cannot lock the real user out. The per IP+email cap always applies.
 */
export async function consumeLoginAttempt(
  ip: string,
  email: string,
  { trustedDevice = false }: { trustedDevice?: boolean } = {},
): Promise<void> {
  const pairKey = ipEmailKey(ip, email);
  const accountKey = emailKey(email);
  const [pairAttempts, accountAttempts] = await Promise.all([hit(pairKey), trustedDevice ? 0 : hit(accountKey)]);

  const blockedKey =
    pairAttempts > LOGIN_MAX_ATTEMPTS ? pairKey : accountAttempts > LOGIN_MAX_ATTEMPTS_PER_EMAIL ? accountKey : null;
  if (blockedKey) {
    const ttl = await redis.ttl(blockedKey);
    throw new AppError(429, "too_many_attempts", {
      "Retry-After": String(ttl > 0 ? ttl : LOGIN_WINDOW_SECONDS),
    });
  }
}

/** On success only the IP+email bucket resets; the per-email cap keeps counting within its window. */
export async function resetLoginAttempts(ip: string, email: string): Promise<void> {
  await redis.del(ipEmailKey(ip, email));
}
