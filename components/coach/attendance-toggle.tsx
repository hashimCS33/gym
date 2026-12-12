"use client";

import { useRouter } from "next/navigation";
import { startTransition, useOptimistic, useState, useTransition } from "react";
import { markAttendanceAction } from "@/app/(coach)/coach/actions";
import { useToast } from "@/components/booking/toast";
import type { AttendanceWindow } from "@/lib/attendance";
import { opsMessage, UNCONFIRMED_MESSAGE } from "@/lib/ops-messages";
import type { OpsResult } from "@/lib/ops-result";

type Attendance = "attended" | "no_show";

const WINDOW_NOTE: Record<Exclude<AttendanceWindow, "open">, string> = {
  not_yet: "Opens 15 minutes before the class.",
  closed: "Closed 24 hours after the class ended.",
};

const base = "inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Attended / No-show for one booking. The tap shows at once (optimistic); if the server refuses, it snaps back
 * and a toast says why. Outside the window both are disabled with the reason.
 */
export function AttendanceToggle({ bookingId, name, initial, window }: { bookingId: string; name: string; initial: Attendance | null; window: AttendanceWindow }) {
  const router = useRouter();
  const say = useToast();
  const [saved, setSaved] = useState(initial);
  const [shown, setShown] = useOptimistic(saved);
  const [isPending, startMarking] = useTransition();
  const closed = window !== "open";

  function mark(value: Attendance) {
    if (isPending || shown === value) return;
    startMarking(async () => {
      setShown(value);
      let result: OpsResult<{ attendance: Attendance }>;
      try {
        result = await markAttendanceAction(bookingId, { attendance: value });
      } catch (thrown) {
        console.error("attendance outcome unknown", thrown);
        router.refresh();
        return say(`${name}: ${UNCONFIRMED_MESSAGE}`, "warn");
      }
      if (result.ok) {
        const next = result.data.attendance;
        startTransition(() => setSaved(next));
        return;
      }
      if (result.code === "UNAUTHENTICATED") return router.replace("/login");
      say(`${name} wasn't marked. ${opsMessage(result)}`, "warn");
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div role="group" aria-label={`Attendance for ${name}`} className="flex gap-1 rounded-full border border-line p-1">
        <button
          type="button"
          aria-pressed={shown === "attended"}
          disabled={closed}
          onClick={() => mark("attended")}
          className={`${base} ${shown === "attended" ? "bg-accent text-on-accent" : "text-muted hover:text-ink"}`}
        >
          Attended
        </button>
        <button
          type="button"
          aria-pressed={shown === "no_show"}
          disabled={closed}
          onClick={() => mark("no_show")}
          className={`${base} ${shown === "no_show" ? "bg-warn text-on-accent" : "text-muted hover:text-ink"}`}
        >
          No-show
        </button>
      </div>
      {closed && <p className="text-xs text-muted">{WINDOW_NOTE[window]}</p>}
    </div>
  );
}
