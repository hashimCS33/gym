import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLimiter, QUEUE_FULL, QUEUE_TIMEOUT } from "./concurrency";

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createLimiter", () => {
  it("never runs more than `max` tasks at once and starts queued tasks in FIFO order", async () => {
    const limiter = createLimiter({ max: 2, maxWaitMs: 1_000, maxQueue: 10 });
    const gates = [deferred(), deferred(), deferred(), deferred()];
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    const runs = gates.map((gate, i) =>
      limiter.run(async () => {
        started.push(i);
        peak = Math.max(peak, ++running);
        await gate.promise;
        running--;
        return i;
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual([0, 1]);
    expect(limiter.stats()).toEqual({ active: 2, queued: 2 });

    gates[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual([0, 1, 2]);
    gates[0].resolve();
    gates[2].resolve();
    gates[3].resolve();
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);
    expect(limiter.stats()).toEqual({ active: 0, queued: 0 });
  });

  it("gives up after maxWaitMs without running the task", async () => {
    const limiter = createLimiter({ max: 1, maxWaitMs: 500, maxQueue: 10 });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const task = vi.fn(async () => "ran");
    const second = limiter.run(task);

    await vi.advanceTimersByTimeAsync(499);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await second).toBe(QUEUE_TIMEOUT);
    expect(task).not.toHaveBeenCalled();
    expect(limiter.stats()).toEqual({ active: 1, queued: 0 });

    gate.resolve();
    await first;
    expect(limiter.stats()).toEqual({ active: 0, queued: 0 });
  });

  it("rejects immediately when the queue is full", async () => {
    const limiter = createLimiter({ max: 1, maxWaitMs: 500, maxQueue: 1 });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const queued = limiter.run(async () => "queued");
    expect(await limiter.run(async () => "overflow")).toBe(QUEUE_FULL);
    gate.resolve();
    await first;
    expect(await queued).toBe("queued");
  });

  it("releases the slot when a task throws", async () => {
    const limiter = createLimiter({ max: 1, maxWaitMs: 500, maxQueue: 10 });
    await expect(limiter.run(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await limiter.run(async () => "next")).toBe("next");
    expect(limiter.stats()).toEqual({ active: 0, queued: 0 });
  });

  it("validates its options", () => {
    expect(() => createLimiter({ max: 0, maxWaitMs: 1, maxQueue: 1 })).toThrow();
    expect(() => createLimiter({ max: 1.5, maxWaitMs: 1, maxQueue: 1 })).toThrow();
  });
});
