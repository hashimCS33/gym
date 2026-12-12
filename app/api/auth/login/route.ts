import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  DEVICE_COOKIE,
  deviceCookieOptions,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionCookieOptions,
} from "@/server/auth/cookie";
import { login, logout } from "@/server/auth/service";
import { clientIp, readJson, route } from "@/server/http";

export const POST = route(async (req) => {
  const jar = await cookies();
  const { token, user, deviceToken } = await login(await readJson(req), clientIp(req.headers), {
    deviceToken: jar.get(DEVICE_COOKIE)?.value,
  });

  // A new token is issued on every login; drop any previous session held by this browser.
  await logout(jar.get(SESSION_COOKIE)?.value);

  const res = NextResponse.json({ user });
  res.cookies.set(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE });
  // No device token for a temporary-password session (it proves nothing about this browser yet).
  if (deviceToken) res.cookies.set(DEVICE_COOKIE, deviceToken, deviceCookieOptions);
  return res;
});
