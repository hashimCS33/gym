import { and, count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as cancelPOST } from "@/app/api/bookings/[id]/cancel/route";
import { POST as bookingsPOST } from "@/app/api/bookings/route";
import { db } from "@/db";
import { bookings, gymClasses, idempotencyKeys } from "@/db/schema";
import type { BookingResult } from "@/lib/booking-result";
import { BOOKING_TX_CONCURRENCY, bookClass, cancelMyBooking, getBooking } from "@/server/data/bookings";
import { purgeExpiredIdempotencyKeys } from "@/server/data/idempotency";
import { BOOKING_MUTATION_LIMIT } from "@/server/rate-limit";
import { createActiveMembership, createClass, createUser, idCtx, jsonRequest, newKey, signIn, signOutLocally } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const asMember = (u: U) => ({ id: u.id, role: u.role });

async function members(n: number): Promise<U[]> {
  const created = await Promise.all(Array.from({ length: n }, () => createUser("member")));
  await Promise.all(created.map((u) => createActiveMembership(u.id)));
  return created;
}

async function bookedCount(classId: string): Promise<number> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(bookings)
    .where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));
  return n;
}

async function keyRows(userId: string): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(idempotencyKeys).where(eq(idempotencyKeys.userId, userId));
  return n;
}

function expectOk(result: BookingResult) {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`);
  return result.data;
}

/** Holds a lock on the class row that conflicts with bookClass's FOR UPDATE, until `release()`. */
async function holdClassLock(classId: string) {
  let release!: () => void;
  let markLocked!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const locked = new Promise<void>((r) => (markLocked = r));
  const holder = db.transaction(async (tx) => {
    await tx.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.id, classId)).for("no key update");
    markLocked();
    await released;
  });
  await locked;
  return async () => {
    release();
    await holder;
  };
}

let coach: U, alice: U, bob: U;
let classId: string;

beforeEach(async () => {
  coach = await createUser("coach");
  [alice, bob] = await members(2);
  ({ id: classId } = await createClass(coach.id, { capacity: 10 }));
});

describe("race for the last seat (capacity 5, 4 booked, 10 contenders)", () => {
  it.each(Array.from({ length: 20 }, (_, i) => i + 1))(
    "iteration %i/20: exactly 1 winner, 9 CLASS_FULL, never overbooked",
    async () => {
      const { id: lastSeat } = await createClass(coach.id, { capacity: 5 });
      const holders = await members(4);
      await db.insert(bookings).values(holders.map((h) => ({ userId: h.id, classId: lastSeat })));
      const racers = await members(10);

      const results = await Promise.all(
        racers.map((u) => bookClass(asMember(u), { classId: lastSeat, idempotencyKey: newKey() })),
      );

      const winners = results.flatMap((r, i) => (r.ok ? [{ data: r.data, user: racers[i] }] : []));
      expect(winners).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.code === "CLASS_FULL")).toHaveLength(9);
      expect(await bookedCount(lastSeat)).toBe(5);

      const [row] = await db
        .select({ userId: bookings.userId, classId: bookings.classId, status: bookings.status })
        .from(bookings)
        .where(eq(bookings.id, winners[0].data.id));
      expect(row).toEqual({ userId: winners[0].user.id, classId: lastSeat, status: "booked" });
    },
  );
});

describe("idempotency", () => {
  it("same user + same key ×10 in parallel: one booking row, ten identical responses", async () => {
    const key = newKey();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => bookClass(asMember(alice), { classId, idempotencyKey: key })),
    );

    expect(results[0]).toMatchObject({ ok: true, status: 201 });
    for (const r of results) expect(r).toEqual(results[0]);
    const [{ rows }] = await db
      .select({ rows: count() })
      .from(bookings)
      .where(and(eq(bookings.userId, alice.id), eq(bookings.classId, classId)));
    expect(rows).toBe(1);
    expect(await keyRows(alice.id)).toBe(1);
  });

  it("same key with a different payload → IDEMPOTENCY_MISMATCH, and nothing is booked", async () => {
    const key = newKey();
    expectOk(await bookClass(asMember(alice), { classId, idempotencyKey: key }));
    const { id: other } = await createClass(coach.id);

    expect(await bookClass(asMember(alice), { classId: other, idempotencyKey: key })).toEqual({
      ok: false,
      code: "IDEMPOTENCY_MISMATCH",
      status: 422,
    });
    expect(await bookedCount(other)).toBe(0);
  });

  it("keys are scoped per user: another user's identical key is an independent request", async () => {
    const key = newKey();
    expectOk(await bookClass(asMember(alice), { classId, idempotencyKey: key }));
    const bobs = expectOk(await bookClass(asMember(bob), { classId, idempotencyKey: key }));
    expect(bobs.userId).toBe(bob.id);
    expect(await bookedCount(classId)).toBe(2);
  });

  it("same user, 10 different keys in parallel → 1 success and 9 ALREADY_BOOKED", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => bookClass(asMember(alice), { classId, idempotencyKey: newKey() })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "ALREADY_BOOKED")).toHaveLength(9);
    expect(await bookedCount(classId)).toBe(1);
  });

  it("a stored CLASS_FULL is replayed even after a seat frees up; a new key then succeeds", async () => {
    const { id: tiny } = await createClass(coach.id, { capacity: 1 });
    const bobs = expectOk(await bookClass(asMember(bob), { classId: tiny, idempotencyKey: newKey() }));

    const key = newKey();
    expect(await bookClass(asMember(alice), { classId: tiny, idempotencyKey: key })).toMatchObject({ code: "CLASS_FULL" });
    expectOk(await cancelMyBooking(asMember(bob), { bookingId: bobs.id, idempotencyKey: newKey() }));

    expect(await bookClass(asMember(alice), { classId: tiny, idempotencyKey: key })).toEqual({
      ok: false,
      code: "CLASS_FULL",
      status: 409,
    });
    expectOk(await bookClass(asMember(alice), { classId: tiny, idempotencyKey: newKey() }));
  });

  it("an unexpected failure (lock timeout) rolls back the key; a retry with the same key succeeds", async () => {
    const release = await holdClassLock(classId);
    const key = newKey();
    let busy: BookingResult;
    const started = performance.now();
    let waitedMs: number;
    try {
      busy = await bookClass(asMember(alice), { classId, idempotencyKey: key }); // waits lock_timeout (2s)
      waitedMs = performance.now() - started;
    } finally {
      await release();
    }
    expect(busy).toEqual({ ok: false, code: "BUSY", status: 503, retryAfter: 1 });
    // Regression: lock_timeout was 5s, holding a pooled connection that long per waiter.
    expect(waitedMs).toBeGreaterThanOrEqual(1_900);
    expect(waitedMs).toBeLessThan(3_500);
    expect(await keyRows(alice.id)).toBe(0);
    expect(await bookedCount(classId)).toBe(0);

    const retry = await bookClass(asMember(alice), { classId, idempotencyKey: key });
    expect(retry).toMatchObject({ ok: true, status: 201 });
    expect(await bookedCount(classId)).toBe(1);
  });

  it("over HTTP: the same Idempotency-Key header replays the first response; a malformed key is 400", async () => {
    await signIn(alice);
    const key = newKey();
    const send = () => bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }, { "idempotency-key": key }), undefined);
    const first = await send();
    const second = await send();
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await second.json()).toEqual(await first.json());
    expect(await bookedCount(classId)).toBe(1);

    const bad = await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }, { "idempotency-key": "1" }), undefined);
    expect(bad.status).toBe(400);
  });
});

describe("pool protection (regression: lock waits could hold every pooled connection)", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("booking transactions stuck behind a class lock use at most half the pool, so other queries stay fast", async () => {
    const contenders = 25; // more than DATABASE_POOL_MAX (20) in the integration env
    const release = await holdClassLock(classId);
    let pending: Promise<BookingResult[]> | undefined;
    let readMs: number;
    try {
      pending = Promise.all(
        Array.from({ length: contenders }, () => bookClass(asMember(alice), { classId, idempotencyKey: newKey() })),
      );
      await sleep(200); // let the admitted transactions reach the class lock and the rest queue in-process
      const t0 = performance.now();
      readMs = await Promise.race([
        db.select({ id: gymClasses.id }).from(gymClasses).limit(1).then(() => performance.now() - t0),
        sleep(1_000).then(() => Number.POSITIVE_INFINITY),
      ]);
    } finally {
      await release();
    }
    const results = await pending;

    expect(readMs).toBeLessThan(500);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "ALREADY_BOOKED")).toHaveLength(contenders - 1);
    expect(await bookedCount(classId)).toBe(1);
  });

  it("a booking that waits over 1s for a slot gets BUSY without claiming its key; a retry with the key works", async () => {
    expect(BOOKING_TX_CONCURRENCY).toBe(10); // half of DATABASE_POOL_MAX=20
    const release = await holdClassLock(classId);
    let fillers: Promise<BookingResult[]> | undefined;
    let extra: BookingResult;
    let waitedMs: number;
    const key = newKey();
    try {
      fillers = Promise.all(
        Array.from({ length: BOOKING_TX_CONCURRENCY }, () => bookClass(asMember(alice), { classId, idempotencyKey: newKey() })),
      );
      const t0 = performance.now();
      extra = await bookClass(asMember(bob), { classId, idempotencyKey: key });
      waitedMs = performance.now() - t0;
    } finally {
      await release();
    }
    await fillers;

    expect(extra).toEqual({ ok: false, code: "BUSY", status: 503, retryAfter: 1 });
    expect(waitedMs).toBeGreaterThanOrEqual(900);
    expect(waitedMs).toBeLessThan(1_900);
    expect(await keyRows(bob.id)).toBe(0);
    expect(await bookClass(asMember(bob), { classId, idempotencyKey: key })).toMatchObject({ ok: true, status: 201 });
  });
});

describe("cancel", () => {
  it("frees the seat, so the next booking succeeds", async () => {
    const { id: tiny } = await createClass(coach.id, { capacity: 1 });
    const mine = expectOk(await bookClass(asMember(alice), { classId: tiny, idempotencyKey: newKey() }));
    expect(await bookClass(asMember(bob), { classId: tiny, idempotencyKey: newKey() })).toMatchObject({ code: "CLASS_FULL" });

    const cancelled = expectOk(await cancelMyBooking(asMember(alice), { bookingId: mine.id, idempotencyKey: newKey() }));
    expect(cancelled).toMatchObject({ id: mine.id, status: "cancelled", cancelledAt: expect.any(String) });
    expectOk(await bookClass(asMember(bob), { classId: tiny, idempotencyKey: newKey() }));
    expect(await bookedCount(tiny)).toBe(1);
  });

  it("is idempotent: the same key replays, a new key returns the already-cancelled booking unchanged", async () => {
    const mine = expectOk(await bookClass(asMember(alice), { classId, idempotencyKey: newKey() }));
    const key = newKey();
    const first = await cancelMyBooking(asMember(alice), { bookingId: mine.id, idempotencyKey: key });
    expect(await cancelMyBooking(asMember(alice), { bookingId: mine.id, idempotencyKey: key })).toEqual(first);

    const again = await cancelMyBooking(asMember(alice), { bookingId: mine.id, idempotencyKey: newKey() });
    expect(again).toEqual({ ...first, status: 200 });
    expect(expectOk(again).cancelledAt).toBe(expectOk(first).cancelledAt);
  });

  it("parallel books and cancels on one class: no deadlock, counts consistent, never over capacity", async () => {
    for (let round = 0; round < 5; round++) {
      const { id: busyClass } = await createClass(coach.id, { capacity: 3 });
      const holders = await members(3);
      const held = await Promise.all(
        holders.map(async (u) => expectOk(await bookClass(asMember(u), { classId: busyClass, idempotencyKey: newKey() }))),
      );
      const bookers = await members(5);

      const [cancels, books] = await Promise.all([
        Promise.all(held.map((b, i) => cancelMyBooking(asMember(holders[i]), { bookingId: b.id, idempotencyKey: newKey() }))),
        Promise.all(bookers.map((u) => bookClass(asMember(u), { classId: busyClass, idempotencyKey: newKey() }))),
      ]);

      for (const r of [...cancels, ...books]) expect(r.ok || r.code === "CLASS_FULL").toBe(true); // no BUSY/deadlock
      expect(cancels.every((r) => r.ok)).toBe(true);
      const winners = books.filter((r) => r.ok).length;
      expect(winners).toBeLessThanOrEqual(3);
      expect(await bookedCount(busyClass)).toBe(winners);
    }
  });
});

describe("rules and authorization", () => {
  it("no active membership → FORBIDDEN (checked before the start time)", async () => {
    const noMembership = await createUser("member");
    const { id: past } = await createClass(coach.id, { startsInMs: -60_000 });
    expect(await bookClass(asMember(noMembership), { classId, idempotencyKey: newKey() })).toMatchObject({ code: "FORBIDDEN" });
    expect(await bookClass(asMember(noMembership), { classId: past, idempotencyKey: newKey() })).toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("past class → CLASS_STARTED; unknown class → NOT_FOUND", async () => {
    const { id: past } = await createClass(coach.id, { startsInMs: -60_000 });
    expect(await bookClass(asMember(alice), { classId: past, idempotencyKey: newKey() })).toMatchObject({
      code: "CLASS_STARTED",
      status: 409,
    });
    expect(
      await bookClass(asMember(alice), { classId: "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f", idempotencyKey: newKey() }),
    ).toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("coaches and admins cannot book or cancel as members (FORBIDDEN, no key stored)", async () => {
    const admin = await createUser("admin");
    expect(await bookClass(asMember(coach), { classId, idempotencyKey: newKey() })).toMatchObject({ code: "FORBIDDEN" });
    expect(await bookClass(asMember(admin), { classId, idempotencyKey: newKey() })).toMatchObject({ code: "FORBIDDEN" });
    expect(await cancelMyBooking(asMember(coach), { bookingId: newKey(), idempotencyKey: newKey() })).toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await keyRows(coach.id)).toBe(0);
  });

  it("IDOR: member A cannot cancel or read member B's booking (404); B's booking is untouched", async () => {
    const bobs = expectOk(await bookClass(asMember(bob), { classId, idempotencyKey: newKey() }));
    expect(await cancelMyBooking(asMember(alice), { bookingId: bobs.id, idempotencyKey: newKey() })).toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    await expect(getBooking(asMember(alice), bobs.id)).rejects.toMatchObject({ status: 404 });
    expect(await cancelMyBooking(asMember(alice), { bookingId: "1 OR 1=1", idempotencyKey: newKey() })).toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await getBooking(asMember(bob), bobs.id)).status).toBe("booked");
  });

  it("never trusts smuggled fields: extra keys are rejected by the strict schema", async () => {
    await expect(
      bookClass(asMember(alice), { classId, idempotencyKey: newKey(), userId: bob.id } as never),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect(await bookedCount(classId)).toBe(0);
  });

  it("unauthenticated HTTP requests are 401 before any work", async () => {
    signOutLocally();
    expect((await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }), undefined)).status).toBe(401);
    const id = newKey();
    expect((await cancelPOST(jsonRequest("POST", `/api/bookings/${id}/cancel`), idCtx(id))).status).toBe(401);
  });

  it(`rate-limits booking mutations per user: request ${BOOKING_MUTATION_LIMIT + 1} in a minute is 429 with Retry-After`, async () => {
    await signIn(alice);
    const key = newKey(); // replays still count
    for (let i = 0; i < BOOKING_MUTATION_LIMIT; i++) {
      const res = await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }, { "idempotency-key": key }), undefined);
      expect(res.status).toBe(201);
    }
    const limited = await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }, { "idempotency-key": key }), undefined);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "RATE_LIMITED" });
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);

    await signIn(bob); // per user, not global
    expect((await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }), undefined)).status).toBe(201);
  });
});

describe("purgeExpiredIdempotencyKeys", () => {
  it("deletes only keys older than 24 hours", async () => {
    const now = Date.now();
    const row = (ageMs: number) => ({
      userId: alice.id,
      key: newKey(),
      scope: "booking.create",
      requestHash: "h",
      responseStatus: 201,
      responseBody: {},
      createdAt: new Date(now - ageMs),
    });
    const HOUR = 60 * 60 * 1000;
    await db.insert(idempotencyKeys).values([row(25 * HOUR), row(24 * HOUR + 1000), row(23 * HOUR), row(0)]);

    expect(await purgeExpiredIdempotencyKeys(new Date(now))).toBe(2);
    expect(await keyRows(alice.id)).toBe(2);
    expect(await purgeExpiredIdempotencyKeys(new Date(now))).toBe(0);
  });
});
