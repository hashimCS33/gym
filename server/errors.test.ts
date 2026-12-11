import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./errors";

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
