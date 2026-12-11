import { describe, expect, it } from "vitest";
import { BOOKING_CODE_STATUS, fail, isTerminal, ok } from "./booking-result";

describe("booking result helpers", () => {
  it("maps every code to the specified HTTP status", () => {
    expect(BOOKING_CODE_STATUS).toMatchObject({
      UNAUTHENTICATED: 401,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      ALREADY_BOOKED: 409,
      CLASS_FULL: 409,
      CLASS_STARTED: 409,
      IDEMPOTENCY_MISMATCH: 422,
      BUSY: 503,
    });
  });

  it("builds failures with their status and an optional Retry-After", () => {
    expect(fail("CLASS_FULL")).toEqual({ ok: false, code: "CLASS_FULL", status: 409 });
    expect(fail("BUSY", 1)).toEqual({ ok: false, code: "BUSY", status: 503, retryAfter: 1 });
    expect(Object.keys(fail("NOT_FOUND"))).not.toContain("retryAfter");
  });

  it("treats transient failures as retryable with the same key, everything else as terminal", () => {
    expect(isTerminal(ok({ id: "x" }, 201))).toBe(true);
    for (const code of ["CLASS_FULL", "ALREADY_BOOKED", "FORBIDDEN", "NOT_FOUND", "CLASS_STARTED"] as const) {
      expect(isTerminal(fail(code))).toBe(true);
    }
    for (const code of ["BUSY", "RATE_LIMITED", "INTERNAL_ERROR"] as const) {
      expect(isTerminal(fail(code))).toBe(false);
    }
  });
});
