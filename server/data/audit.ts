import "server-only";
import { and, desc, eq, inArray, like, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "@/db";
import type { Tx } from "@/db/client";
import { auditEvents, users } from "@/db/schema";
import { assertCanAny } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { idSchema } from "@/server/validation";
import { findManageableAccount } from "./scope";

const id = idSchema;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.int().min(0).max(100_000);
const planCode = z.string().regex(/^[a-z0-9-]{2,32}$/);
const empty = z.strictObject({});

/**
 * Allowed metadata per action: ids, codes, dates and counts only. Never passwords, emails or free text, except
 * the class cancellation reason the admin typed (≤200 characters, shown to staff).
 */
export const AUDIT_METADATA = {
  "account.created": z.strictObject({ role: z.enum(["member", "coach", "staff"]) }),
  "member.updated": z.strictObject({ fields: z.array(z.enum(["name", "email", "phone"])).min(1).max(3) }),
  "password.reissued": empty,
  "member.deactivated": z.strictObject({ membershipId: id.nullable(), releasedBookings: count }),
  "member.reactivated": empty,
  "membership.sold": z.strictObject({ membershipId: id, planCode, startsOn: day, endsOn: day, priceCents: count.max(10_000_000) }),
  "membership.renewed": z.strictObject({ membershipId: id, planCode, endsOn: day }),
  "membership.paused": z.strictObject({ membershipId: id, resumeOn: day, releasedBookings: count }),
  "membership.resumed": z.strictObject({ membershipId: id, endsOn: day, automatic: z.boolean() }),
  "membership.cancelled": z.strictObject({ membershipId: id, releasedBookings: count }),
  "plan.created": z.strictObject({ planCode }),
  "plan.updated": z.strictObject({ planCode }),
  "plan.archived": z.strictObject({ planCode }),
  "plan.restored": z.strictObject({ planCode }),
  "class.updated": z.strictObject({ fields: z.array(z.enum(["title", "type", "room", "coachId", "startsAt", "endsAt", "capacity"])).min(1) }),
  "class.cancelled": z.strictObject({ reason: z.string().max(200), releasedBookings: count }),
  "class.series_created": z.strictObject({ seriesId: id, occurrences: z.int().min(2).max(12) }),
  "checkin.succeeded": z.strictObject({ checkInId: id, repeated: z.boolean() }),
  "checkin.denied": z.strictObject({ reason: z.enum(["no_membership", "paused", "expired", "cancelled", "deactivated", "not_started"]) }),
  "attendance.marked": z.strictObject({ bookingId: id, attendance: z.enum(["attended", "no_show"]) }),
} as const;

export type AuditAction = keyof typeof AUDIT_METADATA;
type TargetType = "user" | "plan" | "class" | "booking";

/**
 * Inserts one event inside the caller's transaction, so it commits or rolls back with the change it records.
 * Invalid metadata is a bug in the caller, not bad user input: it throws a plain Error (logged as an internal
 * error), never a ZodError (which the action boundary would show as "check the form").
 */
export async function recordAudit<A extends AuditAction>(
  tx: Tx,
  event: { actorId: string | null; action: A; targetType: TargetType; targetId: string; metadata: z.input<(typeof AUDIT_METADATA)[A]> },
): Promise<void> {
  const metadata = AUDIT_METADATA[event.action].safeParse(event.metadata);
  const targetId = idSchema.safeParse(event.targetId);
  if (!metadata.success || !targetId.success) {
    throw new Error(`invalid audit event: ${event.action}`, { cause: metadata.error ?? targetId.error });
  }
  await tx.insert(auditEvents).values({
    actorId: event.actorId,
    action: event.action,
    targetType: event.targetType,
    targetId: targetId.data,
    metadata: metadata.data,
  });
}

const actor = alias(users, "actor");
const target = alias(users, "target");

const eventColumns = {
  id: auditEvents.id,
  action: auditEvents.action,
  targetType: auditEvents.targetType,
  targetId: auditEvents.targetId,
  metadata: auditEvents.metadata,
  createdAt: auditEvents.createdAt,
  actorName: actor.name,
};

const PAGE = 50;

export const auditFilterSchema = z.object({
  area: z.enum(["account", "member", "password", "membership", "plan", "class", "checkin", "attendance"]).optional().catch(undefined),
  cursor: idSchema.optional().catch(undefined),
});

/** Admin-only full trail, newest first, 50 per page (keyset on created_at, id). */
export async function listAuditEvents(user: SessionUser, input: unknown) {
  assertCanAny(user.role, "audit:read");
  const { area, cursor } = auditFilterSchema.parse(input);
  const filters: SQL[] = [];
  if (area) filters.push(like(auditEvents.action, `${area}.%`)); // enum value, not user text
  if (cursor) {
    // Compared in SQL: a JS Date would cut created_at to milliseconds and skip events sharing a timestamp.
    filters.push(sql`(${auditEvents.createdAt}, ${auditEvents.id}) < (select c.created_at, c.id from audit_events c where c.id = ${cursor})`);
  }
  const rows = await db
    .select({ ...eventColumns, targetName: target.name })
    .from(auditEvents)
    .leftJoin(actor, eq(actor.id, auditEvents.actorId))
    .leftJoin(target, and(eq(auditEvents.targetType, "user"), eq(target.id, auditEvents.targetId)))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(PAGE + 1);
  return { items: rows.slice(0, PAGE), nextCursor: rows.length > PAGE ? rows[PAGE - 1].id : null };
}

/** Front-desk view of one member's membership and check-in history (newest 50). */
export async function listMemberHistory(user: SessionUser, memberId: unknown) {
  assertCanAny(user.role, "member:history:read");
  const member = await findManageableAccount(user, memberId);
  const memberActions = (Object.keys(AUDIT_METADATA) as AuditAction[]).filter((a) => a.startsWith("membership.") || a.startsWith("checkin."));
  return db
    .select(eventColumns)
    .from(auditEvents)
    .leftJoin(actor, eq(actor.id, auditEvents.actorId))
    .where(and(eq(auditEvents.targetType, "user"), eq(auditEvents.targetId, member.id), inArray(auditEvents.action, memberActions)))
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(PAGE);
}
