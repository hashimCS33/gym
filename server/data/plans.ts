import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { membershipPlans } from "@/db/schema";
import { assertCanAny, can } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { AppError, isUniqueViolation, notFound } from "@/server/errors";
import { parseIdOr404 } from "@/server/validation";
import { recordAudit } from "./audit";

export const planColumns = {
  id: membershipPlans.id,
  code: membershipPlans.code,
  name: membershipPlans.name,
  durationDays: membershipPlans.durationDays,
  priceCents: membershipPlans.priceCents,
  currency: membershipPlans.currency,
  isActive: membershipPlans.isActive,
};

const planFields = {
  name: z.string().trim().min(1).max(60),
  durationDays: z.int().min(1).max(730),
  priceCents: z.int().min(0).max(10_000_000),
};

export const createPlanSchema = z.strictObject({
  code: z.string().regex(/^[a-z0-9-]{2,32}$/),
  ...planFields,
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
});
/** The code is immutable once created (memberships and audit events refer to it). */
export const updatePlanSchema = z.strictObject(planFields);
export const setPlanActiveSchema = z.strictObject({ active: z.boolean() });

/** Staff see active plans (what can be sold); admins may include archived ones. */
export async function listPlans(user: SessionUser, { includeArchived = false }: { includeArchived?: boolean }) {
  assertCanAny(user.role, "plan:read");
  const all = includeArchived && can(user.role, "plan:manage");
  return db
    .select(planColumns)
    .from(membershipPlans)
    .where(all ? undefined : eq(membershipPlans.isActive, true))
    .orderBy(desc(membershipPlans.isActive), asc(membershipPlans.durationDays), asc(membershipPlans.code))
    .limit(200);
}

export async function createPlan(admin: SessionUser, input: unknown) {
  assertCanAny(admin.role, "plan:manage");
  const data = createPlanSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(membershipPlans)
        .values({ code: data.code, name: data.name, durationDays: data.durationDays, priceCents: data.priceCents, currency: data.currency })
        .returning(planColumns);
      await recordAudit(tx, { actorId: admin.id, action: "plan.created", targetType: "plan", targetId: plan.id, metadata: { planCode: plan.code } });
      return plan;
    });
  } catch (error) {
    if (isUniqueViolation(error, "membership_plans_code_uniq")) throw new AppError(409, "plan_code_taken");
    throw error;
  }
}

/** Editing a plan never changes memberships already sold (they keep their own dates and price snapshot). */
export async function updatePlan(admin: SessionUser, planId: unknown, input: unknown) {
  assertCanAny(admin.role, "plan:manage");
  const data = updatePlanSchema.parse(input);
  const id = parseIdOr404(planId);
  return db.transaction(async (tx) => {
    const [plan] = await tx
      .update(membershipPlans)
      .set({ name: data.name, durationDays: data.durationDays, priceCents: data.priceCents })
      .where(eq(membershipPlans.id, id))
      .returning(planColumns);
    if (!plan) throw notFound();
    await recordAudit(tx, { actorId: admin.id, action: "plan.updated", targetType: "plan", targetId: plan.id, metadata: { planCode: plan.code } });
    return plan;
  });
}

/** Archive (stop selling) or restore. Plans are never deleted. */
export async function setPlanActive(admin: SessionUser, planId: unknown, input: unknown) {
  assertCanAny(admin.role, "plan:manage");
  const id = parseIdOr404(planId);
  const { active } = setPlanActiveSchema.parse(input);
  return db.transaction(async (tx) => {
    const [plan] = await tx.update(membershipPlans).set({ isActive: active }).where(eq(membershipPlans.id, id)).returning(planColumns);
    if (!plan) throw notFound();
    await recordAudit(tx, {
      actorId: admin.id,
      action: active ? "plan.restored" : "plan.archived",
      targetType: "plan",
      targetId: plan.id,
      metadata: { planCode: plan.code },
    });
    return plan;
  });
}
