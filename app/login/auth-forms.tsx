"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { Spinner } from "@/components/icons";
import { loginAction, type AuthFormState } from "./actions";

const initial: AuthFormState = { status: "idle" };
const field =
  "min-h-12 w-full rounded-xl border border-line-strong bg-surface-2 px-3 text-base text-ink focus:border-accent focus:outline-none";

export function AuthForms() {
  const router = useRouter();
  const [state, login, pending] = useActionState(loginAction, initial);
  const next = state.status === "signed-in" ? state.next : undefined;

  // `next` comes from the server (role home or the forced password change), never from the URL.
  useEffect(() => {
    if (next) router.replace(next);
  }, [next, router]);

  return (
    <form action={login} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="login-email" className="text-sm font-medium">
          Email
        </label>
        <input id="login-email" name="email" type="email" autoComplete="username" required className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="login-password" className="text-sm font-medium">
          Password
        </label>
        <input id="login-password" name="password" type="password" autoComplete="current-password" required className={field} />
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-warn">
          {state.message}
        </p>
      )}
      <button
        type="submit"
        disabled={pending || !!next}
        aria-busy={pending || !!next}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-on-accent disabled:cursor-progress disabled:opacity-80"
      >
        {(pending || next) && <Spinner />}
        Sign in
      </button>
      <p className="text-sm text-muted">
        New here or locked out? The front desk sets up accounts and issues temporary passwords.
      </p>
    </form>
  );
}
