import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { memberships } from "@/db/schema";
import { MEMBERSHIP_EXPIRY_LOCK_KEY, MEMBERSHIP_RESUME_LOCK_KEY, runMembershipMaintenance } from "@/server/jobs/membership-maintenance";
import { redis } from "@/server/redis";
import { createUser } from "./helpers";

// The resume phase fails (e.g. a bad row); the expiry phase must still run, and the failure must name its phase.
const { failExpiry } = vi.hoisted(() => ({ failExpiry: { on: false } }));
vi.mock("@/server/data/membership-jobs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/data/membership-jobs")>();
  return {
    ...real,
    autoResumeMemberships: vi.fn(async () => {
      throw new Error("resume batch failed");
    }),
    expireMemberships: vi.fn(async (now: Date) => {
      if (failExpiry.on) throw new Error("expiry batch failed");
      return real.expireMemberships(now);
    }),
  };
});

const DAY = 24 * 60 * 60 * 1000;
afterEach(() => {
  failExpiry.on = false;
  vi.restoreAllMocks();
});

describe("runMembershipMaintenance", () => {
  it("a failing resume phase does not stop expiry; the failure is logged with its phase and still reported", async () => {
    const member = await createUser("member");
    const [lapsed] = await db
      .insert(memberships)
      .values({ userId: member.id, plan: "monthly", status: "active", startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) })
      .returning({ id: memberships.id });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const failure = await runMembershipMaintenance().catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).message).toMatch(/resume/);
    expect((failure as AggregateError).errors.map((e: Error) => e.message)).toEqual(["resume batch failed"]);
    const [row] = await db.select({ status: memberships.status }).from(memberships).where(eq(memberships.id, lapsed.id));
    expect(row.status).toBe("expired");
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/membership-maintenance/), expect.objectContaining({ phase: "resume" }));
    expect(await redis.exists(MEMBERSHIP_RESUME_LOCK_KEY)).toBe(0); // released, so the next tick retries
  });

  it("both phases failing are reported together, each by name, and both locks are released", async () => {
    failExpiry.on = true;
    vi.spyOn(console, "error").mockImplementation(() => {});

    const failure = await runMembershipMaintenance().catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).message).toBe("membership-maintenance failed: resume, expire");
    expect((failure as AggregateError).errors.map((e: Error) => e.message)).toEqual(["resume batch failed", "expiry batch failed"]);
    expect(await redis.exists(MEMBERSHIP_RESUME_LOCK_KEY)).toBe(0);
    expect(await redis.exists(MEMBERSHIP_EXPIRY_LOCK_KEY)).toBe(0);
  });

  it("a failed lock release is logged and never hides the phase's own error", async () => {
    vi.spyOn(redis, "eval").mockRejectedValue(new Error("redis gone"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const failure = await runMembershipMaintenance().catch((e: unknown) => e);
    expect((failure as AggregateError).errors.map((e: Error) => e.message)).toEqual(["resume batch failed"]);
    expect(error).toHaveBeenCalledWith("job membership-maintenance lock release failed", expect.objectContaining({ key: MEMBERSHIP_RESUME_LOCK_KEY }));
  });
});
