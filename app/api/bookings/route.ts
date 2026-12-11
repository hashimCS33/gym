import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { bookingResultResponse, idempotencyKeyFrom, revalidateBookingViews } from "@/server/booking-boundary";
import { bookClass, listMyBookings } from "@/server/data/bookings";
import { readJson, route } from "@/server/http";
import { limitBookingMutation } from "@/server/rate-limit";
import { bookClassSchema } from "@/server/validation";

export const GET = route(async () => {
  const user = await requireUser();
  return NextResponse.json({ bookings: await listMyBookings(user) });
});

/** Body `{ classId }`, header `Idempotency-Key: <uuid>`. Same key + same body replays the first response. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const limited = await limitBookingMutation(user.id);
  if (limited) return bookingResultResponse(limited);

  const idempotencyKey = idempotencyKeyFrom(req.headers);
  const { classId } = bookClassSchema.parse(await readJson(req));
  const result = await bookClass(user, { classId, idempotencyKey });
  if (result.ok) revalidateBookingViews();
  return bookingResultResponse(result);
});
