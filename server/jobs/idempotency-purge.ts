import "server-only";
import { randomUUID } from "node:crypto";
import { purgeExpiredIdempotencyKeys } from "@/server/data/idempotency";
import { redis, redisKey } from "@/server/redis";
import { IDEMPOTENCY_PURGE_INTERVAL_MS } from "./config";

/** Lock = "already ran in this window": a bit under the interval, so the next tick on any instance can run. */
export const PURGE_LOCK_TTL_SECONDS = IDEMPOTENCY_PURGE_INTERVAL_MS / 1000 - 5 * 60;
export const PURGE_LOCK_KEY = redisKey("jobs", "idempotency-purge");

// Deletes the lock only if it still holds our token (never another instance's lock).
const RELEASE_IF_OWNER = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/**
 * Scheduled maintenance (no session user; never reachable from a request): deletes idempotency keys older
 * than 24h. At most once per window across all instances, via `SET NX EX` on a namespaced Redis key.
 * The lock is kept after a successful run and released after a failure, so the next tick can retry.
 */
export async function runIdempotencyPurge(now: Date = new Date()): Promise<{ ran: boolean; deleted: number }> {
  const token = randomUUID();
  const acquired = await redis.set(PURGE_LOCK_KEY, token, "EX", PURGE_LOCK_TTL_SECONDS, "NX");
  if (acquired !== "OK") return { ran: false, deleted: 0 };

  try {
    const deleted = await purgeExpiredIdempotencyKeys(now);
    if (deleted > 0) console.info(`job idempotency-purge deleted ${deleted} expired keys`);
    return { ran: true, deleted };
  } catch (error) {
    await redis.eval(RELEASE_IF_OWNER, 1, PURGE_LOCK_KEY, token);
    throw error;
  }
}
