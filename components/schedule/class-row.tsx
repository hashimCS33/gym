import Link from "next/link";
import { BookButton, type BookState } from "@/components/booking/book-button";
import { CoachIcon, RoomIcon } from "@/components/icons";
import type { ClassType } from "@/db/schema/enums";
import { durationMinutes, timeOfDay } from "@/lib/gym-time";
import { SeatMeter, seatLabel, seatsLeft } from "./seat-meter";

export const TYPE_LABEL: Record<ClassType, string> = { strength: "Strength", hiit: "HIIT", yoga: "Yoga", cycle: "Cycle" };

export type RowClass = {
  id: string;
  title: string;
  type: ClassType;
  room: string | null;
  coachName: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  bookedCount: number;
  myBookingId: string | null;
  cancelledAt?: Date | null;
};

/** What the button shows before any click. `null` when the viewer cannot book at all (coach, admin). */
export function bookStateFor(c: RowClass, opts: { isMember: boolean; hasActiveMembership: boolean; now: Date }): BookState | null {
  if (!opts.isMember) return null;
  if (c.cancelledAt) return "cancelled";
  if (c.myBookingId) return "booked";
  if (c.startsAt <= opts.now) return "started";
  if (c.bookedCount >= c.capacity) return "full";
  if (!opts.hasActiveMembership) return "no-membership";
  return "available";
}

export function ClassRow({ c, state }: { c: RowClass; state: BookState | null }) {
  const left = seatsLeft(c.capacity, c.bookedCount);
  const lastSeat = left === 1 && !c.myBookingId;
  const full = left === 0;
  const cancelled = !!c.cancelledAt;

  return (
    <li
      className={`grid grid-cols-[4.25rem_1fr] gap-x-4 gap-y-4 rounded-[var(--radius-card)] border bg-surface p-4 sm:grid-cols-[5rem_1fr_auto] sm:items-center sm:p-5 ${
        cancelled ? "border-line opacity-60" : lastSeat ? "border-warn/60" : "border-line"
      }`}
    >
      <div>
        <p className="font-display text-xl font-semibold tabular sm:text-2xl">{timeOfDay(c.startsAt)}</p>
        <p className="mt-0.5 text-xs text-muted tabular">{durationMinutes(c.startsAt, c.endsAt)} min</p>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted">{TYPE_LABEL[c.type]}</span>
          {cancelled && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink">Cancelled by the gym</span>}
          {lastSeat && !cancelled && (
            <span className="rounded-full bg-warn/15 px-2 py-0.5 text-xs font-semibold text-warn">1 spot left</span>
          )}
        </div>
        <h3 className={`mt-1 font-display text-lg font-semibold tracking-tight ${cancelled ? "line-through decoration-off" : ""}`}>
          <Link href={`/classes/${c.id}`} className="hover:underline hover:decoration-accent hover:underline-offset-4">
            {c.title}
          </Link>
        </h3>
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5">
            <CoachIcon />
            {c.coachName}
          </span>
          {c.room && (
            <span className="inline-flex items-center gap-1.5">
              <RoomIcon />
              {c.room}
            </span>
          )}
        </p>
        {!cancelled && (
          <div className="mt-3 flex items-center gap-3">
            <div className="max-w-56 flex-1">
              <SeatMeter capacity={c.capacity} booked={c.bookedCount} />
            </div>
            <p className={`text-xs font-medium tabular ${lastSeat ? "text-warn" : full ? "text-off-ink" : "text-muted"}`}>
              {seatLabel(c.capacity, c.bookedCount)}
            </p>
          </div>
        )}
      </div>

      <div className="col-span-2 sm:col-span-1 [&>*]:w-full sm:[&>*]:w-auto">
        {state ? <BookButton key={c.id} classId={c.id} initialState={state} /> : null}
      </div>
    </li>
  );
}
