"use client";

import { useState } from "react";
import {
  cancelMembershipAction,
  deactivateMemberAction,
  pauseMembershipAction,
  reactivateMemberAction,
  reissuePasswordAction,
  renewMembershipAction,
  resumeMembershipAction,
  sellMembershipAction,
} from "@/app/(staff)/staff/actions";
import { useToast } from "@/components/booking/toast";
import { Spinner } from "@/components/icons";
import { longDay, nextDays } from "@/lib/gym-time";
import { money, plural } from "@/lib/ops-messages";
import { OneTimePassword } from "./one-time-password";
import { btnDanger, btnGhost, btnPrimary, btnQuiet, field, label } from "./ui";
import { useOpsAction } from "./use-ops-action";

export type PlanOption = { id: string; code: string; name: string; durationDays: number; priceCents: number; currency: string };

export type MemberActionsProps = {
  member: { id: string; name: string; role: string; deactivated: boolean };
  current: { status: "active" | "paused"; planId: string | null; plan: string; endsAt: Date; started: boolean } | null;
  upcomingBookings: number;
  plans: PlanOption[];
  /** Gym-local `YYYY-MM-DD`, from the server. */
  today: string;
  canDeactivate: boolean;
  /** Resetting a coach or front-desk password needs the admin's own password. */
  needsStepUp: boolean;
};

type Panel = "sell" | "renew" | "pause" | "resume" | "cancel" | "reissue" | "deactivate" | "reactivate";

const TITLES: Record<Panel, string> = {
  sell: "Sell membership",
  renew: "Renew membership",
  pause: "Pause membership",
  resume: "Resume membership",
  cancel: "Cancel membership",
  reissue: "Reset password",
  deactivate: "Deactivate account",
  reactivate: "Reactivate account",
};

/**
 * Front-desk actions for one account. Each opens an inline panel that says what will happen; only the panel's
 * confirm button sends a request, "Keep" closes it without sending anything.
 */
export function MemberActions(props: MemberActionsProps) {
  const { member, current, upcomingBookings, plans, today, canDeactivate, needsStepUp } = props;
  const [panel, setPanel] = useState<Panel | null>(null);
  const { run, key, isPending, error, clearError } = useOpsAction();
  const say = useToast();

  const [planId, setPlanId] = useState<string>(() => plans.find((p) => p.id === current?.planId)?.id ?? plans[0]?.id ?? "");
  const [startsOn, setStartsOn] = useState(today);
  const [resumeOn, setResumeOn] = useState(() => nextDays(today, 8)[7]);
  const [stepUp, setStepUp] = useState("");
  const [issued, setIssued] = useState<string | null>(null);

  const plan = plans.find((p) => p.id === planId);
  const bookings = plural(upcomingBookings, "upcoming booking");
  const released = (n: number) => (n ? ` ${plural(n, "booking")} released.` : "");

  function open(next: Panel) {
    clearError();
    setIssued(null);
    setStepUp("");
    setPanel(next);
  }
  const done = (message: string) => {
    setPanel(null);
    say(message, "success");
  };

  const isMember = member.role === "member";
  const buttons: { panel: Panel; label: string; tone?: "danger" }[] = [];
  if (member.deactivated) {
    if (canDeactivate) buttons.push({ panel: "reactivate", label: "Reactivate" });
  } else {
    if (isMember && !current) buttons.push({ panel: "sell", label: "Sell membership" });
    if (isMember && current) buttons.push({ panel: "renew", label: "Renew" });
    if (isMember && current?.status === "active" && current.started) buttons.push({ panel: "pause", label: "Pause" });
    if (isMember && current?.status === "paused") buttons.push({ panel: "resume", label: "Resume" });
    if (isMember && current) buttons.push({ panel: "cancel", label: "Cancel membership", tone: "danger" });
    buttons.push({ panel: "reissue", label: "Reset password" });
    if (canDeactivate) buttons.push({ panel: "deactivate", label: "Deactivate", tone: "danger" });
  }

  function confirm() {
    switch (panel) {
      case "sell": {
        const payload = { planId, startsOn };
        const idempotencyKey = key(payload);
        return run(() => sellMembershipAction(member.id, { ...payload, idempotencyKey }), () => done(`${plan?.name ?? "Membership"} sold.`));
      }
      case "renew": {
        const payload = { planId };
        const idempotencyKey = key(payload);
        return run(() => renewMembershipAction(member.id, { ...payload, idempotencyKey }), () => done("Membership renewed."));
      }
      case "pause":
        return run(() => pauseMembershipAction(member.id, { resumeOn }), (d) => done(`Membership paused.${released(d.releasedBookings)}`));
      case "resume":
        return run(() => resumeMembershipAction(member.id), () => done("Membership resumed."));
      case "cancel":
        return run(() => cancelMembershipAction(member.id), (d) => done(`Membership cancelled.${released(d.releasedBookings)}`));
      case "reissue":
        return run(
          () => reissuePasswordAction(member.id, needsStepUp ? { currentPassword: stepUp } : {}),
          (d) => {
            setStepUp("");
            setIssued(d.temporaryPassword);
          },
        );
      case "deactivate":
        return run(() => deactivateMemberAction(member.id), (d) => done(`Account deactivated.${released(d.releasedBookings)}`));
      case "reactivate":
        return run(() => reactivateMemberAction(member.id), () => done("Account reactivated."));
    }
  }

  const planPicker = (
    <fieldset className="flex flex-col gap-2">
      <legend className={`${label} mb-2`}>Plan</legend>
      {plans.length === 0 && <p className="text-sm text-muted">No plans are on sale. An admin can add one under Plans.</p>}
      {plans.map((p) => (
        <label
          key={p.id}
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line-strong px-3 text-sm has-checked:border-accent has-checked:bg-accent/5"
        >
          <input type="radio" name={`plan-${member.id}`} value={p.id} checked={planId === p.id} onChange={() => setPlanId(p.id)} className="accent-accent" />
          <span className="flex-1 font-medium text-ink">{p.name}</span>
          <span className="text-muted tabular">
            {plural(p.durationDays, "day")} · {money(p.priceCents, p.currency)}
          </span>
        </label>
      ))}
    </fieldset>
  );

  const body: Record<Panel, React.ReactNode> = {
    sell: (
      <>
        {planPicker}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`starts-${member.id}`} className={label}>
            Starts on
          </label>
          <input
            id={`starts-${member.id}`}
            type="date"
            value={startsOn}
            min={today}
            max={nextDays(today, 31)[30]}
            onChange={(e) => setStartsOn(e.target.value)}
            className={`${field} w-auto`}
          />
        </div>
      </>
    ),
    renew: (
      <>
        {planPicker}
        {current && plan && (
          <p className="text-sm text-muted">
            Adds {plural(plan.durationDays, "day")} after {longDay(current.endsAt)}.
          </p>
        )}
      </>
    ),
    pause: (
      <>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`resume-${member.id}`} className={label}>
            Resume on
          </label>
          <input
            id={`resume-${member.id}`}
            type="date"
            value={resumeOn}
            min={nextDays(today, 2)[1]}
            max={nextDays(today, 91)[90]}
            onChange={(e) => setResumeOn(e.target.value)}
            className={`${field} w-auto`}
          />
        </div>
        <p className="text-sm text-muted">
          {upcomingBookings ? `Releases ${bookings}. ` : ""}Paused days are added to the end of the plan. It resumes automatically.
        </p>
      </>
    ),
    resume: <p className="text-sm text-muted">The end date moves later by the days it was paused. They can book again right away.</p>,
    cancel: (
      <p className="text-sm text-muted">
        Ends the {current?.plan} membership today.{upcomingBookings ? ` Releases ${bookings}.` : ""} This can&apos;t be undone; sell a new
        membership to restart.
      </p>
    ),
    reissue: issued ? (
      <OneTimePassword password={issued} name={member.name} />
    ) : (
      <>
        <p className="text-sm text-muted">
          Signs {member.name} out everywhere. Their current password stops working and they set a new one at next sign-in.
        </p>
        {needsStepUp && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`stepup-${member.id}`} className={label}>
              Your password
            </label>
            <input
              id={`stepup-${member.id}`}
              type="password"
              autoComplete="current-password"
              value={stepUp}
              onChange={(e) => setStepUp(e.target.value)}
              className={`${field} max-w-xs`}
            />
          </div>
        )}
      </>
    ),
    deactivate: (
      <p className="text-sm text-muted">
        {isMember && current ? "Cancels the current membership, " : ""}
        {upcomingBookings ? `releases ${bookings}, ` : ""}signs {member.name} out and blocks sign-in until the account is reactivated.
      </p>
    ),
    reactivate: <p className="text-sm text-muted">{member.name} can sign in again. Memberships stay as they are.</p>,
  };

  const confirmLabel: Record<Panel, string> = {
    sell: `Sell ${plan?.name ?? "membership"}`,
    renew: `Renew with ${plan?.name ?? "plan"}`,
    pause: "Pause membership",
    resume: "Resume now",
    cancel: "Cancel membership now",
    reissue: "Issue temporary password",
    deactivate: "Deactivate account",
    reactivate: "Reactivate account",
  };
  const danger = panel === "cancel" || panel === "deactivate";
  const confirmDisabled = isPending || ((panel === "sell" || panel === "renew") && !plan) || (panel === "reissue" && needsStepUp && !stepUp);

  return (
    <div className="flex flex-col gap-4">
      {buttons.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {buttons.map((b) => (
            <button
              key={b.panel}
              type="button"
              onClick={() => open(b.panel)}
              aria-expanded={panel === b.panel}
              className={panel === b.panel ? `${btnQuiet} border-ink` : b.tone === "danger" ? `${btnGhost} hover:text-warn` : btnQuiet}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}
      {panel && (
        <div role="group" aria-label={TITLES[panel]} className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line-strong bg-surface p-5">
          <h3 className="font-display text-lg font-semibold">{TITLES[panel]}</h3>
          {body[panel]}
          {error && (
            <p role="alert" className="text-sm text-warn">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {panel === "reissue" && issued ? (
              <button type="button" onClick={() => setPanel(null)} className={btnQuiet}>
                Done
              </button>
            ) : (
              <>
                <button type="button" onClick={confirm} disabled={confirmDisabled} aria-busy={isPending} className={danger ? btnDanger : btnPrimary}>
                  {isPending && <Spinner />}
                  {confirmLabel[panel]}
                </button>
                <button type="button" onClick={() => setPanel(null)} disabled={isPending} className={btnGhost}>
                  Keep
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
