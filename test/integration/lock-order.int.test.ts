import { and, eq, gt } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { bookings, gymClasses, memberships } from "@/db/schema";
import { dayKey, nextDays } from "@/lib/gym-time";
import { bookClass, cancelMyBooking } from "@/server/data/bookings";
import { cancelClass, updateClass } from "@/server/data/class-ops";
import { pauseMembership, resumeMembership } from "@/server/data/membership-lifecycle";
import { AppError } from "@/server/errors";
import { createActiveMembership, createClass, createUser, newKey } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const DAY = 24 * 60 * 60 * 1000;

/** Deterministic, so a failure can be replayed. */
function rng(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    return s % n;
  };
}

afterEach(() => vi.restoreAllMocks());

describe("mixed lock-order stress", () => {
  it("200 random books, cancels, pauses, resumes, class cancels and edits: no deadlock, invariants hold", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const admin = await createUser("admin");
    const staff = await createUser("staff");
    const coach = await createUser("coach");
    const members = await Promise.all(Array.from({ length: 6 }, () => createUser("member")));
    await Promise.all(members.map((m) => createActiveMembership(m.id)));
    const classes = await Promise.all(Array.from({ length: 5 }, (_, i) => createClass(coach.id, { startsInMs: (i + 1) * DAY, capacity: 3 })));
    const resumeOn = nextDays(dayKey(new Date()), 6)[5];
    const pick = rng(20261212);
    const unexpected: unknown[] = [];

    const op = async () => {
      const m = members[pick(members.length)];
      const c = classes[pick(classes.length)];
      switch (pick(6)) {
        case 0:
        case 1:
          return bookClass(as(m), { classId: c.id, idempotencyKey: newKey() });
        case 2: {
          const [b] = await db
            .select({ id: bookings.id })
            .from(bookings)
            .where(and(eq(bookings.userId, m.id), eq(bookings.status, "booked")))
            .limit(1);
          return b && cancelMyBooking(as(m), { bookingId: b.id, idempotencyKey: newKey() });
        }
        case 3:
          return pick(2) ? pauseMembership(as(staff), m.id, { resumeOn }) : resumeMembership(as(staff), m.id);
        case 4:
          return pick(4) === 0 ? cancelClass(as(admin), c.id, { reason: "stress" }) : updateClass(as(admin), c.id, { capacity: 1 + pick(4) });
        default:
          return updateClass(as(admin), c.id, { title: `Class ${pick(100)}` });
      }
    };

    for (let batch = 0; batch < 10; batch++) {
      await Promise.all(
        Array.from({ length: 20 }, () =>
          op().catch((error: unknown) => {
            if (!(error instanceof AppError)) unexpected.push(error);
          }),
        ),
      );
    }

    expect(unexpected).toEqual([]);
    const deadlocks = warn.mock.calls.filter((call) => JSON.stringify(call).includes("40P01"));
    expect(deadlocks).toEqual([]);

    const now = new Date();
    for (const c of classes) {
      const [cls] = await db.select({ capacity: gymClasses.capacity, cancelledAt: gymClasses.cancelledAt }).from(gymClasses).where(eq(gymClasses.id, c.id));
      const booked = await db.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.classId, c.id), eq(bookings.status, "booked")));
      expect(booked.length).toBeLessThanOrEqual(cls.capacity);
      if (cls.cancelledAt) expect(booked).toHaveLength(0);
    }
    for (const m of members) {
      const [current] = await db.select({ status: memberships.status }).from(memberships).where(eq(memberships.userId, m.id));
      if (current.status !== "paused") continue;
      const future = await db
        .select({ id: bookings.id })
        .from(bookings)
        .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
        .where(and(eq(bookings.userId, m.id), eq(bookings.status, "booked"), gt(gymClasses.startsAt, now)));
      expect(future).toHaveLength(0);
    }
  });
});
