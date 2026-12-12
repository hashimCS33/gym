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
  INVALID_COACH: "Pick an active coach.",
  STARTS_IN_PAST: "The class has to start in the future.",
  INVALID_TIMES: "The class has to end after it starts.",
  IDEMPOTENCY_MISMATCH: "The form changed while it was being sent. Submit it again.",
  RATE_LIMITED: "Too many changes in a short time. Wait a minute and try again.",
  INTERNAL_ERROR: "Something went wrong and nothing was changed. Try again.",
  BUSY: "The system is busy and nothing was changed. Try again in a moment.",
};

export function opsMessage(failure: Pick<OpsFailure, "code">): string {
  return MESSAGES[failure.code];
}

/** Worth retrying with the same idempotency key: the server may not have run the operation. */
export function isTransient(failure: Pick<OpsFailure, "code">): boolean {
  return failure.code === "BUSY" || failure.code === "RATE_LIMITED" || failure.code === "INTERNAL_ERROR";
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function money(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}
