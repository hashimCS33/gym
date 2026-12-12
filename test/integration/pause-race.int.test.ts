import { and, count, eq, gt } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { bookings, gymClasses } from "@/db/schema";
import { dayKey, nextDays } from "@/lib/gym-time";
import { bookClass } from "@/server/data/bookings";
import { pauseMembership, sellMembership } from "@/server/data/membership-lifecycle";
import { createClass, createPlanRow, createUser, newKey } from "./helpers";

// Deterministic interleaving: hold the next booking transaction after its INSERT, before COMMIT (storeResult is
// the last step inside the transaction), run a pause, then let the booking commit.
const gate = vi.hoisted(() => ({ hold: null as null | { reached: () => void; release: Promise<void> } }));

vi.mock("@/server/data/idempotency", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/server/data/idempotency")>();
  return {
    ...mod,
    storeResult: async (...args: Parameters<typeof mod.storeResult>) => {
      const hold = gate.hold;
      if (hold) {
        gate.hold = null;
        hold.reached();
        await hold.release;
      }
      return mod.storeResult(...args);
    },
  };
});

function holdNextCommit() {
  let reached!: () => void;
  let release!: () => void;
  const isReached = new Promise<void>((r) => (reached = r));
  gate.hold = { reached, release: new Promise<void>((r) => (release = r)) };
  return { isReached, release };
}

const DAY = 24 * 60 * 60 * 1000;

describe("pause vs an in-flight booking (regression: unlocked membership read in bookClass)", () => {
  it("a booking that passed its membership check before the pause cannot leave a seat after it", async () => {
    const staff = await createUser("staff");
    const member = await createUser("member");
    const coach = await createUser("coach");
    const { id: planId } = await createPlanRow();
    const today = dayKey(new Date());
    const sold = await sellMembership({ id: staff.id, role: "staff" }, member.id, { planId, startsOn: today, idempotencyKey: newKey() });
    expect(sold.ok).toBe(true);
    const c = await createClass(coach.id, { startsInMs: 2 * DAY });

    const { isReached, release } = holdNextCommit();
    const booking = bookClass({ id: member.id, role: "member" }, { classId: c.id, idempotencyKey: newKey() });
    await isReached; // inserted, not committed
    const pause = pauseMembership({ id: staff.id, role: "staff" }, member.id, { resumeOn: nextDays(today, 8)[7] });
    await new Promise((r) => setTimeout(r, 300)); // the pause commits now, or waits for the booking
    release();

    const [bookingResult, pauseResult] = await Promise.all([booking, pause]);
    expect(bookingResult.ok).toBe(true);
    expect(pauseResult).toMatchObject({ ok: true, data: { releasedBookings: 1 } });
    const [{ n }] = await db
      .select({ n: count() })
      .from(bookings)
      .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
      .where(and(eq(bookings.userId, member.id), eq(bookings.status, "booked"), gt(gymClasses.startsAt, new Date())));
    expect(n).toBe(0);
  });
});
