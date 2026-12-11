import { requireUser } from "@/server/auth/session";
import { bookingResultResponse, idempotencyKeyFrom, revalidateBookingViews } from "@/server/booking-boundary";
import { cancelMyBooking } from "@/server/data/bookings";
import { route, type IdContext } from "@/server/http";
import { limitBookingMutation } from "@/server/rate-limit";

/** Header `Idempotency-Key: <uuid>`. Cancelling an already cancelled booking returns 200 with it. */
export const POST = route<IdContext>(async (req, { params }) => {
  const user = await requireUser();
  const limited = await limitBookingMutation(user.id);
  if (limited) return bookingResultResponse(limited);

  const idempotencyKey = idempotencyKeyFrom(req.headers);
  const result = await cancelMyBooking(user, { bookingId: (await params).id, idempotencyKey });
  if (result.ok) revalidateBookingViews();
  return bookingResultResponse(result);
});
