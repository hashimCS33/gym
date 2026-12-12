import { describe, expect, it } from "vitest";
import { describeAuditEvent } from "./audit-labels";

describe("describeAuditEvent", () => {
  it("reads like a sentence for the front desk", () => {
    expect(describeAuditEvent("membership.paused", { membershipId: "x", resumeOn: "2030-01-20", releasedBookings: 2 })).toBe(
      "Paused until Jan 20, 2030, 2 bookings released",
    );
    expect(describeAuditEvent("membership.resumed", { membershipId: "x", endsOn: "2030-03-01", automatic: true })).toBe(
      "Resumed automatically, now ends Mar 1, 2030",
    );
    expect(describeAuditEvent("account.created", { role: "staff" })).toBe("Created a front-desk account");
  });

  it("never throws on unexpected metadata and falls back to the action name", () => {
    expect(() => describeAuditEvent("membership.sold", null)).not.toThrow();
    expect(describeAuditEvent("something.new", { a: 1 })).toBe("something.new");
  });
});
