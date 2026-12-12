import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { idempotencyKeys, memberships } from "@/db/schema";
import { purgeExpiredIdempotencyKeys } from "@/server/data/idempotency";
import { PURGE_LOCK_KEY, PURGE_LOCK_TTL_SECONDS, runIdempotencyPurge } from "@/server/jobs/idempotency-purge";
import { MEMBERSHIP_EXPIRY_LOCK_KEY, MEMBERSHIP_RESUME_LOCK_KEY, runMembershipMaintenance } from "@/server/jobs/membership-maintenance";
import { redis } from "@/server/redis";
import { createUser, newKey } from "./helpers";

const HOUR = 60 * 60 * 1000;
let userId: string;

beforeEach(async () => {
  ({ id: userId } = await createUser("member"));
});

async function insertKeys(ages: number[], now: number) {
  await db.insert(idempotencyKeys).values(
    ages.map((ageMs) => ({
      userId,
      key: newKey(),
      scope: "booking.create",
      requestHash: "h",
      responseStatus: 201,
      responseBody: {},
      createdAt: new Date(now - ageMs),
    })),
  );
}

async function keyCount(): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(idempotencyKeys).where(eq(idempotencyKeys.userId, userId));
  return n;
}

describe("purgeExpiredIdempotencyKeys batching", () => {
  it("deletes every expired key in bounded batches and keeps fresh ones", async () => {
    const now = Date.now();
    await insertKeys([25 * HOUR, 26 * HOUR, 27 * HOUR, 28 * HOUR, 29 * HOUR, 1 * HOUR], now);
    expect(await purgeExpiredIdempotencyKeys(new Date(now), { batchSize: 2 })).toBe(5);
    expect(await keyCount()).toBe(1);
  });
});

describe("runIdempotencyPurge (scheduled job)", () => {
  it("purges once per window across instances, guarded by a namespaced Redis lock with a TTL", async () => {
    const now = Date.now();
    await insertKeys([25 * HOUR, 30 * HOUR, 2 * HOUR], now);

    expect(await runIdempotencyPurge(new Date(now))).toEqual({ ran: true, deleted: 2 });
    expect(await keyCount()).toBe(1);

    expect(PURGE_LOCK_KEY).toBe("app:jobs:idempotency-purge");
    const ttl = await redis.ttl(PURGE_LOCK_KEY);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(PURGE_LOCK_TTL_SECONDS);

    // Another instance (or the next tick) inside the window does nothing.
    await insertKeys([40 * HOUR], now);
    expect(await runIdempotencyPurge(new Date(now))).toEqual({ ran: false, deleted: 0 });
    expect(await keyCount()).toBe(2);

    await redis.del(PURGE_LOCK_KEY); // window over
    expect(await runIdempotencyPurge(new Date(now))).toEqual({ ran: true, deleted: 1 });
  });

  it("releases the lock when the purge fails, so the next tick can retry", async () => {
    await expect(runIdempotencyPurge(new Date(Number.NaN))).rejects.toThrow();
    expect(await redis.exists(PURGE_LOCK_KEY)).toBe(0);
  });
});

describe("runMembershipMaintenance (scheduled job)", () => {
  it("expires and resumes once per window across instances, each under its own namespaced lock", async () => {
    const now = Date.now();
    await db.insert(memberships).values([
      { userId, plan: "m", status: "active", startsAt: new Date(now - 40 * 24 * HOUR), endsAt: new Date(now - HOUR) },
    ]);
    expect(await runMembershipMaintenance(new Date(now))).toEqual({ resumed: { ran: true, changed: 0 }, expired: { ran: true, changed: 1 } });
    expect(MEMBERSHIP_EXPIRY_LOCK_KEY).toBe("app:jobs:membership-expiry");
    expect(MEMBERSHIP_RESUME_LOCK_KEY).toBe("app:jobs:membership-resume");
    for (const key of [MEMBERSHIP_EXPIRY_LOCK_KEY, MEMBERSHIP_RESUME_LOCK_KEY]) expect(await redis.ttl(key)).toBeGreaterThan(0);
    expect(await runMembershipMaintenance(new Date(now))).toEqual({ resumed: { ran: false, changed: 0 }, expired: { ran: false, changed: 0 } });
  });

  it("releases its lock when a run fails, so the next tick can retry", async () => {
    await expect(runMembershipMaintenance(new Date(Number.NaN))).rejects.toThrow();
    expect(await redis.exists(MEMBERSHIP_RESUME_LOCK_KEY)).toBe(0);
  });
});
