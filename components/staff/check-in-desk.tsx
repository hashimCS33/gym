"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { checkInAction, checkInByQueryAction } from "@/app/(staff)/staff/actions";
import { CheckIcon, Spinner } from "@/components/icons";
import { longDay } from "@/lib/gym-time";
import type { CheckInDenial, CheckInLookup, CheckInOutcome } from "@/server/data/check-ins";
import { field } from "./ui";
import { useOpsAction } from "./use-ops-action";

type Shown = { kind: "outcome"; outcome: CheckInOutcome; seq: number } | { kind: "choose"; candidates: { id: string; name: string; email: string }[] } | { kind: "no_match"; query: string };

function denialLine(reason: CheckInDenial, m: Extract<CheckInOutcome, { status: "denied" }>["membership"]): string {
  switch (reason) {
    case "paused":
      return m?.resumeOn ? `Membership paused until ${longDay(m.resumeOn)}` : "Membership paused";
    case "expired":
      return m ? `Membership ended ${longDay(m.endsAt)}` : "Membership ended";
    case "cancelled":
      return "Membership cancelled";
    case "not_started":
      return "Membership hasn't started yet";
    case "deactivated":
      return "Account deactivated";
    case "no_membership":
      return "No membership";
  }
}

function ResultCard({ outcome }: { outcome: CheckInOutcome }) {
  const { member } = outcome;
  if (outcome.status === "checked_in") {
    return (
      <div className="rounded-[var(--radius-card-lg)] bg-accent p-6 text-on-accent sm:p-8">
        <p className="flex items-center gap-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          <CheckIcon size={28} />
          Checked in
        </p>
        <p className="mt-3 text-xl font-semibold">{member.name}</p>
        <p className="mt-1 text-sm font-medium">
          {outcome.membership.plan} until {longDay(outcome.membership.endsAt)}
          {outcome.repeated ? ". Already checked in within the last 2 hours." : ""}
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-[var(--radius-card-lg)] border-2 border-warn bg-warn/10 p-6 sm:p-8">
      <p className="font-display text-3xl font-bold tracking-tight text-warn sm:text-4xl">Not checked in</p>
      <p className="mt-3 text-xl font-semibold text-ink">{member.name}</p>
      <p className="mt-1 text-sm font-medium text-ink">{denialLine(outcome.reason, outcome.membership)}</p>
      <Link
        href={`/staff/members/${member.id}`}
        aria-label={`Open ${member.name}'s profile`}
        className="mt-4 inline-flex min-h-11 items-center rounded-full border border-line-strong bg-surface px-4 text-sm font-semibold text-ink"
      >
        Open profile
      </Link>
    </div>
  );
}

/** One field: type a name, email or phone (or scan it) and press Enter. The result is announced assertively. */
export function CheckInDesk() {
  const input = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const seq = useRef(0);
  const { run, isPending, error } = useOpsAction();

  function ready() {
    if (input.current) input.current.value = "";
    input.current?.focus();
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = input.current?.value.trim() ?? "";
    if (!query) return;
    setShown(null);
    run(
      () => checkInByQueryAction({ query }),
      (lookup: CheckInLookup) => {
        setShown(lookup.kind === "result" ? { kind: "outcome", outcome: lookup.outcome, seq: ++seq.current } : lookup.kind === "no_match" ? { kind: "no_match", query } : lookup);
        if (lookup.kind !== "choose") ready();
      },
    );
  }

  function choose(memberId: string) {
    run(
      () => checkInAction(memberId),
      (outcome: CheckInOutcome) => {
        setShown({ kind: "outcome", outcome, seq: ++seq.current });
        ready();
      },
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} role="search" className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="checkin-q" className="sr-only">
          Member name, email or phone
        </label>
        <input
          ref={input}
          id="checkin-q"
          name="q"
          type="search"
          autoComplete="off"
          maxLength={100}
          placeholder="Name, email or phone, then Enter"
          className={`${field} min-h-14 flex-1 text-lg`}
        />
        <button type="submit" disabled={isPending} aria-busy={isPending} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-full bg-ink px-6 text-base font-semibold text-bg disabled:opacity-70">
          {isPending && <Spinner />}
          Check in
        </button>
      </form>

      <div aria-live="assertive" aria-atomic="true">
        {error && <p className="rounded-xl border border-warn/50 bg-warn/10 px-4 py-3 text-sm text-warn">{error}</p>}
        {shown?.kind === "outcome" && <ResultCard key={shown.seq} outcome={shown.outcome} />}
        {shown?.kind === "no_match" && (
          <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-ink">
            No member matches “{shown.query}”. Try the start of their name, email or phone.
          </p>
        )}
        {shown?.kind === "choose" && <p className="text-sm text-ink">Several members match. Pick one to check in.</p>}
      </div>

      {shown?.kind === "choose" && (
        <ul className="flex flex-col gap-2">
          {shown.candidates.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={isPending}
                onClick={() => choose(c.id)}
                className="flex min-h-14 w-full flex-col items-start justify-center rounded-[var(--radius-card)] border border-line bg-surface px-4 py-2 text-left hover:border-accent"
              >
                <span className="font-medium text-ink">{c.name}</span>
                <span className="text-sm text-muted">{c.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
