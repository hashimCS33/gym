"use server";

import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { fail, type BookingResult } from "@/lib/booking-result";
import { requireUser, type SessionUser } from "@/server/auth/session";
import { revalidateBookingViews } from "@/server/booking-boundary";
import { bookClass, cancelMyBooking } from "@/server/data/bookings";
import { AppError, safeErrorSummary } from "@/server/errors";
import { limitBookingMutation } from "@/server/rate-limit";

// Thin boundary: authenticate → rate-limit → data layer (which Zod-parses the input) → typed result.
// Input types are a convenience for callers only; the data layer parses them as untrusted.

async function runBookingMutation(op: (user: SessionUser) => Promise<BookingResult>): Promise<BookingResult> {
  try {
    const user = await requireUser();
    const limited = await limitBookingMutation(user.id);
    if (limited) return limited;

    const result = await op(user);
    // Refresh seat counts whenever the outcome may differ from what the page showed.
    if (result.ok || result.code === "ALREADY_BOOKED" || result.code === "CLASS_FULL") revalidateBookingViews();
    return result;
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AppError && error.status === 401) return fail("UNAUTHENTICATED");
    // e.g. a temporary-password session (403 password_change_required): fail closed, nothing was changed.
    if (error instanceof AppError && error.status === 403) return fail("FORBIDDEN");
    if (error instanceof ZodError) return fail("INVALID_REQUEST");
    console.error("booking action failed", safeErrorSummary(error));
    return fail("INTERNAL_ERROR");
  }
}

export async function bookClassAction(input: { classId: string; idempotencyKey: string }): Promise<BookingResult> {
  return runBookingMutation((user) => bookClass(user, input));
}

export async function cancelBookingAction(input: { bookingId: string; idempotencyKey: string }): Promise<BookingResult> {
  return runBookingMutation((user) => cancelMyBooking(user, input));
}
