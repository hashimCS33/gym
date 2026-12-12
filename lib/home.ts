import type { Role } from "@/db/schema/enums";

// Pure: where each kind of session lands after signing in.

export function homePathFor(user: { role: Role; mustChangePassword?: true }): string {
  if (user.mustChangePassword) return "/account/password";
  if (user.role === "staff" || user.role === "admin") return "/staff";
  if (user.role === "coach") return "/coach";
  return "/schedule";
}
