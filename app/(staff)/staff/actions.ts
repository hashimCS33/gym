"use server";

import { ok, type OpsResult } from "@/lib/ops-result";
import {
  createAccount,
  deactivateMember,
  reactivateMember,
  reissueTemporaryPassword,
  updateMember,
} from "@/server/data/members";
import {
  cancelMembership,
  pauseMembership,
  renewMembership,
  resumeMembership,
  sellMembership,
} from "@/server/data/membership-lifecycle";
import { createPlan, setPlanActive, updatePlan } from "@/server/data/plans";
import { cancelClass, createClassSeries, updateClass } from "@/server/data/class-ops";
import { createClass } from "@/server/data/classes";
import { checkIn, checkInByQuery } from "@/server/data/check-ins";
import { runStaffAction } from "@/server/ops-boundary";
import { limitCheckIn } from "@/server/rate-limit";

const ADMIN = { roles: ["admin" as const] };
const CHECKIN = { limit: limitCheckIn };

// Thin boundary: every action authenticates, rate-limits and maps errors in `runStaffAction`; the data layer
// Zod-parses each argument as untrusted and scopes rows to accounts the caller may manage.

export async function createAccountAction(input: unknown) {
  return runStaffAction((user) => createAccount(user, input));
}

export async function updateMemberAction(memberId: unknown, input: unknown) {
  return runStaffAction(async (user) => ok(await updateMember(user, memberId, input)));
}

export async function reissuePasswordAction(memberId: unknown, input: unknown) {
  return runStaffAction((user) => reissueTemporaryPassword(user, memberId, input));
}

export async function deactivateMemberAction(memberId: unknown) {
  return runStaffAction((user) => deactivateMember(user, memberId));
}

export async function reactivateMemberAction(memberId: unknown) {
  return runStaffAction((user) => reactivateMember(user, memberId));
}

export async function sellMembershipAction(memberId: unknown, input: unknown) {
  return runStaffAction((user) => sellMembership(user, memberId, input));
}

export async function renewMembershipAction(memberId: unknown, input: unknown) {
  return runStaffAction((user) => renewMembership(user, memberId, input));
}

export async function pauseMembershipAction(memberId: unknown, input: unknown) {
  return runStaffAction((user) => pauseMembership(user, memberId, input));
}

export async function resumeMembershipAction(memberId: unknown) {
  return runStaffAction((user) => resumeMembership(user, memberId));
}

export async function cancelMembershipAction(memberId: unknown) {
  return runStaffAction((user) => cancelMembership(user, memberId));
}

export async function createPlanAction(input: unknown): Promise<OpsResult<{ id: string }>> {
  return runStaffAction(async (user) => ok({ id: (await createPlan(user, input)).id }, 201));
}

export async function updatePlanAction(planId: unknown, input: unknown): Promise<OpsResult<{ id: string }>> {
  return runStaffAction(async (user) => ok({ id: (await updatePlan(user, planId, input)).id }));
}

export async function setPlanActiveAction(planId: unknown, input: unknown): Promise<OpsResult<{ id: string }>> {
  return runStaffAction(async (user) => ok({ id: (await setPlanActive(user, planId, input)).id }));
}

/** One class, or a weekly series when the input has `weeks` (2–12). */
export async function createClassAction(input: unknown): Promise<OpsResult<{ classIds: string[] }>> {
  const series = typeof input === "object" && input !== null && "weeks" in input;
  return runStaffAction(async (user) => {
    if (series) return ok({ classIds: (await createClassSeries(user, input)).classIds }, 201);
    return ok({ classIds: [(await createClass(user, input)).id] }, 201);
  }, ADMIN);
}

export async function updateClassAction(classId: unknown, input: unknown): Promise<OpsResult<{ id: string }>> {
  return runStaffAction(async (user) => ok({ id: (await updateClass(user, classId, input)).id }), ADMIN);
}

export async function cancelClassAction(classId: unknown, input: unknown) {
  return runStaffAction(async (user) => ok(await cancelClass(user, classId, input)), ADMIN);
}

export async function checkInAction(memberId: unknown) {
  return runStaffAction(async (user) => ok(await checkIn(user, memberId)), CHECKIN);
}

export async function checkInByQueryAction(input: unknown) {
  return runStaffAction(async (user) => ok(await checkInByQuery(user, input)), CHECKIN);
}
