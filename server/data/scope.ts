import "server-only";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import type { Tx } from "@/db/client";
import { gymClasses, users } from "@/db/schema";
import { manageableRoles } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { notFound } from "@/server/errors";
import { parseIdOr404 } from "@/server/validation";

const accountColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  deactivatedAt: users.deactivatedAt,
};

/**
 * The account `rawId` if the actor may manage it (staff: members; admins: members, coaches, staff), else 404.
 * Malformed ids are 404 too. With `lock`, the row is locked `FOR NO KEY UPDATE` (never `FOR UPDATE`: FK inserts
 * on bookings, keys and audit rows take KEY SHARE on users, which NO KEY UPDATE does not block).
 */
export async function findManageableAccount(actor: SessionUser, rawId: unknown, opts: { tx?: Tx; lock?: boolean } = {}) {
  const id = parseIdOr404(rawId);
  const roles = manageableRoles(actor.role);
  if (roles.length === 0) throw notFound();
  const query = (opts.tx ?? db)
    .select(accountColumns)
    .from(users)
    .where(and(eq(users.id, id), inArray(users.role, roles)))
    .limit(1);
  const [row] = opts.lock ? await query.for("no key update") : await query;
  if (!row) throw notFound();
  return row;
}

/**
 * Whether a coach still teaches a class that hasn't ended and isn't cancelled (blocks deactivation and losing the
 * coach role). Run it unlocked before revoking sessions, so a refusal signs no one out, and again in the
 * transaction (`createClass` locks the coach row `FOR SHARE`, so the locked answer is final).
 */
export async function coachHasUpcomingClasses(q: Tx | typeof db, coachId: string, now = new Date()): Promise<boolean> {
  const [row] = await q
    .select({ id: gymClasses.id })
    .from(gymClasses)
    .where(and(eq(gymClasses.coachId, coachId), gt(gymClasses.endsAt, now), isNull(gymClasses.cancelledAt)))
    .limit(1);
  return row !== undefined;
}
