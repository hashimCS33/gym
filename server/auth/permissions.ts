import type { Role } from "@/db/schema/enums";
import { forbidden } from "@/server/errors";

// Single source of truth for authorization. `:own` = scoped to the caller's rows,
// `:any` = explicit cross-user access. Admin access is listed explicitly, never implied.
export const PERMISSIONS = {
  member: [
    "booking:read:own",
    "booking:create:own",
    "booking:cancel:own",
    "membership:read:own",
    "account:password:own",
  ],
  coach: ["roster:read:own", "account:password:own"],
  admin: [
    "booking:read:any",
    "booking:cancel:any",
    "membership:read:any",
    "roster:read:any",
    "class:create",
    "user:role:update",
    "account:password:own",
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
