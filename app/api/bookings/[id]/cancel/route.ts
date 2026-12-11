import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { cancelMyBooking } from "@/server/data/bookings";
import { route, type IdContext } from "@/server/http";

export const POST = route<IdContext>(async (_req, { params }) => {
  const user = await requireUser();
  return NextResponse.json({ booking: await cancelMyBooking(user, (await params).id) });
});
