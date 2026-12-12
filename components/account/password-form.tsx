"use client";

import { useActionState } from "react";
import { changePasswordAction, type PasswordFormState } from "@/app/account/actions";
import { Spinner } from "@/components/icons";
import { btnPrimary, field, label } from "@/components/staff/ui";

const initial: PasswordFormState = { status: "idle" };

/** On success the action redirects to the account's home on a fresh session; errors stay on the form. */
export function PasswordForm({ temporary }: { temporary: boolean }) {
  const [state, submit, pending] = useActionState(changePasswordAction, initial);
  return (
    <form action={submit} className="flex max-w-sm flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="current-password" className={label}>
          {temporary ? "Temporary password" : "Current password"}
        </label>
        <input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-password" className={label}>
          New password
        </label>
        <input
          id="new-password"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          aria-describedby="new-password-hint"
          className={field}
        />
        <p id="new-password-hint" className="text-xs text-muted">
          At least 12 characters. A short sentence works well.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="confirm-password" className={label}>
          Repeat new password
        </label>
        <input id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password" required className={field} />
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-warn">
          {state.message}
        </p>
      )}
      <div>
        <button type="submit" disabled={pending} aria-busy={pending} className={btnPrimary}>
          {pending && <Spinner />}
          {temporary ? "Set my password" : "Change password"}
        </button>
      </div>
      <p className="text-sm text-muted">Changing your password signs you out on every other device.</p>
    </form>
  );
}
