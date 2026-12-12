import { describe, expect, it } from "vitest";
import { opsMessage, UNCONFIRMED_MESSAGE } from "./ops-messages";
import { opsFail } from "./ops-result";

describe("opsMessage for RATE_LIMITED", () => {
  it("states the real wait from Retry-After: a 15-minute lockout never says 'a minute'", () => {
    expect(opsMessage(opsFail("RATE_LIMITED", { retryAfter: 840 }))).toMatch(/14 minutes/);
    expect(opsMessage(opsFail("RATE_LIMITED", { retryAfter: 840 }))).not.toMatch(/a minute/);
  });

  it("rounds up and uses seconds below a minute", () => {
    expect(opsMessage(opsFail("RATE_LIMITED", { retryAfter: 61 }))).toMatch(/2 minutes/);
    expect(opsMessage(opsFail("RATE_LIMITED", { retryAfter: 30 }))).toMatch(/30 seconds/);
    expect(opsMessage(opsFail("RATE_LIMITED", { retryAfter: 60 }))).toMatch(/1 minute\b/);
    expect(opsMessage(opsFail("RATE_LIMITED", { retryAfter: 2.5 }))).toMatch(/Wait 3 seconds/);
  });

  it("without a hint keeps the generic advice", () => {
    expect(opsMessage(opsFail("RATE_LIMITED"))).toMatch(/Wait a minute/);
  });
});

describe("UNCONFIRMED_MESSAGE", () => {
  it("never claims the page was refreshed (the refresh fails silently on the same dropped connection)", () => {
    expect(UNCONFIRMED_MESSAGE).not.toMatch(/has been refreshed/);
    expect(UNCONFIRMED_MESSAGE).toMatch(/Reload the page/);
  });
});

describe("opsMessage for INVALID_REQUEST", () => {
  it("names the fields the server rejected, in plain words", () => {
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["resumeOn"] }))).toBe("Check the resume date and try again.");
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["name", "phone"] }))).toBe("Check the name and phone number and try again.");
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["title", "room", "capacity"] }))).toBe(
      "Check the title, room and capacity and try again.",
    );
  });

  it("never names only some of the problems: any field without a label falls back to the generic advice", () => {
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["idempotencyKey", "priceCents"] }))).toMatch(/Some details aren't valid/);
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["email", "role"] }))).toBe("Check the email and role and try again.");
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["currentPassword"] }))).toBe("Check the current password and try again.");
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: ["idempotencyKey"] }))).toMatch(/Some details aren't valid/);
    expect(opsMessage(opsFail("INVALID_REQUEST", { fields: [] }))).toMatch(/Some details aren't valid/);
    expect(opsMessage(opsFail("INVALID_REQUEST"))).toMatch(/Some details aren't valid/);
  });
});
