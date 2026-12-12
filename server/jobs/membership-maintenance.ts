import "server-only";
import { randomUUID } from "node:crypto";
import { autoResumeMemberships, expireMemberships } from "@/server/data/membership-jobs";
import { redis, redisKey } from "@/server/redis";
import { MEMBERSHIP_MAINTENANCE_INTERVAL_MS } from "./config";

export const MEMBERSHIP_EXPIRY_LOCK_KEY = redisKey("jobs", "membership-expiry");
export const MEMBERSHIP_RESUME_LOCK_KEY = redisKey("jobs", "membership-resume");
/** Lock = "already ran in this window": a bit under the interval, so the next tick on any instance can run. */
const LOCK_TTL_SECONDS = MEMBERSHIP_MAINTENANCE_INTERVAL_MS / 1000 - 5 * 60;

const RELEASE_IF_OWNER = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

async function oncePerWindow(key: string, run: () => Promise<number>): Promise<{ ran: boolean; changed: number }> {
  const token = randomUUID();
  if ((await redis.set(key, token, "EX", LOCK_TTL_SECONDS, "NX")) !== "OK") return { ran: false, changed: 0 };
  try {
    return { ran: true, changed: await run() };
  } catch (error) {
    await redis.eval(RELEASE_IF_OWNER, 1, key, token);
    throw error;
  }
}

/**
 * Scheduled maintenance (no session user; never reachable from a request): resume paused memberships whose
 * resume date has come, then expire active ones past their end. Each at most once per window across instances.
 */
export async function runMembershipMaintenance(now: Date = new Date()) {
  const resumed = await oncePerWindow(MEMBERSHIP_RESUME_LOCK_KEY, () => autoResumeMemberships(now));
  const expired = await oncePerWindow(MEMBERSHIP_EXPIRY_LOCK_KEY, () => expireMemberships(now));
  if (resumed.changed || expired.changed) console.info(`job membership-maintenance resumed ${resumed.changed}, expired ${expired.changed}`);
  return { resumed, expired };
}
