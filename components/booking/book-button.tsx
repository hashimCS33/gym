"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { bookClassAction } from "@/app/(member)/actions";
import { CheckIcon, RetryIcon, Spinner } from "@/components/icons";
import { isTerminal, type BookingResult } from "@/lib/booking-result";
import { UNCONFIRMED_MESSAGE } from "@/lib/ops-messages";
import { useToast } from "./toast";

/** What the server knows when it renders the page. Seat counts never change optimistically. */
export type BookState = "available" | "booked" | "full" | "started" | "no-membership" | "cancelled";

// "unconfirmed": the response was lost. Looks like "retry" (same key), but a re-render from the server wins.
type View = BookState | "pending" | "retry" | "unconfirmed" | "unavailable";

const base =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold whitespace-nowrap transition-colors";
const styles = {
  primary: `${base} bg-accent text-on-accent hover:bg-[#d4ff4a] disabled:cursor-progress`,
  booked: `${base} border border-accent/40 bg-accent/10 text-accent hover:bg-accent/15`,
  muted: `${base} cursor-not-allowed border border-line-strong bg-surface-2 text-off-ink`,
  outline: `${base} border border-line-strong text-ink hover:border-off`,
};

/**
 * Books one class. One idempotency key per booking intent: created on the first click, reused for every
 * retry and double-click, replaced only after a terminal result (or when the component is keyed to
 * another class). The server's answer decides what the button shows.
 */
export function BookButton({
  classId,
  initialState,
  fullWidth = false,
}: {
  classId: string;
  initialState: BookState;
  fullWidth?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<View | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [serverState, setServerState] = useState(initialState);
  const keyRef = useRef<string | null>(null);
  const inFlight = useRef(false);

  // When the server re-renders with a different state (e.g. cancelled elsewhere), its answer wins,
  // except over a pending retry, which must keep its key.
  if (serverState !== initialState) {
    setServerState(initialState);
    if (outcome !== "retry") setOutcome(null);
  }

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(0), cooldown * 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const say = useToast();

  function apply(result: BookingResult) {
    if (result.ok) {
      setOutcome("booked");
      return say("You're in. See you there.", "success");
    }
    switch (result.code) {
      case "ALREADY_BOOKED":
        return setOutcome("booked");
      case "CLASS_FULL":
        setOutcome("full");
        return say("Someone took the last spot. No booking was made.", "warn");
      case "CLASS_STARTED":
        return setOutcome("started");
      case "CLASS_CANCELLED":
        setOutcome("cancelled");
        router.refresh();
        return say("This class was cancelled by the gym. No booking was made.", "neutral");
      case "FORBIDDEN":
        return setOutcome("no-membership");
      case "NOT_FOUND":
        return setOutcome("unavailable");
      case "UNAUTHENTICATED":
        return router.replace("/login");
      default:
        // BUSY, RATE_LIMITED, INTERNAL_ERROR (same key) and INVALID_REQUEST/IDEMPOTENCY_MISMATCH (new key).
        setOutcome("retry");
        setCooldown(result.retryAfter ?? 0);
        return say("Your seat wasn't held. Try again.", "neutral");
    }
  }

  function book() {
    if (inFlight.current) return; // a second click before the re-render sends nothing; retries reuse the key
    inFlight.current = true;
    keyRef.current ??= crypto.randomUUID();
    const idempotencyKey = keyRef.current;

    startTransition(async () => {
      let result: BookingResult;
      try {
        result = await bookClassAction({ classId, idempotencyKey });
      } catch (thrown) {
        // Network drop: the seat may or may not be held. Show the server's state; keep the key so "Try again"
        // replays instead of booking twice.
        console.error("booking outcome unknown", thrown);
        setOutcome("unconfirmed");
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

  const view: View = isPending ? "pending" : (outcome ?? initialState);
  const width = fullWidth ? "w-full" : "";

  let control;
  switch (view) {
    case "available":
      control = (
        <button type="button" onClick={book} className={`${styles.primary} ${width}`}>
          Book
        </button>
      );
      break;
    case "pending":
      control = (
        <button type="button" disabled aria-busy="true" className={`${styles.primary} ${width}`}>
          <Spinner />
          Holding seat…
        </button>
      );
      break;
    case "retry":
    case "unconfirmed":
      control = (
        <button type="button" onClick={book} disabled={cooldown > 0} className={`${styles.outline} ${width} disabled:cursor-wait disabled:text-off-ink`}>
          <RetryIcon />
          Try again
        </button>
      );
      break;
    case "booked":
      control = (
        <Link href="/bookings" className={`${styles.booked} ${width}`}>
          <CheckIcon />
          Booked
        </Link>
      );
      break;
    case "no-membership":
      control = (
        <Link href="/bookings#membership" className={`${styles.outline} ${width}`}>
          Get a membership
        </Link>
      );
      break;
    case "full":
      control = (
        <button type="button" disabled className={`${styles.muted} ${width}`}>
          Class full
        </button>
      );
      break;
    case "started":
      control = (
        <button type="button" disabled className={`${styles.muted} ${width}`}>
          Class started
        </button>
      );
      break;
    case "cancelled":
      control = (
        <button type="button" disabled className={`${styles.muted} ${width}`}>
          Cancelled
        </button>
      );
      break;
    case "unavailable":
      control = (
        <button type="button" disabled className={`${styles.muted} ${width}`}>
          Unavailable
        </button>
      );
      break;
  }

  return control;
}
