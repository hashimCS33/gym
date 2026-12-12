// Typed results for front-desk and admin operations (Server Actions → Client Components). Pure: no server
// imports. Codes are client-safe; never put internals in them. Booking mutations keep `booking-result.ts`.
import { ok, type Success } from "./booking-result";

export { ok, type Success };

export const OPS_CODE_STATUS = {
  INVALID_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  REAUTH_REQUIRED: 403,
  PASSWORD_CHANGE_REQUIRED: 403,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  ACTIVE_MEMBERSHIP_EXISTS: 409,
  NO_CURRENT_MEMBERSHIP: 409,
  MEMBERSHIP_NOT_ACTIVE: 409,
  MEMBERSHIP_NOT_STARTED: 409,
  MEMBER_DEACTIVATED: 409,
  PLAN_INACTIVE: 409,
  PLAN_CODE_TAKEN: 409,
  CANNOT_CHANGE_SELF: 409,
  COACH_HAS_UPCOMING_CLASSES: 409,
  CLASS_CANCELLED: 409,
  CLASS_STARTED: 409,
  CAPACITY_BELOW_BOOKED: 409,
  BOOKING_CANCELLED: 409,
  ATTENDANCE_WINDOW_CLOSED: 409,
  ATTENDANCE_RECORDED: 409,
  INVALID_COACH: 422,
  STARTS_IN_PAST: 422,
  INVALID_TIMES: 422,
  IDEMPOTENCY_MISMATCH: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  BUSY: 503,
} as const;

export type OpsCode = keyof typeof OPS_CODE_STATUS;

export type OpsFailure = {
  ok: false;
  code: OpsCode;
  status: (typeof OPS_CODE_STATUS)[OpsCode];
  /** Seconds; set for BUSY and RATE_LIMITED. */
  retryAfter?: number;
  /** Invalid input fields (INVALID_REQUEST only). */
  fields?: string[];
};

export type OpsResult<T> = Success<T> | OpsFailure;

export function opsFail(code: OpsCode, extra: { retryAfter?: number; fields?: string[] } = {}): OpsFailure {
  const failure: OpsFailure = { ok: false, code, status: OPS_CODE_STATUS[code] };
  if (extra.retryAfter !== undefined) failure.retryAfter = extra.retryAfter;
  if (extra.fields !== undefined) failure.fields = extra.fields;
  return failure;
}

export function isOpsCode(value: string): value is OpsCode {
  return Object.hasOwn(OPS_CODE_STATUS, value);
}
