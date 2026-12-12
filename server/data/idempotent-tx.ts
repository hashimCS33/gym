import "server-only";
import { sql } from "drizzle-orm";
import { db, dbPoolMax } from "@/db";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/server/auth/session";
import { createLimiter, QUEUE_FULL, QUEUE_TIMEOUT } from "@/server/concurrency";
import { pgErrorCode, safeErrorSummary } from "@/server/errors";
import { requestHash, type IdempotencyScope } from "@/server/request-hash";
import { claimKey, storeResult } from "./idempotency";

/**
 * Locking transactions (bookings, memberships, class operations) may wait on hot row locks. Cap how many hold
 * a pooled connection at once (half the pool), so a burst cannot starve every other query in this process.
 * Callers beyond the cap wait in-process for at most 1s, then get BUSY (retryable, with the same key).
 */
export const LOCKING_TX_CONCURRENCY = Math.max(1, Math.floor(dbPoolMax / 2));
const lockingTxLimiter = createLimiter({ max: LOCKING_TX_CONCURRENCY, maxWaitMs: 1_000, maxQueue: 200 });

/** lock_not_available, query_canceled (statement_timeout), deadlock_detected, serialization_failure. */
const TRANSIENT_PG_CODES = new Set(["55P03", "57014", "40P01", "40001"]);

/**
 * Global lock order (every transaction; skipping steps is fine, reordering is not):
 *   idempotency key → users row (FOR NO KEY UPDATE, never FOR UPDATE) → memberships row
 *   (FOR NO KEY UPDATE for writers, FOR SHARE for booking) → gym_classes rows (FOR UPDATE, ascending id) → bookings
 *
 * Runs `work` in one READ COMMITTED transaction with `lock_timeout 2s` / `statement_timeout 5s`, behind the
 * shared process limiter. Lock and statement timeouts, deadlocks and a full queue become `busy()`; anything
 * else is rethrown (and rolls back).
 */
export async function withLockedTx<R>(label: string, work: (tx: Tx) => Promise<R>, busy: () => R): Promise<R> {
  try {
    const outcome = await lockingTxLimiter.run(() =>
      db.transaction(
        async (tx) => {
          // Fail fast with BUSY instead of holding connections (SET takes no bind parameters, so literals).
          await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
          await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
          return work(tx);
        },
        { isolationLevel: "read committed" },
      ),
    );
    if (outcome === QUEUE_TIMEOUT || outcome === QUEUE_FULL) {
      console.warn(`${label} not admitted (${outcome === QUEUE_FULL ? "queue full" : "queue timeout"})`);
      return busy();
    }
    return outcome;
  } catch (error) {
    const code = pgErrorCode(error);
    if (code && TRANSIENT_PG_CODES.has(code)) {
      console.warn(`${label} rolled back (transient)`, safeErrorSummary(error));
      return busy();
    }
    throw error;
  }
}

type StorableResult = { ok: boolean; status: number };

/**
 * One idempotent mutation: claim the key → `work` → store the result → commit, inside `withLockedTx`.
 *
 * - Replays return the stored result without doing any work; a key reused with another payload is `mismatch()`.
 * - Business rejections are returned (not thrown), so they commit with their stored response and replay.
 * - Unexpected errors roll everything back, including the key, so the client can retry with it.
 * - `redact` shapes what is stored (and therefore replayed): secrets such as a temporary password are
 *   returned once to the caller and never persisted.
 */
export async function withIdempotentTx<R extends StorableResult>(
  user: SessionUser,
  scope: IdempotencyScope,
  key: string,
  payload: Record<string, unknown>,
  work: (tx: Tx) => Promise<R>,
  results: { busy: () => R; mismatch: () => R; redact?: (result: R) => R; label?: string },
): Promise<R> {
  const hash = requestHash(scope, payload);
  return withLockedTx(
    results.label ?? scope,
    async (tx) => {
      const claim = await claimKey(tx, { userId: user.id, scope, key, hash });
      if (claim.kind === "replay") return claim.result as unknown as R;
      if (claim.kind === "mismatch") return results.mismatch();
      if (claim.kind === "in-flight") return results.busy();

      const result = await work(tx);
      await storeResult(tx, claim.id, results.redact ? results.redact(result) : result);
      return result;
    },
    results.busy,
  );
}
