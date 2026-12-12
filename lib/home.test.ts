import { describe, expect, it } from "vitest";
import { homePathFor } from "./home";

describe("homePathFor", () => {
  it("sends each role to its own area; a temporary-password session only to the password change", () => {
    expect(homePathFor({ role: "member" })).toBe("/schedule");
    expect(homePathFor({ role: "coach" })).toBe("/coach");
    expect(homePathFor({ role: "staff" })).toBe("/staff");
    expect(homePathFor({ role: "admin" })).toBe("/staff");
    expect(homePathFor({ role: "admin", mustChangePassword: true })).toBe("/account/password");
  });
});
