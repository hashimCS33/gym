import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions } from "@/server/auth/cookie";
import { login, logout } from "@/server/auth/service";
import { clientIp, readJson, route } from "@/server/http";

export const POST = route(async (req) => {
  const { token, user } = await login(await readJson(req), clientIp(req.headers));

  // A new token is issued on every login; drop any previous session held by this browser.
  await logout((await cookies()).get(SESSION_COOKIE)?.value);

  const res = NextResponse.json({ user });
  res.cookies.set(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE });
  return res;
});
