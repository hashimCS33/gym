"use server";

import { cookies, headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import {
  DEVICE_COOKIE,
  deviceCookieOptions,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionCookieOptions,
} from "@/server/auth/cookie";
import { login, logout } from "@/server/auth/service";
import { AppError, safeErrorSummary } from "@/server/errors";
import { clientIp } from "@/server/http";

export type AuthFormState = { status: "idle" | "signed-in" | "signed-out" | "error"; message?: string };

const MESSAGES: Record<number, string> = {
  401: "Invalid email or password.",
  429: "Too many attempts. Try again later.",
};

export async function loginAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  try {
    const jar = await cookies();
    const { token, deviceToken } = await login(
      { email: formData.get("email"), password: formData.get("password") },
      clientIp(await headers()),
      { deviceToken: jar.get(DEVICE_COOKIE)?.value },
    );
    await logout(jar.get(SESSION_COOKIE)?.value);
    jar.set(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE });
    jar.set(DEVICE_COOKIE, deviceToken, deviceCookieOptions);
    return { status: "signed-in", message: "Signed in." };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AppError) return { status: "error", message: MESSAGES[error.status] ?? "Sign-in failed." };
    if (error instanceof ZodError) return { status: "error", message: "Invalid email or password." };
    console.error("loginAction failed", safeErrorSummary(error));
    return { status: "error", message: "Something went wrong." };
  }
}

export async function logoutAction(): Promise<AuthFormState> {
  const jar = await cookies();
  await logout(jar.get(SESSION_COOKIE)?.value);
  jar.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return { status: "signed-out", message: "Signed out." };
}
