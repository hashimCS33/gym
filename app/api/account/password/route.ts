import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions } from "@/server/auth/cookie";
import { requireUser } from "@/server/auth/session";
import { changeMyPassword } from "@/server/data/users";
import { readJson, route } from "@/server/http";

export const POST = route(async (req) => {
  const user = await requireUser({ allowPendingPasswordChange: true });
  const token = await changeMyPassword(user, await readJson(req));
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE });
  return res;
});
