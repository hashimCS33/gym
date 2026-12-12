import type { Metadata } from "next";
import { Suspense } from "react";
import { AttendanceToggle } from "@/components/coach/attendance-toggle";
import { RoomIcon } from "@/components/icons";
import { TYPE_LABEL } from "@/components/schedule/class-row";
import { SeatMeter } from "@/components/schedule/seat-meter";
import { attendanceWindow } from "@/lib/attendance";
import { dayKey, longDay, timeOfDay } from "@/lib/gym-time";
import { plural } from "@/lib/ops-messages";
import { requirePageRole } from "@/server/auth/page-guard";
import { listMyCoachedClasses, type CoachedClass } from "@/server/data/attendance";

export const metadata: Metadata = { title: "My classes" };

function ClassCard({ c, now }: { c: CoachedClass; now: Date }) {
  const window = attendanceWindow(c, now);
  const cancelled = !!c.cancelledAt;
  const marked = c.roster.filter((r) => r.attendance).length;
  return (
    <li className={`rounded-[var(--radius-card)] border bg-surface p-5 ${window === "open" && !cancelled ? "border-accent/40" : "border-line"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <p className="text-sm text-muted tabular">
            {longDay(c.startsAt)}, {timeOfDay(c.startsAt)}–{timeOfDay(c.endsAt)} <span className="ml-2">{TYPE_LABEL[c.type]}</span>
          </p>
          <h3 className={`mt-1 font-display text-xl font-semibold tracking-tight ${cancelled ? "text-muted line-through decoration-off" : ""}`}>{c.title}</h3>
          {c.room && (
            <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-muted">
              <RoomIcon />
              {c.room}
            </p>
          )}
        </div>
        {!cancelled && (
          <p className="text-sm text-muted tabular">
            {c.roster.length} of {c.capacity} booked{window !== "not_yet" && c.roster.length ? `, ${marked} marked` : ""}
          </p>
        )}
      </div>
      {cancelled ? (
        <p className="mt-4 rounded-xl bg-surface-2 px-3 py-2 text-sm text-ink">Cancelled{c.cancelReason ? `: ${c.cancelReason}` : ""}.</p>
      ) : (
        <>
          <div className="mt-4 max-w-sm">
            <SeatMeter capacity={c.capacity} booked={c.roster.length} />
          </div>
          {c.roster.length === 0 ? (
            <p className="mt-4 text-sm text-muted">Nobody has booked yet.</p>
          ) : (
            <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
              {c.roster.map((r) => (
                <li key={r.bookingId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="font-medium text-ink">{r.name}</span>
                  {window === "not_yet" ? null : (
                    <AttendanceToggle key={`${r.bookingId}:${r.attendance}`} bookingId={r.bookingId} name={r.name} initial={r.attendance} window={window} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {window === "not_yet" && c.roster.length > 0 && <p className="mt-2 text-xs text-muted">Attendance opens 15 minutes before the class.</p>}
        </>
      )}
    </li>
  );
}

async function MyClasses() {
  const user = await requirePageRole("coach");
  const classes = await listMyCoachedClasses(user);
  const now = new Date();
  const today = dayKey(now);
  const todays = classes.filter((c) => dayKey(c.startsAt) === today);
  const later = classes.filter((c) => dayKey(c.startsAt) !== today);
  const live = todays.filter((c) => !c.cancelledAt).length;

  return (
    <>
      <p className="mt-2 text-muted">{live ? `${plural(live, "class", "classes")} today.` : "No classes today."} Tap Attended or No-show for each person.</p>
      <section aria-labelledby="today-heading" className="mt-8">
        <h2 id="today-heading" className="font-display text-2xl font-semibold tracking-tight">
          Today
        </h2>
        {todays.length === 0 ? (
          <p className="mt-3 rounded-[var(--radius-card)] border border-dashed border-line-strong p-6 text-sm text-muted">Nothing on today.</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {todays.map((c) => (
              <ClassCard key={c.id} c={c} now={now} />
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="upcoming-heading" className="mt-10">
        <h2 id="upcoming-heading" className="font-display text-2xl font-semibold tracking-tight">
          Next 7 days
        </h2>
        {later.length === 0 ? (
          <p className="mt-3 rounded-[var(--radius-card)] border border-dashed border-line-strong p-6 text-sm text-muted">No classes scheduled.</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {later.map((c) => (
              <ClassCard key={c.id} c={c} now={now} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function CoachPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 pt-8 pb-24 sm:px-6 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">My classes</h1>
      <Suspense fallback={<div aria-hidden="true" className="mt-8 h-64 rounded-[var(--radius-card)] bg-surface" />}>
        <MyClasses />
      </Suspense>
    </main>
  );
}
