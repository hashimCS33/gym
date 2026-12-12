import "server-only";
import { and, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { memberships } from "@/db/schema";
import { dayKey } from "@/lib/gym-time";
import { recordAudit } from "./audit";
import { resumeRow } from "./membership-lifecycle";

/**
 * Maintenance jobs (no session user; scheduled by `server/jobs/*`, never reachable from a request). Each batch
 * locks membership rows only, `FOR UPDATE SKIP LOCKED`: rows a front-desk transaction holds are skipped and picked
 * up next run, so a job never waits on (or deadlocks with) the user → membership lock order.
 */

/** `active` → `expired` where the end date has passed. Returns how many rows changed. */
export async function expireMemberships(now: Date = new Date(), { batchSize = 500 }: { batchSize?: number } = {}): Promise<number> {
  let total = 0;
  for (;;) {
    const changed = await db.transaction(async (tx) => {
      const due = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.status, "active"), lte(memberships.endsAt, now)))
        .limit(batchSize)
        .for("update", { skipLocked: true });
      if (due.length === 0) return 0;
      await tx
        .update(memberships)
        .set({ status: "expired" })
        .where(inArray(memberships.id, due.map((d) => d.id)));
      return due.length;
    });
    total += changed;
    if (changed < batchSize) return total;
  }
}

/** `paused` → `active` where the resume date has come, shifting the end date like a manual resume (audited). */
export async function autoResumeMemberships(now: Date = new Date(), { batchSize = 200 }: { batchSize?: number } = {}): Promise<number> {
  let total = 0;
  for (;;) {
    const changed = await db.transaction(async (tx) => {
      const due = await tx
        .select({ id: memberships.id, userId: memberships.userId, endsAt: memberships.endsAt, pausedAt: memberships.pausedAt })
        .from(memberships)
        .where(and(eq(memberships.status, "paused"), lte(memberships.resumeOn, now)))
        .limit(batchSize)
        .for("update", { skipLocked: true });
      for (const m of due) {
        const row = await resumeRow(tx, m, now);
        await recordAudit(tx, {
          actorId: null,
          action: "membership.resumed",
          targetType: "user",
          targetId: m.userId,
          metadata: { membershipId: row.id, endsOn: dayKey(row.endsAt), automatic: true },
        });
      }
      return due.length;
    });
    total += changed;
    if (changed < batchSize) return total;
  }
}
