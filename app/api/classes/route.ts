import { NextResponse } from "next/server";
import { requireRole } from "@/server/auth/session";
import { createClass } from "@/server/data/classes";
import { readJson, route } from "@/server/http";

export const POST = route(async (req) => {
  const admin = await requireRole("admin");
  return NextResponse.json({ class: await createClass(admin, await readJson(req)) }, { status: 201 });
});
