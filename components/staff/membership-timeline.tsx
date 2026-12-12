import { dayKey, longDay, monthShort } from "@/lib/gym-time";

export type TimelineMembership = {
  id: string;
  plan: string;
  status: "active" | "paused" | "expired" | "cancelled";
  startsAt: Date;
  endsAt: Date;
  pausedAt: Date | null;
  resumeOn: Date | null;
  cancelledAt: Date | null;
};

const DAY = 24 * 60 * 60 * 1000;

/**
 * One bar for a member's last year of memberships: lime while active, orange while paused, grey once over, with
 * a marker for today. A text list next to it carries the same facts for screen readers.
 */
export function MembershipTimeline({ memberships, now }: { memberships: TimelineMembership[]; now: Date }) {
  if (memberships.length === 0) {
    return <p className="rounded-xl border border-dashed border-line-strong p-4 text-sm text-muted">No memberships yet.</p>;
  }
  const floor = now.getTime() - 365 * DAY;
  const start = Math.max(floor, Math.min(...memberships.map((m) => m.startsAt.getTime()), now.getTime() - 30 * DAY));
  const end = Math.max(now.getTime() + 30 * DAY, ...memberships.map((m) => m.endsAt.getTime()));
  const span = end - start;
  const pct = (t: number) => `${(((Math.min(Math.max(t, start), end) - start) / span) * 100).toFixed(3)}%`;
  const width = (a: number, b: number) => `${((Math.max(0, Math.min(b, end) - Math.max(a, start)) / span) * 100).toFixed(3)}%`;

  const visible = memberships.filter((m) => (m.cancelledAt ?? m.endsAt).getTime() > start);

  return (
    <figure className="flex flex-col gap-2">
      <div aria-hidden="true" className="relative h-10 overflow-hidden rounded-xl bg-surface-2">
        {visible.map((m) => {
          const from = m.startsAt.getTime();
          const to = (m.cancelledAt ?? m.endsAt).getTime();
          const over = m.status === "expired" || m.status === "cancelled";
          return (
            <div key={m.id} className={`absolute inset-y-0 ${over ? "bg-off/70" : "bg-accent"}`} style={{ left: pct(from), width: width(from, to) }}>
              {m.status === "paused" && m.pausedAt && (
                <span
                  className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,var(--color-warn)_0_6px,color-mix(in_oklab,var(--color-warn)_70%,black)_6px_12px)]"
                  style={{
                    left: `${(((Math.max(m.pausedAt.getTime(), from) - from) / Math.max(1, to - from)) * 100).toFixed(3)}%`,
                    width: `${(((Math.min((m.resumeOn ?? m.endsAt).getTime(), to) - Math.max(m.pausedAt.getTime(), from)) / Math.max(1, to - from)) * 100).toFixed(3)}%`,
                  }}
                />
              )}
            </div>
          );
        })}
        <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: pct(now.getTime()) }} />
      </div>
      <div aria-hidden="true" className="relative h-4 text-xs text-muted">
        <span className="absolute left-0">{monthShort(dayKey(new Date(start)))}</span>
        <span className="absolute -translate-x-1/2 font-medium text-ink" style={{ left: pct(now.getTime()) }}>
          Today
        </span>
        <span className="absolute right-0">{monthShort(dayKey(new Date(end)))}</span>
      </div>
      <figcaption className="sr-only">
        {visible.map((m) => `${m.plan}, ${m.status}, ${longDay(m.startsAt)} to ${longDay(m.cancelledAt ?? m.endsAt)}`).join(". ")}
      </figcaption>
    </figure>
  );
}
