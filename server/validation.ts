import { z } from "zod";
import { classType, userRole } from "@/db/schema/enums";
import { notFound } from "@/server/errors";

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
