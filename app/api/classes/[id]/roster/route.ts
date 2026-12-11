import { NextResponse } from "next/server";
import { requireRole } from "@/server/auth/session";
import { listMyClassRoster } from "@/server/data/classes";
import { route, type IdContext } from "@/server/http";

export const GET = route<IdContext>(async (_req, { params }) => {
  const user = await requireRole("coach", "admin");
  return NextResponse.json(await listMyClassRoster(user, (await params).id));
});
