import type { Role } from "@/db/schema/enums";
import { forbidden } from "@/server/errors";

// Single source of truth for authorization. `:own` = scoped to the caller's rows,
// `:any` = explicit cross-user access. Admin access is listed explicitly, never implied.
// `schedule:read:own`: read the class schedule; per-user fields in it (own booking id) are scoped to the caller.
const STAFF = [
  "schedule:read:own",
  // Front desk: rows are limited to the roles the actor may manage (see `manageableRoles`).
  "member:read:any",
  "member:create",
  "member:update",
  "member:password:reset",
  "member:history:read",
  "membership:read:any",
  "membership:manage",
  "plan:read",
  "checkin:create",
  "ops:read",
  "account:password:own",
] as const;

export const PERMISSIONS = {
  member: [
    "schedule:read:own",
    "booking:read:own",
    "booking:create:own",
    "booking:cancel:own",
    "membership:read:own",
    "account:password:own",
  ],
  coach: ["schedule:read:own", "roster:read:own", "attendance:mark:own", "account:password:own"],
  staff: STAFF,
  admin: [
    ...STAFF,
    "booking:read:any",
    "booking:cancel:any",
    "roster:read:any",
    "class:create",
    "user:role:update",
    "plan:manage",
    "user:create:staff",
    "user:deactivate",
    "audit:read",
    "class:manage",
    "attendance:mark:any",
  ],
} as const satisfies Record<Role, readonly string[]>;

export type Permission = (typeof PERMISSIONS)[Role][number];

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[role] as readonly Permission[]).includes(permission);
}

/** Throws 403 unless the role holds at least one of the permissions. */
export function assertCanAny(role: Role, ...permissions: Permission[]): void {
  if (!permissions.some((p) => can(role, p))) throw forbidden();
}

/**
 * Account roles an actor may manage (profile, password reset, memberships, deactivation). Staff manage
 * members only; admins manage members, coaches and staff, never other admins. Rows outside this set are
 * reported as not found.
 */
export function manageableRoles(role: Role): Role[] {
  if (role === "admin") return ["member", "coach", "staff"];
  if (role === "staff") return ["member"];
  return [];
}

export function canManageRole(actor: Role, target: Role): boolean {
  return manageableRoles(actor).includes(target);
}
