import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BookButton } from "@/components/booking/book-button";
import { CalendarIcon, ChevronLeftIcon, ClockIcon, CoachIcon, RoomIcon } from "@/components/icons";
import { isMembershipActive } from "@/components/membership";
import { bookStateFor, TYPE_LABEL } from "@/components/schedule/class-row";
import { SeatMeter, seatLabel, seatsLeft } from "@/components/schedule/seat-meter";
import { durationMinutes, longDay, timeOfDay } from "@/lib/gym-time";
import { requirePageUser } from "@/server/auth/page-guard";
import { getClassDetail } from "@/server/data/classes";
import { getMyMembership } from "@/server/data/memberships";
import { AppError } from "@/server/errors";

export const metadata: Metadata = { title: "Class" };

async function loadClass(user: Awaited<ReturnType<typeof requirePageUser>>, id: string) {
  try {
    return await getClassDetail(user, id);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }
}

async function ClassDetail({ params }: { params: PageProps<"/classes/[id]">["params"] }) {
  const user = await requirePageUser();
  const c = await loadClass(user, (await params).id);
  const isMember = user.role === "member";
  const membership = isMember ? await getMyMembership(user) : null;
  const now = new Date();
  const state = bookStateFor(c, { isMember, hasActiveMembership: isMembershipActive(membership, now), now });
  const left = seatsLeft(c.capacity, c.bookedCount);
  const lastSeat = left === 1 && !c.myBookingId;

  const facts = [
    { icon: CalendarIcon, label: "Date", value: longDay(c.startsAt) },
    { icon: ClockIcon, label: "Time", value: `${timeOfDay(c.startsAt)}–${timeOfDay(c.endsAt)}` },
    { icon: CoachIcon, label: "Coach", value: c.coachName },
    { icon: RoomIcon, label: "Room", value: c.room ?? "To be announced" },
  ];

  return (
    <>
      <article
        className={`rounded-[var(--radius-card-lg)] border bg-surface p-6 sm:p-10 ${lastSeat ? "border-warn/60" : "border-line"}`}
      >
        <p className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <span className="font-medium text-ink">{TYPE_LABEL[c.type]}</span>
          <span className="tabular">{durationMinutes(c.startsAt, c.endsAt)} min</span>
          {lastSeat && <span className="rounded-full bg-warn/15 px-2 py-0.5 text-xs font-semibold text-warn">1 spot left</span>}
        </p>
        <h1
          className={`mt-4 font-display text-5xl leading-[0.95] font-bold tracking-tight text-balance sm:text-7xl ${c.cancelledAt ? "text-muted line-through decoration-off" : ""}`}
        >
          {c.title}
        </h1>
        {c.cancelledAt && (
          <p className="mt-6 rounded-xl border border-line-strong bg-surface-2 px-4 py-3 text-sm text-ink">
            Cancelled by the gym{c.cancelReason ? `: ${c.cancelReason}` : "."} Any bookings were released.
          </p>
        )}

        <dl className="mt-10 grid grid-cols-2 gap-x-6 gap-y-6 border-t border-line pt-6 sm:grid-cols-4">
          {facts.map(({ icon: Icon, label, value }) => (
            <div key={label}>
              <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Icon size={14} />
                {label}
              </dt>
              <dd className="mt-1 font-medium text-ink tabular">{value}</dd>
            </div>
          ))}
        </dl>
      </article>

      {!c.cancelledAt && (
        <section aria-labelledby="seats" className="mt-4 rounded-[var(--radius-card-lg)] border border-line bg-surface p-6 sm:p-10">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="seats" className="font-display text-lg font-semibold">
            Seats
          </h2>
          <p className={`text-sm font-medium tabular ${lastSeat ? "text-warn" : "text-muted"}`}>
            {seatLabel(c.capacity, c.bookedCount)}
          </p>
        </div>
        <div className="mt-5">
          <SeatMeter capacity={c.capacity} booked={c.bookedCount} size="lg" />
        </div>
        <p className="mt-4 text-sm text-muted">
          {c.myBookingId ? "One of these seats is yours." : "Counts update after every booking and cancellation."}
        </p>
        </section>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <p className="truncate font-display font-semibold">{c.title}</p>
            <p className="text-sm text-muted tabular">
              {longDay(c.startsAt)}, {timeOfDay(c.startsAt)}
            </p>
          </div>
          {state ? (
            <BookButton key={c.id} classId={c.id} initialState={state} />
          ) : (
            <p className="text-sm text-muted">Members book classes</p>
          )}
        </div>
      </div>
    </>
  );
}

export default function ClassPage({ params }: PageProps<"/classes/[id]">) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-6 pb-32 sm:px-6 lg:pt-10">
      <div className="max-w-4xl">
        <Link
          href="/schedule"
          className="-ml-3 mb-4 inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
        >
          <ChevronLeftIcon />
          Schedule
        </Link>
        <Suspense
          fallback={
            <div aria-hidden="true" className="flex flex-col gap-4">
              <div className="h-80 rounded-[var(--radius-card-lg)] bg-surface" />
              <div className="h-40 rounded-[var(--radius-card-lg)] bg-surface" />
            </div>
          }
        >
          <ClassDetail params={params} />
        </Suspense>
      </div>
    </main>
  );
}
