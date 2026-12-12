// What the front desk reads when an operation is refused. Pure, client-safe.
import type { OpsCode, OpsFailure } from "./ops-result";

const MESSAGES: Record<OpsCode, string> = {
  INVALID_REQUEST: "Some details aren't valid. Check the form and try again.",
  UNAUTHENTICATED: "Your session ended. Sign in again.",
  FORBIDDEN: "Your role can't do this.",
  REAUTH_REQUIRED: "Your password was wrong. Enter it again to confirm.",
  PASSWORD_CHANGE_REQUIRED: "Set your own password first.",
  NOT_FOUND: "This record no longer exists.",
  EMAIL_TAKEN: "Another account already uses this email.",
  ACTIVE_MEMBERSHIP_EXISTS: "This member already has a current membership. Renew it instead.",
  NO_CURRENT_MEMBERSHIP: "This member has no current membership.",
  MEMBERSHIP_NOT_ACTIVE: "The membership isn't active, so it can't be paused.",
  MEMBERSHIP_NOT_STARTED: "The membership hasn't started yet. Cancel it instead.",
  MEMBER_DEACTIVATED: "This account is deactivated. Reactivate it first.",
  PLAN_INACTIVE: "That plan is archived and can't be sold. Pick another.",
  PLAN_CODE_TAKEN: "Another plan already uses this code.",
  CANNOT_CHANGE_SELF: "You can't do this to your own account.",
  COACH_HAS_UPCOMING_CLASSES: "This coach still teaches upcoming classes. Reassign or cancel them first.",
  CLASS_CANCELLED: "This class was cancelled.",
  CLASS_STARTED: "This class has already started.",
  CAPACITY_BELOW_BOOKED: "More people are booked than that. Pick a capacity at least as large as the booked count.",
  BOOKING_CANCELLED: "This booking was cancelled.",
  ATTENDANCE_WINDOW_CLOSED: "Attendance can be marked from 15 minutes before the class until 24 hours after it.",
  ATTENDANCE_RECORDED: "Attendance is already recorded for this class, so it can't be cancelled.",
  INVALID_COACH: "Pick an active coach.",
  STARTS_IN_PAST: "The class has to start in the future.",
  INVALID_TIMES: "The class has to end after it starts.",
  IDEMPOTENCY_MISMATCH: "The form changed while it was being sent. Submit it again.",
  RATE_LIMITED: "Too many changes in a short time. Wait a minute and try again.",
  INTERNAL_ERROR: "Something went wrong and nothing was changed. Try again.",
  BUSY: "The system is busy and nothing was changed. Try again in a moment.",
};

/**
 * The request threw (connection lost, response never arrived): the server may or may not have applied it, so
 * never claim "nothing was changed". Callers also refresh the page, but that can fail silently on the same
 * dropped connection, so the message never claims it worked.
 */
export const UNCONFIRMED_MESSAGE = "We couldn't confirm whether that went through. Reload the page to check before trying again.";

/** Input field → how the form names it. Fields missing here (ids, keys) are never shown. */
const FIELD_LABELS: Record<string, string> = {
  name: "name",
  email: "email",
  phone: "phone number",
  resumeOn: "resume date",
  startsOn: "start date",
  durationDays: "length in days",
  priceCents: "price",
  title: "title",
  room: "room",
  capacity: "capacity",
  startsAt: "start time",
  endsAt: "end time",
  reason: "reason",
  coachId: "coach",
  weeks: "number of weeks",
  code: "code",
  role: "role",
  planId: "plan",
  type: "class type",
  password: "password",
  currentPassword: "current password",
};

export function opsMessage(failure: Pick<OpsFailure, "code" | "retryAfter" | "fields">): string {
  // Lockouts differ (60/min for staff changes, 15 min for wrong passwords): say the real wait when it is known.
  if (failure.code === "RATE_LIMITED" && failure.retryAfter) return `Too many attempts. Wait ${waitFor(failure.retryAfter)} and try again.`;
  if (failure.code === "INVALID_REQUEST") {
    // Name the fields only when every one has a label: naming some would hide the others.
    const fields = failure.fields ?? [];
    if (fields.length > 0 && fields.every((f) => f in FIELD_LABELS)) {
      return `Check the ${listOf([...new Set(fields.map((f) => FIELD_LABELS[f]))])} and try again.`;
    }
  }
  return MESSAGES[failure.code];
}

function listOf(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function waitFor(seconds: number): string {
  if (seconds < 60) return plural(Math.ceil(seconds), "second");
  return plural(Math.ceil(seconds / 60), "minute");
}

/** Worth retrying with the same idempotency key: the server may not have run the operation. */
export function isTransient(failure: Pick<OpsFailure, "code">): boolean {
  return failure.code === "BUSY" || failure.code === "RATE_LIMITED" || failure.code === "INTERNAL_ERROR";
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function money(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}
