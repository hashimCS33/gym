"use client";

import { useState } from "react";
import { cancelClassAction, createClassAction, updateClassAction } from "@/app/(staff)/staff/actions";
import { useToast } from "@/components/booking/toast";
import { Spinner } from "@/components/icons";
import type { ClassType } from "@/db/schema/enums";
import { dayKey, durationMinutes, timeOfDay, zonedTime } from "@/lib/gym-time";
import { plural } from "@/lib/ops-messages";
import { btnDanger, btnGhost, btnPrimary, btnQuiet, field, label } from "./ui";
import { useOpsAction } from "./use-ops-action";

export type Coach = { id: string; name: string };
export type AdminClass = {
  id: string;
  title: string;
  type: ClassType;
  room: string | null;
  coachId: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  bookedCount: number;
};

const TYPES: { value: ClassType; label: string }[] = [
  { value: "strength", label: "Strength" },
  { value: "hiit", label: "HIIT" },
  { value: "yoga", label: "Yoga" },
  { value: "cycle", label: "Cycle" },
];

/** Form values → action input. Times are entered in the gym's time zone. */
function readClassFields(form: FormData) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const startsAt = zonedTime(text("date"), text("time"));
  const endsAt = new Date(startsAt.getTime() + Number(text("minutes")) * 60_000);
  return {
    title: text("title"),
    type: text("type"),
    room: text("room") || null,
    coachId: text("coachId"),
    startsAt: Number.isNaN(startsAt.getTime()) ? "" : startsAt.toISOString(),
    endsAt: Number.isNaN(endsAt.getTime()) ? "" : endsAt.toISOString(),
    capacity: Number(text("capacity")),
  };
}

function ClassFields({ idPrefix, coaches, today, c }: { idPrefix: string; coaches: Coach[]; today: string; c?: AdminClass }) {
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <label htmlFor={id("title")} className={label}>
          Title
        </label>
        <input id={id("title")} name="title" required maxLength={120} defaultValue={c?.title} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("type")} className={label}>
          Type
        </label>
        <select id={id("type")} name="type" defaultValue={c?.type ?? "strength"} className={field}>
          {TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("room")} className={label}>
          Room <span className="font-normal text-muted">(optional)</span>
        </label>
        <input id={id("room")} name="room" maxLength={60} defaultValue={c?.room ?? ""} className={field} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <label htmlFor={id("coach")} className={label}>
          Coach
        </label>
        <select id={id("coach")} name="coachId" required defaultValue={c?.coachId ?? coaches[0]?.id} className={field}>
          {coaches.map((coach) => (
            <option key={coach.id} value={coach.id}>
              {coach.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("date")} className={label}>
          Date
        </label>
        <input id={id("date")} name="date" type="date" required min={today} defaultValue={c ? dayKey(c.startsAt) : today} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("time")} className={label}>
          Starts at
        </label>
        <input id={id("time")} name="time" type="time" required defaultValue={c ? timeOfDay(c.startsAt) : "18:00"} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("minutes")} className={label}>
          Length in minutes
        </label>
        <input id={id("minutes")} name="minutes" type="number" min={10} max={600} required defaultValue={c ? durationMinutes(c.startsAt, c.endsAt) : 60} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("capacity")} className={label}>
          Capacity
        </label>
        <input id={id("capacity")} name="capacity" type="number" min={Math.max(1, c?.bookedCount ?? 1)} max={500} required defaultValue={c?.capacity ?? 12} className={field} />
      </div>
    </div>
  );
}

/** Add one class, or a weekly series of 2–12. */
export function NewClassForm({ coaches, today }: { coaches: Coach[]; today: string }) {
  const [repeat, setRepeat] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const { run, isPending, error } = useOpsAction();
  const say = useToast();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { room, ...rest } = readClassFields(form);
    const weeks = repeat ? Number(form.get("weeks")) : undefined;
    const input = { ...rest, ...(room ? { room } : {}), ...(weeks ? { weeks } : {}) };
    run(
      () => createClassAction(input),
      (data) => {
        say(data.classIds.length > 1 ? `${data.classIds.length} classes added.` : "Class added.", "success");
        setRepeat(false);
        setFormKey((k) => k + 1);
      },
    );
  }

  if (coaches.length === 0) {
    return <p className="rounded-[var(--radius-card)] border border-dashed border-line-strong p-6 text-sm text-muted">Add a coach account first; every class needs a coach.</p>;
  }

  return (
    <form key={formKey} onSubmit={submit} aria-label="New class" className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <ClassFields idPrefix="new-class" coaches={coaches} today={today} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} className="size-4 accent-accent" />
          Repeat weekly
        </label>
        {repeat && (
          <div className="flex items-center gap-2">
            <label htmlFor="new-class-weeks" className="text-sm text-ink">
              Number of weeks
            </label>
            <input id="new-class-weeks" name="weeks" type="number" min={2} max={12} defaultValue={4} required className={`${field} w-20`} />
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-warn">
          {error}
        </p>
      )}
      <div>
        <button type="submit" disabled={isPending} aria-busy={isPending} className={btnPrimary}>
          {isPending && <Spinner />}
          {repeat ? "Add classes" : "Add class"}
        </button>
      </div>
    </form>
  );
}

/** Edit or cancel one future class. Cancelling says how many bookings it releases and needs a reason. */
export function ClassActions({ c, coaches }: { c: AdminClass; coaches: Coach[] }) {
  const [panel, setPanel] = useState<"edit" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const { run, isPending, error, clearError } = useOpsAction();
  const say = useToast();

  function open(next: "edit" | "cancel") {
    clearError();
    setReason("");
    setPanel(next);
  }

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = readClassFields(new FormData(event.currentTarget));
    run(
      () => updateClassAction(c.id, input),
      () => {
        setPanel(null);
        say(`${input.title} saved.`, "success");
      },
    );
  }

  function cancel() {
    run(
      () => cancelClassAction(c.id, { reason }),
      (d) => {
        setPanel(null);
        say(`${c.title} cancelled.${d.releasedBookings ? ` ${plural(d.releasedBookings, "booking")} released.` : ""}`, "success");
      },
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {panel === null && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => open("edit")} className={btnQuiet}>
            Edit
          </button>
          <button type="button" onClick={() => open("cancel")} className={`${btnGhost} hover:text-warn`}>
            Cancel class
          </button>
        </div>
      )}
      {panel === "edit" && (
        <form onSubmit={save} aria-label={`Edit ${c.title}`} className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line-strong bg-surface-2/40 p-4">
          <ClassFields idPrefix={`edit-${c.id}`} coaches={coaches} today={dayKey(new Date())} c={c} />
          {c.bookedCount > 0 && <p className="text-xs text-muted">{plural(c.bookedCount, "person is", "people are")} booked; capacity can&apos;t go below that.</p>}
          {error && (
            <p role="alert" className="text-sm text-warn">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={isPending} className={btnPrimary}>
              {isPending && <Spinner />}
              Save class
            </button>
            <button type="button" onClick={() => setPanel(null)} disabled={isPending} className={btnGhost}>
              Keep as is
            </button>
          </div>
        </form>
      )}
      {panel === "cancel" && (
        <div role="group" aria-label={`Cancel ${c.title}`} className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-warn/40 bg-surface p-4">
          <p className="text-sm text-ink">
            {c.bookedCount ? `Cancels ${plural(c.bookedCount, "booking")}. ` : "Nobody is booked yet. "}Members see &ldquo;Cancelled by the gym&rdquo; with your reason.
          </p>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`reason-${c.id}`} className={label}>
              Reason (members see this)
            </label>
            <textarea id={`reason-${c.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} rows={2} className={`${field} py-2`} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-warn">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={cancel} disabled={isPending || !reason.trim()} aria-busy={isPending} className={btnDanger}>
              {isPending && <Spinner />}
              Cancel class now
            </button>
            <button type="button" onClick={() => setPanel(null)} disabled={isPending} className={btnGhost}>
              Keep
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
