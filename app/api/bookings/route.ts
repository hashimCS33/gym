import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { bookClass, listMyBookings } from "@/server/data/bookings";
import { readJson, route } from "@/server/http";

export const GET = route(async () => {
  const user = await requireUser();
  return NextResponse.json({ bookings: await listMyBookings(user) });
});

export const POST = route(async (req) => {
  const user = await requireUser();
  return NextResponse.json({ booking: await bookClass(user, await readJson(req)) }, { status: 201 });
});
