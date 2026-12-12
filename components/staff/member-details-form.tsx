"use client";

import { useState } from "react";
import { updateMemberAction } from "@/app/(staff)/staff/actions";
import { useToast } from "@/components/booking/toast";
import { Spinner } from "@/components/icons";
import { btnGhost, btnPrimary, btnQuiet, field, label } from "./ui";
import { useOpsAction } from "./use-ops-action";
import { PERSON_NAME_MAX } from "@/lib/limits";

type Details = { id: string; name: string; email: string; phone: string | null };

/** Edit name, email and phone. Changing the email signs the account out everywhere (said before saving). */
export function MemberDetailsForm({ member }: { member: Details }) {
  const [editing, setEditing] = useState(false);
  const { run, isPending, error, clearError } = useOpsAction();
  const say = useToast();

  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className={btnQuiet}>
        Edit details
      </button>
    );
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const input = { name: text("name"), email: text("email"), phone: text("phone") || null };
    run(
      () => updateMemberAction(member.id, input),
      () => {
        setEditing(false);
        say(input.email.toLowerCase() !== member.email.toLowerCase() ? "Details saved. They were signed out everywhere." : "Details saved.", "success");
      },
    );
  }

  return (
    <form onSubmit={submit} aria-label="Edit details" className="flex max-w-lg flex-col gap-4 rounded-[var(--radius-card)] border border-line-strong bg-surface p-5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="edit-name" className={label}>
          Full name
        </label>
        <input id="edit-name" name="name" defaultValue={member.name} required maxLength={PERSON_NAME_MAX} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="edit-email" className={label}>
          Email
        </label>
        <input id="edit-email" name="email" type="email" defaultValue={member.email} required maxLength={254} className={field} />
        <p className="text-xs text-muted">Changing the email signs them out on every device.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="edit-phone" className={label}>
          Phone <span className="font-normal text-muted">(optional)</span>
        </label>
        <input id="edit-phone" name="phone" type="tel" defaultValue={member.phone ?? ""} pattern="\+[1-9][0-9]{6,14}" placeholder="+15551234567" className={field} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-warn">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={isPending} aria-busy={isPending} className={btnPrimary}>
          {isPending && <Spinner />}
          Save details
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => {
            clearError();
            setEditing(false);
          }}
          className={btnGhost}
        >
          Keep as is
        </button>
      </div>
    </form>
  );
}
