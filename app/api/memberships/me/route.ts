import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getMyMembership } from "@/server/data/memberships";
import { route } from "@/server/http";

export const GET = route(async () => {
  const user = await requireUser();
  return NextResponse.json({ membership: await getMyMembership(user) });
});
