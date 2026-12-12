import { describe, expect, it } from "vitest";
import { assertCanAny, can, canManageRole, manageableRoles, PERMISSIONS } from "./permissions";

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

  it("staff run the front desk but hold no admin-only or cross-user booking permission", () => {
    for (const p of [
      "member:read:any",
      "member:create",
      "member:update",
      "member:password:reset",
      "member:history:read",
      "membership:read:any",
      "membership:manage",
      "plan:read",
      "checkin:create",
      "account:password:own",
    ] as const) {
      expect(can("staff", p)).toBe(true);
    }
    for (const p of [
      "plan:manage",
      "user:create:staff",
      "user:deactivate",
      "audit:read",
      "user:role:update",
      "class:create",
      "booking:read:any",
      "booking:cancel:any",
      "roster:read:any",
      "booking:create:own",
    ] as const) {
      expect(can("staff", p)).toBe(false);
    }
  });

  it("admins hold every staff permission plus the admin-only ones", () => {
    for (const p of PERMISSIONS.staff) expect(can("admin", p)).toBe(true);
    for (const p of ["plan:manage", "user:create:staff", "user:deactivate", "audit:read"] as const) {
      expect(can("admin", p)).toBe(true);
    }
  });

  it("members and coaches gained nothing from the staff role", () => {
    expect(PERMISSIONS.member).toEqual([
      "schedule:read:own",
      "booking:read:own",
      "booking:create:own",
      "booking:cancel:own",
      "membership:read:own",
      "account:password:own",
    ]);
    expect(can("coach", "member:read:any")).toBe(false);
    expect(can("member", "membership:manage")).toBe(false);
  });

  it("staff manage member accounts only; admins manage everyone except admins", () => {
    expect(manageableRoles("staff")).toEqual(["member"]);
    expect(manageableRoles("admin")).toEqual(["member", "coach", "staff"]);
    expect(manageableRoles("member")).toEqual([]);
    expect(manageableRoles("coach")).toEqual([]);
    expect(canManageRole("staff", "coach")).toBe(false);
    expect(canManageRole("staff", "admin")).toBe(false);
    expect(canManageRole("admin", "admin")).toBe(false);
    expect(canManageRole("admin", "staff")).toBe(true);
  });
});

describe("class operations, attendance and check-in (3b)", () => {
  it("coaches mark attendance for their own classes only; they cannot run the desk or manage classes", () => {
    expect(can("coach", "attendance:mark:own")).toBe(true);
    for (const p of ["attendance:mark:any", "class:manage", "ops:read", "checkin:create"] as const) expect(can("coach", p)).toBe(false);
  });

  it("the front desk checks members in and sees the ops summary, but cannot manage classes or attendance", () => {
    expect(can("staff", "ops:read")).toBe(true);
    expect(can("staff", "checkin:create")).toBe(true);
    for (const p of ["class:manage", "attendance:mark:any", "attendance:mark:own"] as const) expect(can("staff", p)).toBe(false);
  });

  it("admins manage classes and attendance for any class; members gain nothing", () => {
    for (const p of ["class:manage", "attendance:mark:any", "ops:read"] as const) expect(can("admin", p)).toBe(true);
    for (const p of ["class:manage", "attendance:mark:own", "attendance:mark:any", "ops:read", "checkin:create"] as const) {
      expect(can("member", p)).toBe(false);
    }
  });
});
