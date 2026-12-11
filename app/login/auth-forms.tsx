"use client";

import { useActionState } from "react";
import { loginAction, logoutAction, type AuthFormState } from "./actions";

const initial: AuthFormState = { status: "idle" };

export function AuthForms() {
  const [loginState, login, loggingIn] = useActionState(loginAction, initial);
  const [logoutState, logout, loggingOut] = useActionState(logoutAction, initial);
  const message = (logoutState.status !== "idle" ? logoutState : loginState).message;

  return (
    <div className="flex flex-col gap-6">
      <form action={login} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          Email
          <input name="email" type="email" autoComplete="username" required className="rounded border px-2 py-1" />
        </label>
        <label className="flex flex-col gap-1">
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="rounded border px-2 py-1"
          />
        </label>
        <button type="submit" disabled={loggingIn} className="rounded bg-black px-3 py-2 text-white">
          Sign in
        </button>
      </form>
      <form action={logout}>
        <button type="submit" disabled={loggingOut} className="rounded border px-3 py-2">
          Sign out
        </button>
      </form>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
