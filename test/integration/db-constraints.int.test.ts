import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { bookings, memberships, users } from "@/db/schema";
import { createActiveMembership, createClass, createPlanRow, createUser, insertBooking } from "./helpers";

// The database is the last line of defence: states the code never writes must be impossible to store.
// Each case writes one illegal row directly and expects Postgres to refuse it by constraint name.

const DAY = 24 * 60 * 60 * 1000;

async function violation(write: Promise<unknown>): Promise<string | undefined> {
  try {
    await write;
    return undefined;
  } catch (error) {
    for (let e: unknown = error; e; e = (e as { cause?: unknown }).cause) {
      const name = (e as { constraint_name?: unknown }).constraint_name;
      if (typeof name === "string") return name;
    }
    throw error;
  }
}

let member: Awaited<ReturnType<typeof createUser>>;
beforeEach(async () => {
  member = await createUser("member");
});

describe("memberships", () => {
  it("an active membership cannot carry a pause start without a resume date (or the reverse)", async () => {
    const { id } = await createActiveMembership(member.id);
    expect(await violation(db.update(memberships).set({ pausedAt: new Date() }).where(eq(memberships.id, id)))).toBe("memberships_paused_at_matches_status");
    expect(await violation(db.update(memberships).set({ resumeOn: new Date(Date.now() + DAY) }).where(eq(memberships.id, id)))).toBe("memberships_resume_on_matches_status");
  });

  it("a catalog sale has both a plan and a price; a legacy row has neither", async () => {
    const plan = await createPlanRow();
    const { id } = await createActiveMembership(member.id); // legacy: no plan, no price
    expect(await violation(db.update(memberships).set({ planId: plan.id }).where(eq(memberships.id, id)))).toBe("memberships_plan_and_price_together");
    expect(await violation(db.update(memberships).set({ priceCents: 4900 }).where(eq(memberships.id, id)))).toBe("memberships_plan_and_price_together");
    expect(await violation(db.update(memberships).set({ planId: plan.id, priceCents: 4900 }).where(eq(memberships.id, id)))).toBeUndefined();
  });
});

describe("bookings", () => {
  it("attendance and the time it was marked are set together", async () => {
    const coach = await createUser("coach");
    const { id } = await insertBooking(member.id, (await createClass(coach.id)).id);
    expect(await violation(db.update(bookings).set({ attendance: "attended" }).where(eq(bookings.id, id)))).toBe("bookings_attendance_marked_together");
    expect(await violation(db.update(bookings).set({ attendanceMarkedAt: new Date() }).where(eq(bookings.id, id)))).toBe("bookings_attendance_marked_together");
  });

  it("only a cancelled booking has a cancellation source", async () => {
    const coach = await createUser("coach");
    const { id } = await insertBooking(member.id, (await createClass(coach.id)).id);
    expect(await violation(db.update(bookings).set({ cancellationSource: "staff" }).where(eq(bookings.id, id)))).toBe("bookings_cancellation_source_only_when_cancelled");
  });
});

describe("users", () => {
  it("a temporary password always has an expiry, and an expiry always means a temporary password", async () => {
    expect(await violation(db.update(users).set({ mustChangePassword: true }).where(eq(users.id, member.id)))).toBe("users_temporary_password_has_expiry");
    expect(await violation(db.update(users).set({ passwordExpiresAt: new Date(Date.now() + DAY) }).where(eq(users.id, member.id)))).toBe("users_temporary_password_has_expiry");
  });
});
