import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { isMembershipActive, MembershipCard } from "@/components/membership";
import { bookStateFor, ClassRow, TYPE_LABEL } from "@/components/schedule/class-row";
import { classType, type ClassType } from "@/db/schema/enums";
import { dayKey, dayOfMonth, dayRange, longDay, nextDays, timeOfDay, weekdayShort, weekLabel } from "@/lib/gym-time";
import { requirePageUser } from "@/server/auth/page-guard";
import { listMyBookings } from "@/server/data/bookings";
import { listSchedule } from "@/server/data/classes";
import { getMyMembership } from "@/server/data/memberships";
import { scheduleSearchSchema } from "@/server/validation";

export const metadata: Metadata = { title: "Schedule" };

type Search = PageProps<"/schedule">["searchParams"];

function href(day: string | undefined, type: ClassType | undefined) {
  const q = new URLSearchParams();
  if (day) q.set("day", day);
  if (type) q.set("type", type);
  const s = q.toString();
  return s ? `/schedule?${s}` : "/schedule";
}

async function WeekEyebrow() {
  await connection(); // "today" is request-time data
  return (
    <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">{weekLabel(nextDays(dayKey(new Date()), 7))}</p>
  );
}

async function Schedule({ searchParams }: { searchParams: Search }) {
  const user = await requirePageUser();
  const search = scheduleSearchSchema.parse(await searchParams);
  const now = new Date();
  const days = nextDays(dayKey(now), 7);
  const day = search.day && days.includes(search.day) ? search.day : days[0];
  const type = search.type;
  const isMember = user.role === "member";

  const [classes, membership, mine] = await Promise.all([
    listSchedule(user, { ...dayRange(day), type }),
    isMember ? getMyMembership(user) : Promise.resolve(null),
    isMember ? listMyBookings(user) : Promise.resolve([]),
  ]);
  const hasActiveMembership = isMembershipActive(membership, now);
  const weekEnd = dayRange(days[6]).to;
  const thisWeek = mine
    .filter((b) => b.status === "booked" && b.classStartsAt > now && b.classStartsAt < weekEnd)
    .sort((a, b) => a.classStartsAt.getTime() - b.classStartsAt.getTime());

  return (
    <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10">
      <section aria-label="Classes">
        <nav aria-label="Day" className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {days.map((d) => {
            const selected = d === day;
            return (
              <Link
                key={d}
                href={href(d === days[0] ? undefined : d, type)}
                aria-current={selected ? "date" : undefined}
                aria-label={longDay(dayRange(d).from)}
                className={`flex min-h-16 flex-col items-center justify-center rounded-2xl border text-center transition-colors ${
                  selected ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink hover:border-line-strong"
                }`}
              >
                <span className={`text-xs font-medium ${selected ? "text-bg/70" : "text-muted"}`}>{weekdayShort(d)}</span>
                <span className="font-display text-lg font-semibold tabular">{dayOfMonth(d)}</span>
              </Link>
            );
          })}
        </nav>

        <nav aria-label="Class type" className="mt-4 flex gap-2 overflow-x-auto pb-1">
          {[undefined, ...classType.enumValues].map((t) => {
            const selected = t === type;
            return (
              <Link
                key={t ?? "all"}
                href={href(day === days[0] ? undefined : day, t)}
                aria-current={selected ? "true" : undefined}
                className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors ${
                  selected ? "border-accent text-ink" : "border-line text-muted hover:border-line-strong hover:text-ink"
                }`}
              >
                {t ? TYPE_LABEL[t] : "All"}
              </Link>
            );
          })}
        </nav>

        {classes.length === 0 ? (
          <div className="mt-6 rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center">
            <p className="font-display text-lg font-semibold">
              No {type ? `${TYPE_LABEL[type]} ` : ""}classes on {longDay(dayRange(day).from)}
            </p>
            <p className="mt-1 text-sm text-muted">
              {type ? (
                <Link href={href(day === days[0] ? undefined : day, undefined)} className="text-accent underline-offset-4 hover:underline">
                  Show all class types
                </Link>
              ) : (
                "Pick another day above."
              )}
            </p>
          </div>
        ) : (
          <ul className="mt-6 flex flex-col gap-3">
            {classes.map((c) => (
              <ClassRow key={c.id} c={c} state={bookStateFor(c, { isMember, hasActiveMembership, now })} />
            ))}
          </ul>
        )}
      </section>

      <aside className="flex flex-col gap-4" aria-label="Your membership and week">
        {isMember && <MembershipCard membership={membership} now={now} />}

        {isMember && (
          <section aria-labelledby="your-week" className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
            <h2 id="your-week" className="font-display text-lg font-semibold">
              Your week
            </h2>
            {thisWeek.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Nothing booked in the next 7 days.</p>
            ) : (
              <ul className="mt-3 flex flex-col divide-y divide-line">
                {thisWeek.map((b) => (
                  <li key={b.id}>
                    <Link href={`/classes/${b.classId}`} className="flex min-h-11 items-center gap-3 py-2 text-sm">
                      <span className="w-20 shrink-0 text-muted tabular">
                        {weekdayShort(dayKey(b.classStartsAt))} {timeOfDay(b.classStartsAt)}
                      </span>
                      <span className="truncate font-medium">{b.classTitle}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-labelledby="fair-booking" className="rounded-[var(--radius-card)] border border-line p-5">
          <h2 id="fair-booking" className="font-display text-base font-semibold">
            Fair booking
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            One seat per member per class. Seats go in the order requests arrive, so two people can never get the
            same last seat. Cancel and your seat is free for the next person straight away.
          </p>
        </section>
      </aside>
    </div>
  );
}

function ScheduleSkeleton() {
  return (
    <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]" aria-hidden="true">
      <div>
        <div className="grid grid-cols-7 gap-2">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="h-16 rounded-2xl bg-surface" />
          ))}
        </div>
        <div className="mt-6 flex flex-col gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-32 rounded-[var(--radius-card)] bg-surface" />
          ))}
        </div>
      </div>
      <div className="h-40 rounded-[var(--radius-card)] bg-surface" />
    </div>
  );
}

export default function SchedulePage({ searchParams }: PageProps<"/schedule">) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-24 sm:px-6 lg:pt-12">
      <header>
        <Suspense fallback={<span className="block h-4 w-44 rounded bg-surface-2" />}>
          <WeekEyebrow />
        </Suspense>
        <h1 className="mt-3 font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">
          Book your next session
        </h1>
      </header>
      <Suspense fallback={<ScheduleSkeleton />}>
        <Schedule searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
