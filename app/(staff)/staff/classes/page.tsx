import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { TYPE_LABEL } from "@/components/schedule/class-row";
import { SeatMeter } from "@/components/schedule/seat-meter";
import { ClassActions, NewClassForm } from "@/components/staff/class-editor";
import { btnQuiet } from "@/components/staff/ui";
import { dayKey, dayRange, longDay, nextDays, timeOfDay, weekLabel } from "@/lib/gym-time";
import { requirePageRole } from "@/server/auth/page-guard";
import { listCoaches } from "@/server/data/class-ops";
import { listSchedule } from "@/server/data/classes";
import { dayKeySchema } from "@/server/validation";

export const metadata: Metadata = { title: "Classes" };

// `from` is the first day shown; anything malformed falls back to today.
const searchSchema = z.object({ from: dayKeySchema.optional().catch(undefined) });

async function Week({ searchParams }: { searchParams: PageProps<"/staff/classes">["searchParams"] }) {
  const user = await requirePageRole("admin");
  const today = dayKey(new Date());
  const { from = today } = searchSchema.parse(await searchParams);
  const days = nextDays(from, 7);
  const [classes, coaches] = await Promise.all([
    listSchedule(user, { from: dayRange(days[0]).from, to: dayRange(days[6]).to }),
    listCoaches(user),
  ]);
  const now = new Date();
  const back = dayKey(new Date(dayRange(from).from.getTime() - 7 * 86_400_000));
  const prev = from > today ? (back < today ? today : back) : null;
  const next = nextDays(from, 8)[7];

  return (
    <>
      <section aria-labelledby="new-class-heading" className="mt-8">
        <h2 id="new-class-heading" className="font-display text-xl font-semibold tracking-tight">
          New class
        </h2>
        <div className="mt-3">
          <NewClassForm coaches={coaches} today={today} />
        </div>
      </section>

      <section aria-labelledby="week-heading" className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="week-heading" className="font-display text-xl font-semibold tracking-tight">
            {weekLabel(days)}
          </h2>
          <nav aria-label="Weeks" className="flex gap-2">
            {prev && (
              <Link href={`/staff/classes?from=${prev}`} className={btnQuiet}>
                Earlier
              </Link>
            )}
            <Link href={`/staff/classes?from=${next}`} className={btnQuiet}>
              Next 7 days
            </Link>
          </nav>
        </div>
        {days.map((d) => {
          const list = classes.filter((c) => dayKey(c.startsAt) === d);
          return (
            <div key={d} className="mt-6">
              <h3 className="text-sm font-medium text-muted">{longDay(dayRange(d).from)}</h3>
              {list.length === 0 ? (
                <p className="mt-2 text-sm text-off-ink">No classes.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {list.map((c) => {
                    const cancelled = !!c.cancelledAt;
                    const editable = !cancelled && c.startsAt > now;
                    return (
                      <li key={c.id} className={`rounded-[var(--radius-card)] border border-line bg-surface p-4 ${cancelled ? "opacity-70" : ""}`}>
                        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-[5.5rem_1fr_12rem] sm:items-center">
                          <span className="text-sm font-medium text-ink tabular">
                            {timeOfDay(c.startsAt)}–{timeOfDay(c.endsAt)}
                          </span>
                          <span className="min-w-0">
                            <span className={`block font-medium ${cancelled ? "text-muted line-through" : "text-ink"}`}>{c.title}</span>
                            <span className="block text-xs text-muted">
                              {TYPE_LABEL[c.type]}, {c.coachName}
                              {c.room ? `, ${c.room}` : ""}
                            </span>
                          </span>
                          {cancelled ? (
                            <span className="text-xs text-muted">Cancelled{c.cancelReason ? `: ${c.cancelReason}` : ""}</span>
                          ) : (
                            <span className="flex items-center gap-3">
                              <span className="flex-1">
                                <SeatMeter capacity={c.capacity} booked={c.bookedCount} />
                              </span>
                              <span className="text-xs text-muted tabular">
                                {c.bookedCount}/{c.capacity}
                              </span>
                            </span>
                          )}
                        </div>
                        {editable && (
                          <div className="mt-3">
                            <ClassActions c={{ ...c, room: c.room ?? null }} coaches={coaches} />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}

export default function ClassesPage({ searchParams }: PageProps<"/staff/classes">) {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Classes</h1>
      <p className="mt-2 max-w-prose text-muted">Times are gym time. Cancelling a class releases every booking and tells members why.</p>
      <Suspense fallback={<div aria-hidden="true" className="mt-8 h-96 rounded-[var(--radius-card)] bg-surface" />}>
        <Week searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
