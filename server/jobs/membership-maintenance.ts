import "server-only";
import { randomUUID } from "node:crypto";
import { autoResumeMemberships, expireMemberships } from "@/server/data/membership-jobs";
import { safeErrorSummary } from "@/server/errors";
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
    // Release so the next tick retries; a failed release must not hide the original error.
    await redis.eval(RELEASE_IF_OWNER, 1, key, token).catch((releaseError: unknown) => {
      console.error("job membership-maintenance lock release failed", { key, ...safeErrorSummary(releaseError) });
    });
    throw error;
  }
}

/** Runs one phase; a failure is logged with its phase and returned, so the other phase still runs. */
async function phase(name: "resume" | "expire", key: string, run: () => Promise<number>) {
  try {
    return { ok: true as const, ...(await oncePerWindow(key, run)) };
  } catch (error) {
    console.error("job membership-maintenance phase failed", { phase: name, ...safeErrorSummary(error) });
    return { ok: false as const, name, error };
  }
}

/**
 * Scheduled maintenance (no session user; never reachable from a request): resume paused memberships whose
 * resume date has come, then expire active ones past their end. Each at most once per window across instances.
 * The phases are independent: one failing never skips the other. Failures are rethrown afterwards as one
 * AggregateError (naming the phases, keeping the original errors) so the scheduler records the run as failed.
 */
export async function runMembershipMaintenance(now: Date = new Date()) {
  const resumed = await phase("resume", MEMBERSHIP_RESUME_LOCK_KEY, () => autoResumeMemberships(now));
  const expired = await phase("expire", MEMBERSHIP_EXPIRY_LOCK_KEY, () => expireMemberships(now));
  const changed = (r: typeof resumed) => (r.ok ? r.changed : 0);
  if (changed(resumed) || changed(expired)) console.info(`job membership-maintenance resumed ${changed(resumed)}, expired ${changed(expired)}`);
  if (!resumed.ok || !expired.ok) {
    const failed = [resumed, expired].flatMap((r) => (r.ok ? [] : [r]));
    throw new AggregateError(failed.map((f) => f.error), `membership-maintenance failed: ${failed.map((f) => f.name).join(", ")}`);
  }
  return { resumed: { ran: resumed.ran, changed: resumed.changed }, expired: { ran: expired.ran, changed: expired.changed } };
}
