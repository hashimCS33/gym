import "server-only";
import { notFound, redirect } from "next/navigation";
import type { Role } from "@/db/schema/enums";
import { getSession, type SessionUser } from "./session";

/**
 * For Server Components: the session user, or a redirect to /login. Same check as `requireUser()`: a session
 * created from a temporary password is sent to /account/password unless the page is that one.
 */
export async function requirePageUser({ allowPendingPasswordChange = false }: { allowPendingPasswordChange?: boolean } = {}): Promise<SessionUser> {
  const user = await getSession();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !allowPendingPasswordChange) redirect("/account/password");
  return user;
}

/** Like `requirePageUser`, then 404 for any other role (pages outside a role's area do not exist for it). */
export async function requirePageRole(...roles: Role[]): Promise<SessionUser> {
  const user = await requirePageUser();
  if (!roles.includes(user.role)) notFound();
  return user;
}
