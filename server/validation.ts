import { z } from "zod";
import { classType, userRole } from "@/db/schema/enums";
import { dayKey, nextDays } from "@/lib/gym-time";
import { notFound } from "@/server/errors";
import { PERSON_NAME_MAX } from "@/lib/limits";

// Boundary schemas for all client input. Always `.strict()` (z.strictObject): unknown keys are rejected,
// so clients can never smuggle `userId`, `role` or other fields into writes.

export const idSchema = z.uuid();

/** Path ids: a malformed id is indistinguishable from a missing resource (404), never a 400. */
export function parseIdOr404(value: unknown): string {
  const result = idSchema.safeParse(value);
  if (!result.success) throw notFound();
  return result.data;
}

export const loginSchema = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
});

const newPassword = z.string().min(12).max(256);

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(256),
  newPassword,
});

/** Request body of `POST /api/bookings`. */
export const bookClassSchema = z.strictObject({ classId: idSchema });

/** Client-generated idempotency key (UUID), sent as the `Idempotency-Key` header or in Server Action input. */
export const idempotencyKeySchema = idSchema;

/** Data-layer input of `bookClass`. The user always comes from the session, never from here. */
export const bookClassInputSchema = z.strictObject({ classId: idSchema, idempotencyKey: idempotencyKeySchema });

/**
 * Data-layer input of `cancelMyBooking`. A malformed `bookingId` is treated as not found (404), like path ids;
 * one over 64 characters is not an id at all and is rejected outright (400), before any hashing or queries.
 */
export const cancelBookingInputSchema = z.strictObject({
  bookingId: z.string().max(64),
  idempotencyKey: idempotencyKeySchema,
});

const isoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

export const createClassSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120),
    coachId: idSchema,
    startsAt: isoDate,
    endsAt: isoDate,
    capacity: z.int().min(1).max(500),
    type: z.enum(classType.enumValues).optional(),
    room: z.string().trim().min(1).max(60).optional(),
  })
  .refine((v) => v.endsAt > v.startsAt, { path: ["endsAt"], message: "must be after startsAt" });

/** `currentPassword` is the acting admin's own password, required only for changes to or from `admin`. */
export const setRoleSchema = z.strictObject({
  role: z.enum(userRole.enumValues),
  currentPassword: z.string().min(1).max(256).optional(),
});

/**
 * `/schedule` search params. Not strict on purpose: a page cannot answer 400, and links may carry unrelated
 * params (tracking, `tab`). Unknown keys are dropped and malformed values fall back to defaults.
 */
export const scheduleSearchSchema = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  type: z.enum(classType.enumValues).optional().catch(undefined),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateClassInput = z.infer<typeof createClassSchema>;

/** Admin edit of a future class: any subset of the create fields (at least one). Times are re-checked merged. */
export const updateClassSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120),
    coachId: idSchema,
    startsAt: isoDate,
    endsAt: isoDate,
    capacity: z.int().min(1).max(500),
    type: z.enum(classType.enumValues),
    room: z.string().trim().min(1).max(60).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "nothing to change" });

export const cancelClassSchema = z.strictObject({ reason: z.string().trim().min(1).max(200) });

/** A weekly series: the first occurrence plus 2–12 weeks in total. */
export const createClassSeriesSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120),
    coachId: idSchema,
    startsAt: isoDate,
    endsAt: isoDate,
    capacity: z.int().min(1).max(500),
    type: z.enum(classType.enumValues).optional(),
    room: z.string().trim().min(1).max(60).optional(),
    weeks: z.int().min(2).max(12),
  })
  .refine((v) => v.endsAt > v.startsAt, { path: ["endsAt"], message: "must be after startsAt" });

/** A real calendar day `YYYY-MM-DD` (rejects e.g. 2026-02-30). */
export const dayKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((key) => {
    const date = new Date(`${key}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === key;
  }, "not a calendar day");

/** A day from `from` to `to` days after today (in the gym's time zone), inclusive. */
function dayWithin(from: number, to: number) {
  return dayKeySchema.refine((key) => nextDays(dayKey(new Date()), to + 1).slice(from).includes(key), "out of range");
}

/** Lifecycle inputs: the member comes from the path/argument, the plan price from the catalog (never input). */
export const sellMembershipSchema = z.strictObject({
  planId: idSchema,
  startsOn: dayWithin(0, 30),
  idempotencyKey: idempotencyKeySchema,
});
export const renewMembershipSchema = z.strictObject({ planId: idSchema, idempotencyKey: idempotencyKeySchema });
export const pauseMembershipSchema = z.strictObject({ resumeOn: dayWithin(1, 90) });

/** E.164, e.g. +31612345678. */
const phoneSchema = z.string().regex(/^\+[1-9]\d{6,14}$/);
const personName = z.string().trim().min(1).max(PERSON_NAME_MAX);

/** Front desk creates a member; only admins (`user:create:staff`) may pass a role other than member. */
export const createAccountSchema = z.strictObject({
  name: personName,
  email: z.email().max(254),
  phone: phoneSchema.optional(),
  role: z.enum(["member", "coach", "staff"]).optional(),
  idempotencyKey: idempotencyKeySchema,
});

export const updateMemberSchema = z.strictObject({
  name: personName,
  email: z.email().max(254),
  phone: phoneSchema.nullable().optional(),
});

/** `currentPassword`: the actor's own password, required when the target is not a member (step-up). */
export const reissuePasswordSchema = z.strictObject({ currentPassword: z.string().min(1).max(256).optional() });

/** `/staff/members` search params: lenient like the schedule (a page cannot answer 400). */
export const memberListSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(["all", "active", "paused", "no_membership", "deactivated"]).optional().catch(undefined),
  cursor: idSchema.nullish().catch(undefined),
});
