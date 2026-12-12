import "server-only";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { memberships } from "@/db/schema";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { notFound } from "@/server/errors";
import { parseIdOr404 } from "@/server/validation";

const membershipColumns = {
  id: memberships.id,
  userId: memberships.userId,
  plan: memberships.plan,
  status: memberships.status,
  startsAt: memberships.startsAt,
  endsAt: memberships.endsAt,
};

/** The caller's current (active or paused) membership, else their most recent one, else null. */
export async function getMyMembership(user: SessionUser) {
  assertCanAny(user.role, "membership:read:own");
  const [row] = await db
    .select({ ...membershipColumns, resumeOn: memberships.resumeOn })
    .from(memberships)
    .where(eq(memberships.userId, user.id))
    .orderBy(desc(sql`${memberships.status} IN ('active', 'paused')`), desc(memberships.endsAt))
    .limit(1);
  return row ?? null;
}

export async function getMembership(user: SessionUser, membershipId: unknown) {
  assertCanAny(user.role, "membership:read:own", "membership:read:any");
  const id = parseIdOr404(membershipId);
  const scope: SQL = can(user.role, "membership:read:any")
    ? eq(memberships.id, id)
    : (and(eq(memberships.id, id), eq(memberships.userId, user.id)) as SQL);
  const [row] = await db.select(membershipColumns).from(memberships).where(scope).limit(1);
  if (!row) throw notFound();
  return row;
}
