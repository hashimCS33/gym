import { requireUser } from "@/server/auth/session";
import { bookingResultResponse, idempotencyKeyFrom, revalidateBookingViews } from "@/server/booking-boundary";
import { cancelMyBooking } from "@/server/data/bookings";
import { route, type IdContext } from "@/server/http";
import { limitBookingMutation } from "@/server/rate-limit";
import { parseIdOr404 } from "@/server/validation";

/** Header `Idempotency-Key: <uuid>`. Cancelling an already cancelled booking returns 200 with it. */
export const POST = route<IdContext>(async (req, { params }) => {
  const user = await requireUser();
  const limited = await limitBookingMutation(user.id);
  if (limited) return bookingResultResponse(limited);

  const bookingId = parseIdOr404((await params).id); // any malformed path id is 404, whatever its length
  const idempotencyKey = idempotencyKeyFrom(req.headers);
  const result = await cancelMyBooking(user, { bookingId, idempotencyKey });
  if (result.ok) revalidateBookingViews();
  return bookingResultResponse(result);
});
