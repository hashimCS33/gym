"use server";

import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { homePathFor } from "@/lib/home";
import { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions } from "@/server/auth/cookie";
import { logout } from "@/server/auth/service";
import { requireUser } from "@/server/auth/session";
import { changeMyPassword } from "@/server/data/users";
import { AppError, safeErrorSummary } from "@/server/errors";

export type PasswordFormState = { status: "idle" | "error"; code?: string; message?: string };

const MESSAGES: Record<string, string> = {
  unauthenticated: "Your session has ended. Sign in again.",
  invalid_credentials: "That is not your current password.",
  password_reused: "Choose a password different from the temporary one.",
  too_many_attempts: "Too many attempts. Wait 15 minutes and try again.",
  password_changed_sign_in: "Your password was changed, but we couldn't keep you signed in. Sign in with your new password.",
};

/**
 * Changes the signed-in user's password (also completes a staff-issued temporary password), then continues
 * on a fresh session to the user's home. The only action a temporary-password session may run.
 */
export async function changePasswordAction(_prev: PasswordFormState, formData: FormData): Promise<PasswordFormState> {
  let next: string;
  try {
    const user = await requireUser({ allowPendingPasswordChange: true });
    const newPassword = formData.get("newPassword");
    if (newPassword !== formData.get("confirmPassword")) {
      return { status: "error", code: "mismatch", message: "The new passwords don't match." };
    }
    const token = await changeMyPassword(user, { currentPassword: formData.get("currentPassword"), newPassword });
    (await cookies()).set(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE });
    next = homePathFor({ role: user.role });
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AppError) {
      return { status: "error", code: error.code.toUpperCase(), message: MESSAGES[error.code] ?? "Your password wasn't changed." };
    }
    if (error instanceof ZodError) {
      return { status: "error", code: "INVALID_REQUEST", message: "Use at least 12 characters for the new password." };
    }
    console.error("changePasswordAction failed", safeErrorSummary(error));
    return { status: "error", code: "INTERNAL_ERROR", message: "Something went wrong. Try again." };
  }
  redirect(next);
}

/** Ends this browser's session (any session, including a temporary-password one) and goes to /login. */
export async function signOutAction(): Promise<void> {
  const jar = await cookies();
  await logout(jar.get(SESSION_COOKIE)?.value);
  jar.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  redirect("/login");
}
