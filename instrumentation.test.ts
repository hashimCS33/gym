import { afterEach, describe, expect, it, vi } from "vitest";

const scheduleRecurring = vi.fn(() => () => {});
vi.mock("@/server/jobs/schedule", () => ({ scheduleRecurring }));

const runIdempotencyPurge = vi.fn(async () => ({ ran: true, deleted: 0 }));
vi.mock("@/server/jobs/idempotency-purge", () => ({ runIdempotencyPurge }));

const runMembershipMaintenance = vi.fn(async () => ({}));
vi.mock("@/server/jobs/membership-maintenance", () => ({ runMembershipMaintenance }));

afterEach(() => {
  vi.unstubAllEnvs();
  scheduleRecurring.mockClear();
  runIdempotencyPurge.mockClear();
  runMembershipMaintenance.mockClear();
});

describe("instrumentation register() (regression: the idempotency purge was never scheduled)", () => {
  it("schedules the hourly purge on the Node.js runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("./instrumentation");
    await register();

    const call = (scheduleRecurring.mock.calls as unknown as [string, () => Promise<void>, object][]).find(([n]) => n === "idempotency-purge");
    expect(call).toBeDefined();
    const [name, task, timing] = call!;
    expect(name).toBe("idempotency-purge");
    expect(timing).toEqual({ initialDelayMs: 60_000, intervalMs: 3_600_000 });

    // The job module (DB + Redis clients) is only loaded when the task first runs.
    expect(runIdempotencyPurge).not.toHaveBeenCalled();
    await task();
    expect(runIdempotencyPurge).toHaveBeenCalledTimes(1);
  });

  it("schedules nothing on the Edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register } = await import("./instrumentation");
    await register();
    expect(scheduleRecurring).not.toHaveBeenCalled();
  });

  it("schedules the hourly membership maintenance (expiry + auto-resume), loaded lazily", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("./instrumentation");
    await register();
    const names = (scheduleRecurring.mock.calls as unknown as [string][]).map(([n]) => n);
    expect(names.sort()).toEqual(["idempotency-purge", "membership-maintenance"]);
    const [, task, timing] = (scheduleRecurring.mock.calls as unknown as [string, () => Promise<void>, object][]).find(([n]) => n === "membership-maintenance")!;
    expect(timing).toEqual({ initialDelayMs: 60_000, intervalMs: 3_600_000 });
    expect(runMembershipMaintenance).not.toHaveBeenCalled();
    await task();
    expect(runMembershipMaintenance).toHaveBeenCalledTimes(1);
  });
});
