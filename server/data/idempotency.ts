import "server-only";
import { and, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import type { Tx } from "@/db/client";
import { idempotencyKeys } from "@/db/schema";
import type { Failure, Success } from "@/lib/booking-result";
import type { IdempotencyScope } from "@/server/request-hash";

export type { IdempotencyScope };

/** Keys (and their stored responses) are kept for 24 hours; see `purgeExpiredIdempotencyKeys`. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export type Claim =
  | { kind: "claimed"; id: string }
  | { kind: "replay"; result: Success<unknown> | Failure }
  | { kind: "mismatch" }
  | { kind: "in-flight" };

/**
 * Claims `(user, scope, key)` inside the caller's transaction. If another transaction holds the same key,
 * the INSERT waits on the unique index until it commits (→ replay) or rolls back (→ this one claims it).
 */
export async function claimKey(
  tx: Tx,
  claim: { userId: string; scope: IdempotencyScope; key: string; hash: string },
): Promise<Claim> {
  const [claimed] = await tx
    .insert(idempotencyKeys)
    .values({ userId: claim.userId, scope: claim.scope, key: claim.key, requestHash: claim.hash })
    .onConflictDoNothing({ target: [idempotencyKeys.userId, idempotencyKeys.scope, idempotencyKeys.key] })
    .returning({ id: idempotencyKeys.id });
  if (claimed) return { kind: "claimed", id: claimed.id };

  // READ COMMITTED: this new statement sees the row committed by the transaction we waited for.
  const [stored] = await tx
    .select({
      requestHash: idempotencyKeys.requestHash,
      responseStatus: idempotencyKeys.responseStatus,
      responseBody: idempotencyKeys.responseBody,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, claim.userId),
        eq(idempotencyKeys.scope, claim.scope),
        eq(idempotencyKeys.key, claim.key),
      ),
    )
    .limit(1);

  // Committed rows always carry a response; anything else (e.g. purged in between) is transient.
  if (!stored || stored.responseStatus === null || stored.responseBody === null) return { kind: "in-flight" };
  if (stored.requestHash !== claim.hash) return { kind: "mismatch" };
  return { kind: "replay", result: stored.responseBody as Success<unknown> | Failure };
}

/** Saves the final result on the claimed row; commits together with the booking change. */
export async function storeResult(tx: Tx, id: string, result: { ok: boolean; status: number }): Promise<void> {
  await tx
    .update(idempotencyKeys)
    .set({ responseStatus: result.status, responseBody: result })
    .where(eq(idempotencyKeys.id, id));
}

/**
 * Maintenance job (no session user, not exposed to clients; scheduled by `server/jobs/idempotency-purge.ts`):
 * deletes keys older than 24 hours in batches, so one run never holds long locks or returns huge result sets.
 * Expired rows are never in flight (claims are fresh rows), so this cannot race a booking transaction.
 */
export async function purgeExpiredIdempotencyKeys(
  now: Date = new Date(),
  { batchSize = 1_000 }: { batchSize?: number } = {},
): Promise<number> {
  if (Number.isNaN(now.getTime())) throw new Error("purgeExpiredIdempotencyKeys: invalid time");
  const cutoff = new Date(now.getTime() - IDEMPOTENCY_TTL_MS);
  let total = 0;
  for (;;) {
    const expired = db
      .select({ id: idempotencyKeys.id })
      .from(idempotencyKeys)
      .where(lt(idempotencyKeys.createdAt, cutoff))
      .limit(batchSize);
    const deleted = await db
      .delete(idempotencyKeys)
      .where(inArray(idempotencyKeys.id, expired))
      .returning({ id: idempotencyKeys.id });
    total += deleted.length;
    if (deleted.length < batchSize) return total;
  }
}
