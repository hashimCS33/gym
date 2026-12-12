"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { cancelBookingAction } from "@/app/(member)/actions";
import { Spinner } from "@/components/icons";
import { isTerminal, type BookingResult } from "@/lib/booking-result";
import { UNCONFIRMED_MESSAGE } from "@/lib/ops-messages";
import { useToast } from "./toast";

const base =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors";

/** Cancel → inline "Release your spot?" confirm. Only "Cancel booking" sends the request. */
export function CancelBooking({ bookingId, classTitle }: { bookingId: string; classTitle: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [phase, setPhase] = useState<"idle" | "confirm" | "cancelled">("idle");
  const say = useToast();
  const keyRef = useRef<string | null>(null);
  const inFlight = useRef(false);

  function apply(result: BookingResult) {
    if (result.ok) {
      setPhase("cancelled");
      return say("Booking cancelled. Your spot is free for someone else.", "success");
    }
    if (result.code === "UNAUTHENTICATED") return router.replace("/login");
    if (result.code === "NOT_FOUND") {
      setPhase("idle");
      return say("This booking no longer exists.", "neutral");
    }
    if (result.code === "CLASS_STARTED") {
      setPhase("idle");
      router.refresh();
      return say("This class has already started, so the booking can't be cancelled.", "neutral");
    }
    if (result.code === "ATTENDANCE_RECORDED") {
      setPhase("idle");
      router.refresh();
      return say("Your attendance is already recorded for this class, so the booking can't be cancelled.", "neutral");
    }
    // Transient: stay on the confirm step; "Cancel booking" retries with the same key.
    say("Your booking wasn't cancelled. Try again.", "neutral");
  }

  function confirmCancel() {
    if (inFlight.current) return;
    inFlight.current = true;
    keyRef.current ??= crypto.randomUUID();
    const idempotencyKey = keyRef.current;
    startTransition(async () => {
      let result: BookingResult;
      try {
        result = await cancelBookingAction({ bookingId, idempotencyKey });
      } catch (thrown) {
        // The response was lost: the cancel may have gone through. Show the server's state; keep the key so a
        // retry replays instead of acting twice.
        console.error("cancel booking outcome unknown", thrown);
        router.refresh();
        say(UNCONFIRMED_MESSAGE, "neutral");
        return;
      } finally {
        inFlight.current = false;
      }
      if (isTerminal(result)) keyRef.current = null;
      apply(result);
    });
  }

  return phase === "cancelled" ? (
    <p className="text-sm text-muted">Cancelled</p>
  ) : phase === "idle" ? (
    <button
      type="button"
      onClick={() => setPhase("confirm")}
      aria-label={`Cancel booking for ${classTitle}`}
      className={`${base} border border-line-strong text-ink hover:border-off`}
    >
      Cancel
    </button>
  ) : (
    <div role="group" aria-label="Release your spot?" className="flex flex-wrap items-center gap-2">
      <p className="mr-1 text-sm text-ink">Release your spot?</p>
      <button
        type="button"
        onClick={() => setPhase("idle")}
        disabled={isPending}
        className={`${base} text-muted hover:text-ink disabled:opacity-60`}
      >
        Keep
      </button>
      <button
        type="button"
        onClick={confirmCancel}
        disabled={isPending}
        aria-busy={isPending}
        className={`${base} border border-warn/50 bg-warn/10 text-warn hover:bg-warn/15 disabled:cursor-progress`}
      >
        {isPending && <Spinner />}
        Cancel booking
      </button>
    </div>
  );
}
