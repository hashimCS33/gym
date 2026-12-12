import { dayKey, dayOfMonth, monthShort } from "@/lib/gym-time";

const short = (date: Date) => {
  const key = dayKey(date);
  return `${monthShort(key)} ${dayOfMonth(key)}`;
};

export type PillMembership = { status: "active" | "paused" | "expired" | "cancelled"; endsAt: Date; resumeOn: Date | null } | null;

/** Membership state at a glance: lime active, orange paused, grey otherwise. */
export function StatusPill({ membership, deactivated }: { membership: PillMembership; deactivated: boolean }) {
  const [tone, text] = deactivated
    ? ["bg-off", "Deactivated"]
    : membership?.status === "active"
      ? ["bg-accent", `Active until ${short(membership.endsAt)}`]
      : membership?.status === "paused"
        ? ["bg-warn", membership.resumeOn ? `Paused until ${short(membership.resumeOn)}` : "Paused"]
        : ["bg-off", "No membership"];
  return (
    <span className="inline-flex min-h-7 items-center gap-2 rounded-full border border-line-strong px-2.5 text-xs font-medium whitespace-nowrap text-ink">
      <span aria-hidden="true" className={`size-2 rounded-full ${tone}`} />
      {text}
    </span>
  );
}

export const ROLE_LABEL = { member: "Member", coach: "Coach", staff: "Front desk", admin: "Admin" } as const;
