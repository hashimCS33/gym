/** Returned instead of running the task when no slot freed up within `maxWaitMs`. */
export const QUEUE_TIMEOUT: unique symbol = Symbol("queue-timeout");
/** Returned instead of running the task when `maxQueue` tasks are already waiting. */
export const QUEUE_FULL: unique symbol = Symbol("queue-full");

export type Limiter = {
  run<T>(task: () => Promise<T>): Promise<T | typeof QUEUE_TIMEOUT | typeof QUEUE_FULL>;
  stats(): { active: number; queued: number };
};

/**
 * In-process concurrency limiter (counting semaphore with a bounded FIFO queue and a wait deadline).
 * Used to keep one kind of work from holding every pooled DB connection: callers that cannot get a slot
 * in time get a sentinel back instead of queueing on the pool, where they would block everyone else.
 */
export function createLimiter(options: { max: number; maxWaitMs: number; maxQueue: number }): Limiter {
  const { max, maxWaitMs, maxQueue } = options;
  if (!Number.isInteger(max) || max < 1) throw new Error("Limiter max must be a positive integer");
  if (!Number.isInteger(maxQueue) || maxQueue < 0) throw new Error("Limiter maxQueue must be a non-negative integer");

  let active = 0;
  const queue: Array<() => void> = [];

  // Resolves true once a slot is held, false on timeout. A released slot is handed straight to the next waiter.
  function acquire(): Promise<boolean> | boolean {
    if (active < max) {
      active++;
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const grant = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        const index = queue.indexOf(grant);
        if (index !== -1) queue.splice(index, 1);
        resolve(false);
      }, maxWaitMs);
      queue.push(grant);
    });
  }

  function release(): void {
    const next = queue.shift();
    if (next) next();
    else active--;
  }

  return {
    async run(task) {
      if (active >= max && queue.length >= maxQueue) return QUEUE_FULL;
      if (!(await acquire())) return QUEUE_TIMEOUT;
      try {
        return await task();
      } finally {
        release();
      }
    },
    stats: () => ({ active, queued: queue.length }),
  };
}
