import { describe, expect, it } from "vitest";
import { isUniqueViolation, pgErrorCode, safeErrorSummary } from "./errors";

describe("isUniqueViolation", () => {
  const pgError = { code: "23505", constraint_name: "bookings_user_class_booked_uniq" };

  it("matches the constraint directly and through wrapped causes (DrizzleQueryError)", () => {
    expect(isUniqueViolation(pgError, "bookings_user_class_booked_uniq")).toBe(true);
    expect(isUniqueViolation(new Error("wrapped", { cause: pgError }), "bookings_user_class_booked_uniq")).toBe(true);
  });

  it("does not match other constraints or error codes", () => {
    expect(isUniqueViolation(pgError, "users_email_lower_uniq")).toBe(false);
    expect(isUniqueViolation({ ...pgError, code: "23503" }, "bookings_user_class_booked_uniq")).toBe(false);
    expect(isUniqueViolation(undefined, "x")).toBe(false);
  });
});

describe("pgErrorCode / safeErrorSummary", () => {
  const pg = { code: "55P03", constraint_name: "c1", message: "lock timeout" };
  const wrapped = Object.assign(new Error("Failed query: update users set password_hash = $1\nparams: $argon2id$secret"), {
    cause: pg,
  });

  it("finds the SQLSTATE through wrapped causes, ignoring non-SQLSTATE codes", () => {
    expect(pgErrorCode(wrapped)).toBe("55P03");
    expect(pgErrorCode(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toBeUndefined();
    expect(pgErrorCode(undefined)).toBeUndefined();
  });

  it("never includes the message, query or params", () => {
    const summary = safeErrorSummary(wrapped);
    expect(summary).toEqual({ name: "Error", pgCode: "55P03", constraint: "c1" });
    expect(JSON.stringify(summary)).not.toMatch(/argon2|params|password/);
  });
});
