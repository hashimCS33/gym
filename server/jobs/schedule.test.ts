import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleRecurring } from "./schedule";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("scheduleRecurring", () => {
  it("runs after the initial delay, then every interval, until stopped", async () => {
    const task = vi.fn(async () => {});
    const stop = scheduleRecurring("job", task, { initialDelayMs: 1_000, intervalMs: 10_000 });

    await vi.advanceTimersByTimeAsync(999);
    expect(task).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(task).toHaveBeenCalledTimes(2);

    stop();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("does not keep the process alive (unref'd timers)", () => {
    const unref = vi.fn();
    let fireInitial!: () => void;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void) => {
      fireInitial = callback;
      return { unref };
    }) as unknown as typeof setTimeout);
    vi.spyOn(globalThis, "setInterval").mockReturnValue({ unref } as unknown as ReturnType<typeof setInterval>);
    scheduleRecurring("job", async () => {}, { initialDelayMs: 1, intervalMs: 1 });
    expect(unref).toHaveBeenCalledTimes(1); // initial timer
    fireInitial();
    expect(unref).toHaveBeenCalledTimes(2); // interval timer
  });

  it("skips a tick while the previous run is still going", async () => {
    let finish!: () => void;
    const task = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const stop = scheduleRecurring("job", task, { initialDelayMs: 0, intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(350);
    expect(task).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(100);
    expect(task).toHaveBeenCalledTimes(2);
    stop();
  });

  it("logs failures as a safe summary only and keeps the schedule running", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const task = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(Object.assign(new Error("Failed query: delete ... params: secret"), { cause: { code: "57014" } }))
      .mockResolvedValue(undefined);
    const stop = scheduleRecurring("idempotency-purge", task, { initialDelayMs: 0, intervalMs: 100 });

    await vi.advanceTimersByTimeAsync(0);
    expect(spy).toHaveBeenCalledWith("job idempotency-purge failed", { name: "Error", pgCode: "57014", constraint: undefined });
    await vi.advanceTimersByTimeAsync(100);
    expect(task).toHaveBeenCalledTimes(2);
    stop();
  });
});
