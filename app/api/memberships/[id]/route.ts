import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getMembership } from "@/server/data/memberships";
import { route, type IdContext } from "@/server/http";

export const GET = route<IdContext>(async (_req, { params }) => {
  const user = await requireUser();
  return NextResponse.json({ membership: await getMembership(user, (await params).id) });
});
