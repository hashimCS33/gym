import { NextResponse } from "next/server";
import { requireRole } from "@/server/auth/session";
import { setUserRole } from "@/server/data/users";
import { readJson, route, type IdContext } from "@/server/http";

export const PATCH = route<IdContext>(async (req, { params }) => {
  const admin = await requireRole("admin");
  return NextResponse.json({ user: await setUserRole(admin, (await params).id, await readJson(req)) });
});
