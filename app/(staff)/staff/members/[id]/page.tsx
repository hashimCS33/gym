import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeftIcon } from "@/components/icons";
import { MemberActions } from "@/components/staff/member-actions";
import { MemberDetailsForm } from "@/components/staff/member-details-form";
import { MembershipTimeline } from "@/components/staff/membership-timeline";
import { ROLE_LABEL, StatusPill } from "@/components/staff/status-pill";
import type { CancellationSource } from "@/db/schema/enums";
import { describeAuditEvent } from "@/lib/audit-labels";
import { dayKey, longDay, timeOfDay } from "@/lib/gym-time";
import { money } from "@/lib/ops-messages";
import { requirePageRole } from "@/server/auth/page-guard";
import { listMemberHistory } from "@/server/data/audit";
import { getMemberDetail } from "@/server/data/members";
import { listPlans } from "@/server/data/plans";
import { orNotFound } from "@/server/page-data";

export const metadata: Metadata = { title: "Member" };

const BOOKING_STATE: Record<CancellationSource, string> = {
  member: "Cancelled by member",
  staff: "Cancelled by the front desk",
  class_cancelled: "Class cancelled",
  membership_paused: "Released by pause",
  membership_ended: "Released by cancellation",
};

const STATUS_LABEL = { active: "Active", paused: "Paused", expired: "Expired", cancelled: "Cancelled" } as const;

async function Member({ params }: { params: PageProps<"/staff/members/[id]">["params"] }) {
  const user = await requirePageRole("staff", "admin");
  const { id } = await params;
  const [detail, history, plans] = await Promise.all([
    orNotFound(getMemberDetail(user, id)),
    orNotFound(listMemberHistory(user, id)),
    listPlans(user, {}),
  ]);
  const { member, current, memberships, bookings, upcomingBookings } = detail;
  const now = new Date();
  const isMember = member.role === "member";

  return (
    <>
      <section aria-labelledby="member-name" className="mt-2 rounded-[var(--radius-card-lg)] border border-line bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 id="member-name" className="font-display text-4xl leading-[1.05] font-bold tracking-tight break-words sm:text-5xl">
              {member.name}
            </h1>
            <p className="mt-2 text-sm break-all text-muted">
              {member.email}
              {member.phone && <span className="ml-3 tabular">{member.phone}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isMember && <span className="rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-ink">{ROLE_LABEL[member.role]}</span>}
            {isMember || member.deactivatedAt ? <StatusPill membership={current} deactivated={!!member.deactivatedAt} /> : null}
          </div>
        </div>

        {member.temporaryPassword !== "none" && (
          <p className={`mt-4 rounded-xl px-3 py-2 text-sm ${member.temporaryPassword === "expired" ? "bg-warn/10 text-warn" : "bg-surface-2 text-ink"}`}>
            {member.temporaryPassword === "expired"
              ? "Their temporary password expired before they used it. Reset the password to issue a new one."
              : `Hasn't set a password yet. The temporary one works until ${longDay(member.passwordExpiresAt!)}, ${timeOfDay(member.passwordExpiresAt!)}.`}
          </p>
        )}

        {isMember && (
          <div className="mt-6">
            <MembershipTimeline memberships={memberships} now={now} />
          </div>
        )}

        <div className="mt-6">
          <MemberActions
            member={{ id: member.id, name: member.name, role: member.role, deactivated: !!member.deactivatedAt }}
            current={current && { status: current.status as "active" | "paused", planId: current.planId, plan: current.plan, endsAt: current.endsAt, started: current.startsAt <= now }}
            upcomingBookings={upcomingBookings}
            plans={plans}
            today={dayKey(now)}
            canDeactivate={user.role === "admin"}
            needsStepUp={!isMember}
          />
        </div>
      </section>

      <div className="mt-6">
        <MemberDetailsForm member={{ id: member.id, name: member.name, email: member.email, phone: member.phone }} />
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-2">
        {isMember && (
          <section aria-labelledby="memberships-heading">
            <h2 id="memberships-heading" className="font-display text-xl font-semibold tracking-tight">
              Memberships
            </h2>
            {memberships.length === 0 ? (
              <p className="mt-3 text-sm text-muted">None yet. Sell one above.</p>
            ) : (
              <ul className="mt-3 flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
                {memberships.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                    <span className="font-medium text-ink">{m.plan}</span>
                    <span className="text-muted tabular">
                      {longDay(m.startsAt)} – {longDay(m.cancelledAt ?? m.endsAt)}
                    </span>
                    <span className="w-full text-xs text-muted">
                      {STATUS_LABEL[m.status]}
                      {m.priceCents !== null ? `, ${money(m.priceCents, "USD")}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-labelledby="history-heading">
          <h2 id="history-heading" className="font-display text-xl font-semibold tracking-tight">
            History
          </h2>
          {history.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No membership changes recorded yet.</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-3 border-l border-line-strong pl-4">
              {history.map((e) => (
                <li key={e.id} className="text-sm">
                  <p className="text-ink">{describeAuditEvent(e.action, e.metadata)}</p>
                  <p className="text-xs text-muted">
                    {longDay(e.createdAt)}, {timeOfDay(e.createdAt)} by {e.actorName ?? "the system"}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>

        {isMember && (
          <section aria-labelledby="bookings-heading">
            <h2 id="bookings-heading" className="font-display text-xl font-semibold tracking-tight">
              Recent bookings
            </h2>
            {bookings.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No bookings yet.</p>
            ) : (
              <ul className="mt-3 flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
                {bookings.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                    <span className="text-ink">{b.classTitle}</span>
                    <span className="text-muted tabular">
                      {longDay(b.classStartsAt)}, {timeOfDay(b.classStartsAt)}
                    </span>
                    <span className="w-full text-xs text-muted">
                      {b.status === "booked" ? (b.classStartsAt > now ? "Booked" : "Past class") : BOOKING_STATE[b.cancellationSource ?? "member"]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  );
}

export default function MemberPage({ params }: PageProps<"/staff/members/[id]">) {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <Link href="/staff/members" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
        <ChevronLeftIcon />
        Members
      </Link>
      <Suspense fallback={<div aria-hidden="true" className="mt-2 h-80 rounded-[var(--radius-card-lg)] bg-surface" />}>
        <Member params={params} />
      </Suspense>
    </main>
  );
}
