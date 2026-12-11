import { z } from "zod";
import { userRole } from "@/db/schema/enums";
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

export const bookClassSchema = z.strictObject({ classId: idSchema });

const isoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

export const createClassSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120),
    coachId: idSchema,
    startsAt: isoDate,
    endsAt: isoDate,
    capacity: z.int().min(1).max(500),
  })
  .refine((v) => v.endsAt > v.startsAt, { path: ["endsAt"], message: "must be after startsAt" });

export const setRoleSchema = z.strictObject({ role: z.enum(userRole.enumValues) });

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateClassInput = z.infer<typeof createClassSchema>;
