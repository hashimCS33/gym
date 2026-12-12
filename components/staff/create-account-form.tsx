"use client";

import Link from "next/link";
import { useState } from "react";
import { createAccountAction } from "@/app/(staff)/staff/actions";
import { Spinner } from "@/components/icons";
import { OneTimePassword } from "./one-time-password";
import { btnPrimary, btnQuiet, field, label } from "./ui";
import { useOpsAction } from "./use-ops-action";
import { PERSON_NAME_MAX } from "@/lib/limits";

type Created = {
  account: { id: string; name: string; role: string };
  temporaryPassword: string | null;
  passwordRedacted: boolean;
};

const ROLES = [
  { value: "member", label: "Member" },
  { value: "coach", label: "Coach" },
  { value: "staff", label: "Front desk" },
] as const;

/** New account with a one-time temporary password. Only admins choose a role; the server enforces that too. */
export function CreateAccountForm({ canChooseRole }: { canChooseRole: boolean }) {
  const { run, key, isPending, error } = useOpsAction();
  const [created, setCreated] = useState<Created | null>(null);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const payload: Record<string, string> = { name: text("name"), email: text("email") };
    if (text("phone")) payload.phone = text("phone");
    if (canChooseRole) payload.role = text("role");
    const idempotencyKey = key(payload);
    run(() => createAccountAction({ ...payload, idempotencyKey }), setCreated);
  }

  if (created) {
    const { account } = created;
    return (
      <div className="flex flex-col gap-4">
        <h2 className="font-display text-2xl font-semibold tracking-tight">Account created for {account.name}</h2>
        {created.temporaryPassword ? (
          <OneTimePassword password={created.temporaryPassword} name={account.name} />
        ) : (
          <p className="rounded-[var(--radius-card)] border border-line-strong bg-surface p-5 text-sm text-ink">
            A temporary password was already issued for this account. If it was lost, reset it from their profile.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Link href={`/staff/members/${account.id}`} className={btnPrimary}>
            Open profile
          </Link>
          <button type="button" onClick={() => setCreated(null)} className={btnQuiet}>
            Create another account
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex max-w-lg flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="account-name" className={label}>
          Full name
        </label>
        <input id="account-name" name="name" required maxLength={PERSON_NAME_MAX} autoComplete="off" className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="account-email" className={label}>
          Email
        </label>
        <input id="account-email" name="email" type="email" required maxLength={254} autoComplete="off" className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="account-phone" className={label}>
          Phone <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id="account-phone"
          name="phone"
          type="tel"
          placeholder="+15551234567"
          pattern="\+[1-9][0-9]{6,14}"
          aria-describedby="account-phone-hint"
          className={field}
        />
        <p id="account-phone-hint" className="text-xs text-muted">
          International format, starting with +.
        </p>
      </div>
      {canChooseRole && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="account-role" className={label}>
            Role
          </label>
          <select id="account-role" name="role" defaultValue="member" className={field}>
            {ROLES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-warn">
          {error}
        </p>
      )}
      <div>
        <button type="submit" disabled={isPending} aria-busy={isPending} className={btnPrimary}>
          {isPending && <Spinner />}
          Create account
        </button>
      </div>
    </form>
  );
}
