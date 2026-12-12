import { dayKey, dayOfMonth, longDay, monthShort } from "@/lib/gym-time";

export type MembershipSummary = {
  plan: string;
  status: "active" | "paused" | "expired" | "cancelled";
  startsAt: Date;
  endsAt: Date;
  resumeOn?: Date | null;
} | null;

/** Same rule as booking: status active and inside its date window. */
export function isMembershipActive(m: MembershipSummary, now: Date): boolean {
  return !!m && m.status === "active" && m.startsAt <= now && m.endsAt > now;
}

export const planName = (plan: string) => plan.charAt(0).toUpperCase() + plan.slice(1);

const shortDay = (date: Date) => {
  const key = dayKey(date);
  return `${monthShort(key)} ${dayOfMonth(key)}`;
};

/** "Paused until Sun, Jan 20" — what a member sees instead of "no active membership" while paused. */
export function pausedLine(m: NonNullable<MembershipSummary>): string {
  return m.resumeOn ? `Paused until ${longDay(m.resumeOn)}` : "Paused";
}

/** Lime card for the schedule sidebar. */
export function MembershipCard({ membership, now }: { membership: MembershipSummary; now: Date }) {
  const active = isMembershipActive(membership, now);
  if (membership?.status === "paused") {
    return (
      <section aria-labelledby="membership-card" className="rounded-[var(--radius-card)] border border-line-strong bg-surface p-5">
        <h2 id="membership-card" className="font-display text-lg font-semibold">
          Membership paused
        </h2>
        <p className="mt-2 text-sm text-ink">{pausedLine(membership)}.</p>
        <p className="mt-1 text-sm text-muted">
          You can book again once it resumes. Paused days are added to the end of your {membership.plan} plan.
        </p>
      </section>
    );
  }
  if (!membership || !active) {
    return (
      <section aria-labelledby="membership-card" className="rounded-[var(--radius-card)] border border-warn/40 bg-surface p-5">
        <h2 id="membership-card" className="font-display text-lg font-semibold">
          No active membership
        </h2>
        <p className="mt-2 text-sm text-muted">
          {membership ? `Your ${membership.plan} plan ended on ${longDay(membership.endsAt)}.` : "You need a membership to book classes."}{" "}
          Ask at the front desk to start one.
        </p>
      </section>
    );
  }
  return (
    <section aria-labelledby="membership-card" className="rounded-[var(--radius-card)] bg-accent p-5 text-on-accent">
      <p className="text-sm font-medium">Membership</p>
      <h2 id="membership-card" className="mt-6 font-display text-3xl font-bold tracking-tight">
        {planName(membership.plan)}
      </h2>
      <p className="mt-1 text-sm font-medium">Active until {longDay(membership.endsAt)}</p>
    </section>
  );
}

/** Compact status for the header. */
export function MembershipPill({ membership, now }: { membership: MembershipSummary; now: Date }) {
  const active = isMembershipActive(membership, now);
  const paused = membership?.status === "paused";
  const text = active
    ? "Membership active"
    : paused
      ? membership.resumeOn
        ? `Paused until ${shortDay(membership.resumeOn)}`
        : "Membership paused"
      : "No active membership";
  return (
    <span className="inline-flex min-h-8 items-center gap-2 rounded-full border border-line-strong px-3 text-xs font-medium text-ink">
      <span aria-hidden="true" className={`size-2 rounded-full ${active ? "bg-accent" : paused ? "bg-off" : "bg-warn"}`} />
      {text}
    </span>
  );
}
