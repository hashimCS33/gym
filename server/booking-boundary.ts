import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import type { BookingResult } from "@/lib/booking-result";
import { idempotencyKeySchema } from "@/server/validation";

/**
 * `Idempotency-Key` request header (UUID). Malformed → ZodError (400 via `route()`). Missing → a fresh
 * server-side key: the request still runs exactly once, but a retry cannot replay it (the partial unique
 * index still prevents a second booking). Browsers always send one (see BookButton).
 */
export function idempotencyKeyFrom(headers: Headers): string {
  const raw = headers.get("idempotency-key");
  return raw === null ? randomUUID() : idempotencyKeySchema.parse(raw.trim());
}

/** Maps a booking result to JSON: `{ booking }` on success, `{ error: CODE }` plus Retry-After otherwise. */
export function bookingResultResponse(result: BookingResult): Response {
  if (result.ok) return NextResponse.json({ booking: result.data }, { status: result.status });
  const headers: Record<string, string> = {};
  if (result.retryAfter !== undefined) headers["Retry-After"] = String(result.retryAfter);
  return NextResponse.json({ error: result.code }, { status: result.status, headers });
}

/** Seat counts and booking lists are always re-read from the server after a mutation. */
export function revalidateBookingViews(): void {
  revalidatePath("/schedule");
  revalidatePath("/bookings");
  revalidatePath("/classes/[id]", "page");
}
