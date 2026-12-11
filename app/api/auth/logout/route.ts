import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/cookie";
import { logout } from "@/server/auth/service";
import { route } from "@/server/http";

export const POST = route(async () => {
  await logout((await cookies()).get(SESSION_COOKIE)?.value);
  const res = NextResponse.json({ ok: true });
  // Same attributes as when set, otherwise browsers ignore the deletion of a __Host- cookie.
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return res;
});
