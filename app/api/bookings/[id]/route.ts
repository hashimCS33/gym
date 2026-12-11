import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getBooking } from "@/server/data/bookings";
import { route, type IdContext } from "@/server/http";

export const GET = route<IdContext>(async (_req, { params }) => {
  const user = await requireUser();
  return NextResponse.json({ booking: await getBooking(user, (await params).id) });
});
