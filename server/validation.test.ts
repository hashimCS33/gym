import { describe, expect, it } from "vitest";
import { AppError } from "./errors";
import {
  bookClassInputSchema,
  bookClassSchema,
  cancelBookingInputSchema,
  changePasswordSchema,
  createClassSchema,
  loginSchema,
  parseIdOr404,
  scheduleSearchSchema,
  setRoleSchema,
} from "./validation";

const uuid = "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f";

describe("loginSchema", () => {
  it("accepts a valid email and password", () => {
    expect(loginSchema.parse({ email: "a@b.co", password: "x" })).toEqual({ email: "a@b.co", password: "x" });
  });

  it("rejects unknown keys (no role/userId smuggling)", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x", role: "admin" }).success).toBe(false);
  });

  it("rejects malformed emails and oversized passwords", () => {
    expect(loginSchema.safeParse({ email: "nope", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x".repeat(257) }).success).toBe(false);
  });
});

describe("changePasswordSchema", () => {
  it("requires new passwords of at least 12 characters", () => {
    expect(changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "short" }).success).toBe(false);
    expect(changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "long-enough-pw" }).success).toBe(true);
  });
});

describe("bookClassSchema", () => {
  it("only accepts a uuid classId and nothing else", () => {
    expect(bookClassSchema.safeParse({ classId: uuid }).success).toBe(true);
    expect(bookClassSchema.safeParse({ classId: "1" }).success).toBe(false);
    expect(bookClassSchema.safeParse({ classId: uuid, userId: uuid }).success).toBe(false);
  });
});

describe("createClassSchema", () => {
  const valid = {
    title: "  Yoga ",
    coachId: uuid,
    startsAt: "2030-01-01T10:00:00Z",
    endsAt: "2030-01-01T11:00:00+00:00",
    capacity: 10,
  };

  it("parses dates, trims the title", () => {
    const parsed = createClassSchema.parse(valid);
    expect(parsed.title).toBe("Yoga");
    expect(parsed.startsAt).toBeInstanceOf(Date);
  });

  it("rejects end before start, zero capacity, non-integer capacity and offset-less dates", () => {
    expect(createClassSchema.safeParse({ ...valid, endsAt: "2030-01-01T09:00:00Z" }).success).toBe(false);
    expect(createClassSchema.safeParse({ ...valid, capacity: 0 }).success).toBe(false);
    expect(createClassSchema.safeParse({ ...valid, capacity: 1.5 }).success).toBe(false);
    expect(createClassSchema.safeParse({ ...valid, startsAt: "2030-01-01T10:00:00" }).success).toBe(false);
  });
});

describe("setRoleSchema", () => {
  it("only accepts known roles", () => {
    expect(setRoleSchema.safeParse({ role: "coach" }).success).toBe(true);
    expect(setRoleSchema.safeParse({ role: "superuser" }).success).toBe(false);
  });
});

describe("parseIdOr404", () => {
  it("returns valid uuids and maps anything else to 404", () => {
    expect(parseIdOr404(uuid)).toBe(uuid);
    for (const bad of ["1", "", null, "../etc", `${uuid}x`]) {
      expect(() => parseIdOr404(bad)).toThrow(expect.objectContaining({ status: 404 }) as AppError);
    }
  });
});

describe("booking mutation input schemas", () => {
  const key = "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f";

  it("bookClassInputSchema requires uuid classId and idempotencyKey, nothing else", () => {
    expect(bookClassInputSchema.safeParse({ classId: uuid, idempotencyKey: key }).success).toBe(true);
    expect(bookClassInputSchema.safeParse({ classId: uuid }).success).toBe(false);
    expect(bookClassInputSchema.safeParse({ classId: uuid, idempotencyKey: "retry-1" }).success).toBe(false);
    expect(bookClassInputSchema.safeParse({ classId: uuid, idempotencyKey: key, userId: uuid }).success).toBe(false);
  });

  it("cancelBookingInputSchema is strict; malformed booking ids pass through (the data layer answers 404)", () => {
    expect(cancelBookingInputSchema.safeParse({ bookingId: uuid, idempotencyKey: key }).success).toBe(true);
    expect(cancelBookingInputSchema.safeParse({ bookingId: "../x", idempotencyKey: key }).success).toBe(true);
    expect(cancelBookingInputSchema.safeParse({ bookingId: 1, idempotencyKey: key }).success).toBe(false);
    expect(cancelBookingInputSchema.safeParse({ bookingId: uuid, idempotencyKey: key, role: "admin" }).success).toBe(false);
  });

  it("cancelBookingInputSchema bounds bookingId at 64 characters (regression: unbounded string)", () => {
    expect(cancelBookingInputSchema.safeParse({ bookingId: "x".repeat(64), idempotencyKey: key }).success).toBe(true);
    expect(cancelBookingInputSchema.safeParse({ bookingId: "x".repeat(65), idempotencyKey: key }).success).toBe(false);
  });
});

describe("scheduleSearchSchema", () => {
  it("keeps valid values and drops malformed ones", () => {
    expect(scheduleSearchSchema.parse({ day: "2030-01-02", type: "hiit" })).toEqual({ day: "2030-01-02", type: "hiit" });
    expect(scheduleSearchSchema.parse({ day: "tomorrow", type: "boxing" })).toEqual({ day: undefined, type: undefined });
    expect(scheduleSearchSchema.parse({ day: ["2030-01-02", "x"] })).toEqual({ day: undefined, type: undefined });
  });
});

describe("createClassSchema type and room", () => {
  it("are optional, validated and trimmed", () => {
    const base = { title: "Spin", coachId: uuid, startsAt: "2030-01-01T10:00:00Z", endsAt: "2030-01-01T11:00:00Z", capacity: 10 };
    expect(createClassSchema.parse(base).type).toBeUndefined();
    expect(createClassSchema.parse({ ...base, type: "cycle", room: " Studio B " })).toMatchObject({ type: "cycle", room: "Studio B" });
    expect(createClassSchema.safeParse({ ...base, type: "boxing" }).success).toBe(false);
  });
});
