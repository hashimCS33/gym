import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { CancelBooking } from "@/components/booking/cancel-booking";
import { CoachIcon, RoomIcon } from "@/components/icons";
import { isMembershipActive, pausedLine, planName } from "@/components/membership";
import type { CancellationSource } from "@/db/schema/enums";
import { dayKey, dayOfMonth, longDay, monthShort, timeOfDay, weekdayShort } from "@/lib/gym-time";
import { requirePageUser } from "@/server/auth/page-guard";
import { listMyBookings } from "@/server/data/bookings";
import { getMyMembership } from "@/server/data/memberships";

export const metadata: Metadata = { title: "My bookings" };

// Not strict: unknown params are ignored, a malformed tab falls back to "upcoming".
const searchSchema = z.object({ tab: z.enum(["upcoming", "past"]).catch("upcoming") });

type Booking = Awaited<ReturnType<typeof listMyBookings>>[number];

const CANCELLED_BY: Record<CancellationSource, string> = {
  member: "Cancelled",
  staff: "Cancelled by the front desk",
  class_cancelled: "Cancelled by the gym",
  membership_paused: "Membership paused",
  membership_ended: "Membership ended",
};

function BookingCard({ b, upcoming }: { b: Booking; upcoming: boolean }) {
  const key = dayKey(b.classStartsAt);
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:flex-nowrap sm:p-5">
      <div className="flex w-16 shrink-0 flex-col items-center rounded-2xl bg-surface-2 py-2 text-center">
        <span className="text-xs font-medium text-muted">{weekdayShort(key)}</span>
        <span className="font-display text-2xl leading-tight font-semibold tabular">{dayOfMonth(key)}</span>
        <span className="text-xs text-muted">{monthShort(key)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="font-display text-lg font-semibold tracking-tight">
          <Link href={`/classes/${b.classId}`} className="hover:underline hover:decoration-accent hover:underline-offset-4">
            {b.classTitle}
          </Link>
        </h3>
        <p className="mt-0.5 text-sm text-ink tabular">
          {timeOfDay(b.classStartsAt)}–{timeOfDay(b.classEndsAt)}
        </p>
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
          {b.room && (
            <span className="inline-flex items-center gap-1.5">
              <RoomIcon />
              {b.room}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <CoachIcon />
            {b.coachName}
          </span>
        </p>
      </div>
      <div className="w-full sm:w-auto">
        {upcoming ? (
          <CancelBooking key={b.id} bookingId={b.id} classTitle={b.classTitle} />
        ) : b.status === "cancelled" ? (
          <span className="text-sm text-off-ink">{CANCELLED_BY[b.cancellationSource ?? "member"]}</span>
        ) : null}
      </div>
    </li>
  );
}

async function Bookings({ searchParams }: { searchParams: PageProps<"/bookings">["searchParams"] }) {
  const user = await requirePageUser();
  if (user.role !== "member") {
    return <p className="mt-8 text-muted">Bookings are for members.</p>;
  }
  const { tab } = searchSchema.parse(await searchParams);
  const [membership, all] = await Promise.all([getMyMembership(user), listMyBookings(user)]);
  const now = new Date();
  const active = isMembershipActive(membership, now);
  const paused = membership?.status === "paused";

  const upcoming = all
    .filter((b) => b.status === "booked" && b.classStartsAt > now)
    .sort((a, b) => a.classStartsAt.getTime() - b.classStartsAt.getTime());
  const past = all
    .filter((b) => !(b.status === "booked" && b.classStartsAt > now))
    .sort((a, b) => b.classStartsAt.getTime() - a.classStartsAt.getTime());
  const shown = tab === "upcoming" ? upcoming : past;

  return (
    <>
      <section
        id="membership"
        aria-labelledby="membership-heading"
        className={`mt-8 scroll-mt-24 rounded-[var(--radius-card-lg)] p-6 sm:flex sm:items-end sm:justify-between sm:p-8 ${
          active ? "bg-accent text-on-accent" : paused ? "border border-line-strong bg-surface" : "border border-warn/40 bg-surface"
        }`}
      >
        <div>
          <p className={`text-sm font-medium ${active ? "" : "text-muted"}`}>Membership</p>
          <h2 id="membership-heading" className="mt-3 font-display text-3xl font-bold tracking-tight">
            {active ? `${planName(membership!.plan)} plan` : paused ? "Membership paused" : "No active membership"}
          </h2>
          <p className={`mt-1 text-sm ${active ? "font-medium" : "text-muted"}`}>
            {active
              ? `Active until ${longDay(membership!.endsAt)}`
              : paused
                ? `${pausedLine(membership)}. Paused days are added to the end of your plan.`
                : membership
                ? `Your ${membership.plan} plan ended on ${longDay(membership.endsAt)}. Ask at the front desk to renew.`
                : "Ask at the front desk to start a membership. You need one to book classes."}
          </p>
        </div>
        {active && (
          <p className="mt-6 font-display text-5xl leading-none font-bold tabular sm:mt-0">
            {upcoming.length}
            <span className="ml-2 align-middle text-sm font-medium">upcoming</span>
          </p>
        )}
      </section>

      <nav aria-label="Bookings" className="mt-8 inline-flex rounded-full border border-line p-1">
        {(["upcoming", "past"] as const).map((t) => (
          <Link
            key={t}
            href={t === "upcoming" ? "/bookings" : "/bookings?tab=past"}
            aria-current={tab === t ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full px-5 text-sm font-medium transition-colors ${
              tab === t ? "bg-ink text-bg" : "text-muted hover:text-ink"
            }`}
          >
            {t === "upcoming" ? `Upcoming (${upcoming.length})` : "Past"}
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <div className="mt-6 rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center">
          <p className="font-display text-lg font-semibold">{tab === "upcoming" ? "No upcoming bookings" : "No past bookings yet"}</p>
          {tab === "upcoming" && (
            <Link
              href="/schedule"
              className="mt-4 inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-on-accent"
            >
              Browse the schedule
            </Link>
          )}
        </div>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {shown.map((b) => (
            <BookingCard key={b.id} b={b} upcoming={tab === "upcoming"} />
          ))}
        </ul>
      )}
    </>
  );
}

export default function BookingsPage({ searchParams }: PageProps<"/bookings">) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-24 sm:px-6 lg:pt-12">
      <div className="max-w-3xl">
        <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">My bookings</h1>
        <Suspense
          fallback={
            <div aria-hidden="true" className="mt-8 flex flex-col gap-3">
              <div className="h-36 rounded-[var(--radius-card-lg)] bg-surface" />
              <div className="h-24 rounded-[var(--radius-card)] bg-surface" />
            </div>
          }
        >
          <Bookings searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
