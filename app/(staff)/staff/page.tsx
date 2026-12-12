import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SeatMeter, seatLabel } from "@/components/schedule/seat-meter";
import { MemberSearch } from "@/components/staff/member-search";
import { StatTile } from "@/components/staff/stat-tile";
import { btnPrimary, btnQuiet } from "@/components/staff/ui";
import { longDay, timeOfDay } from "@/lib/gym-time";
import { plural } from "@/lib/ops-messages";
import { requirePageRole } from "@/server/auth/page-guard";
import { getOpsSummary } from "@/server/data/ops";
import { getMyProfile } from "@/server/data/users";

export const metadata: Metadata = { title: "Front desk" };

const number = new Intl.NumberFormat("en-US");

async function Overview() {
  const user = await requirePageRole("staff", "admin");
  const [me, s] = await Promise.all([getMyProfile(user), getOpsSummary(user)]);
  const live = s.todaysClasses.filter((c) => !c.cancelled);
  const seats = live.reduce((n, c) => n + c.capacity, 0);
  const booked = live.reduce((n, c) => n + c.booked, 0);
  const fill = seats ? Math.round((booked / seats) * 100) : null;

  return (
    <>
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Hi, {me.name.split(" ")[0]}</h1>
      <div className="mt-6 max-w-2xl">
        <MemberSearch q="" status="all" />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/staff/check-in" className={btnPrimary}>
          Check in a member
        </Link>
        <Link href="/staff/members/new" className={btnQuiet}>
          New account
        </Link>
      </div>

      <dl className="mt-10 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Active members" value={number.format(s.activeMembers)} />
        <StatTile label="Check-ins today" value={number.format(s.checkInsToday)} />
        <StatTile
          label="Seats booked today"
          value={fill === null ? "–" : `${fill}%`}
          note={fill === null ? "No classes today" : `${booked} of ${seats} across ${plural(live.length, "class", "classes")}`}
        />
        <StatTile label="Ending in 7 days" value={number.format(s.expiringSoon.length)} note={s.expiringSoon.length >= 10 ? "Showing the first 10" : undefined} />
      </dl>
      {s.pendingTemporaryPasswords > 0 && (
        <p className="mt-3 text-sm text-muted">
          {plural(s.pendingTemporaryPasswords, "new account hasn't", "new accounts haven't")} set a password yet.
        </p>
      )}

      <div className="mt-10 flex flex-col gap-10">
        <section aria-labelledby="today-heading">
          <h2 id="today-heading" className="font-display text-xl font-semibold tracking-tight">
            Today&apos;s classes
          </h2>
          {s.todaysClasses.length === 0 ? (
            <p className="mt-3 rounded-[var(--radius-card)] border border-dashed border-line-strong p-6 text-sm text-muted">No classes today.</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
              {s.todaysClasses.map((c) => (
                <li key={c.id} className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[3.5rem_minmax(0,1fr)_12rem_6.5rem]">
                  <span className="text-sm font-medium text-ink tabular">{timeOfDay(c.startsAt)}</span>
                  <span className="min-w-0">
                    <span className={`block truncate text-sm font-medium ${c.cancelled ? "text-muted line-through" : "text-ink"}`}>{c.title}</span>
                    <span className="block text-xs text-muted">{c.coachName}</span>
                  </span>
                  {c.cancelled ? (
                    <span className="col-span-2 text-xs text-muted sm:col-span-2">Cancelled</span>
                  ) : (
                    <>
                      <span className="col-start-2 sm:col-start-auto">
                        <SeatMeter capacity={c.capacity} booked={c.booked} />
                      </span>
                      <span className="col-start-2 text-xs text-muted tabular sm:col-start-auto sm:text-right">
                        {seatLabel(c.capacity, c.booked)}
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="expiring-heading">
          <h2 id="expiring-heading" className="font-display text-xl font-semibold tracking-tight">
            Ending soon
          </h2>
          {s.expiringSoon.length === 0 ? (
            <p className="mt-3 rounded-[var(--radius-card)] border border-dashed border-line-strong p-6 text-sm text-muted">No memberships end in the next 7 days.</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
              {s.expiringSoon.map((e) => (
                <li key={e.memberId}>
                  <Link href={`/staff/members/${e.memberId}`} className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 px-4 py-2 hover:bg-surface/60">
                    <span className="text-sm font-medium text-ink">{e.name}</span>
                    <span className="text-xs text-muted">
                      {e.plan}, ends {longDay(e.endsAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export default function StaffHome() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <Suspense
        fallback={
          <div aria-hidden="true" className="flex flex-col gap-4">
            <div className="h-12 w-64 rounded-xl bg-surface" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-28 rounded-[var(--radius-card)] bg-surface" />
              ))}
            </div>
          </div>
        }
      >
        <Overview />
      </Suspense>
    </main>
  );
}
