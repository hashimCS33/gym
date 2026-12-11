import { describe, expect, it } from "vitest";
import { assertCanAny, can, PERMISSIONS } from "./permissions";

describe("permission map", () => {
  it("members only hold :own permissions", () => {
    expect(PERMISSIONS.member.every((p) => p.endsWith(":own"))).toBe(true);
    expect(can("member", "booking:create:own")).toBe(true);
    expect(can("member", "booking:read:any")).toBe(false);
    expect(can("member", "class:create")).toBe(false);
  });

  it("coaches can read their own rosters but not book or create classes", () => {
    expect(can("coach", "roster:read:own")).toBe(true);
    expect(can("coach", "roster:read:any")).toBe(false);
    expect(can("coach", "booking:create:own")).toBe(false);
    expect(can("coach", "class:create")).toBe(false);
  });

  it("admin cross-user access is explicit", () => {
    for (const p of ["booking:read:any", "booking:cancel:any", "membership:read:any", "roster:read:any", "class:create", "user:role:update"] as const) {
      expect(can("admin", p)).toBe(true);
    }
    expect(can("admin", "booking:create:own")).toBe(false);
  });

  it("assertCanAny throws 403 when no permission matches", () => {
    expect(() => assertCanAny("member", "class:create")).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => assertCanAny("member", "booking:read:own", "booking:read:any")).not.toThrow();
  });
});
