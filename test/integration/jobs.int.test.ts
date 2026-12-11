import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { idempotencyKeys } from "@/db/schema";
import { purgeExpiredIdempotencyKeys } from "@/server/data/idempotency";
import { PURGE_LOCK_KEY, PURGE_LOCK_TTL_SECONDS, runIdempotencyPurge } from "@/server/jobs/idempotency-purge";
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
