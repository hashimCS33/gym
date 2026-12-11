import { safeErrorSummary } from "@/server/errors";

// Pure timer logic (no DB/Redis imports), so `instrumentation.ts` can load it at server start for free.

/**
 * Runs `task` after `initialDelayMs`, then every `intervalMs`, in this process. Timers are unref'd (they never
 * keep a process alive), overlapping runs are skipped, and failures are logged as a safe summary only.
 * Returns a function that stops the schedule. Cross-instance deduplication is the task's job (see the purge lock).
 */
export function scheduleRecurring(
  name: string,
  task: () => Promise<unknown>,
  { initialDelayMs, intervalMs }: { initialDelayMs: number; intervalMs: number },
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await task();
    } catch (error) {
      console.error(`job ${name} failed`, safeErrorSummary(error));
    } finally {
      running = false;
    }
  };

  let interval: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => {
    void tick();
    interval = setInterval(() => void tick(), intervalMs);
    interval.unref?.();
  }, initialDelayMs);
  first.unref?.();

  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}
