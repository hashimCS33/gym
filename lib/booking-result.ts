// Typed result contract for booking mutations. Pure (no server imports): shared by the data layer,
// Route Handlers, Server Actions and Client Components. Codes are client-safe; never put internals in them.

export const BOOKING_CODE_STATUS = {
  INVALID_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ALREADY_BOOKED: 409,
  CLASS_FULL: 409,
  CLASS_STARTED: 409,
  CLASS_CANCELLED: 409,
  ATTENDANCE_RECORDED: 409,
  IDEMPOTENCY_MISMATCH: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  BUSY: 503,
} as const;

export type BookingCode = keyof typeof BOOKING_CODE_STATUS;

export type Success<T> = { ok: true; status: 200 | 201; data: T };
export type Failure = {
  ok: false;
  code: BookingCode;
  status: (typeof BOOKING_CODE_STATUS)[BookingCode];
  /** Seconds; set for BUSY and RATE_LIMITED. */
  retryAfter?: number;
};
export type Result<T> = Success<T> | Failure;

/** JSON-safe booking as returned to clients (dates as ISO strings, so stored replays are identical). */
export type BookingDto = {
  id: string;
  userId: string;
  classId: string;
  status: "booked" | "cancelled";
  cancelledAt: string | null;
  createdAt: string;
};

export type BookingResult = Result<BookingDto>;

export function ok<T>(data: T, status: 200 | 201 = 200): Success<T> {
  return { ok: true, status, data };
}

export function fail(code: BookingCode, retryAfter?: number): Failure {
  const failure: Failure = { ok: false, code, status: BOOKING_CODE_STATUS[code] };
  if (retryAfter !== undefined) failure.retryAfter = retryAfter;
  return failure;
}

/** Results that end a booking intent: the client must use a NEW idempotency key afterwards. */
export function isTerminal(result: Failure | Success<unknown>): boolean {
  if (result.ok) return true;
  return !["BUSY", "RATE_LIMITED", "INTERNAL_ERROR"].includes(result.code);
}
