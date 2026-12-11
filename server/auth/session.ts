import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import type { Role } from "@/db/schema/enums";
import { forbidden, unauthenticated } from "@/server/errors";
import { SESSION_COOKIE } from "./cookie";
import { readSession, type SessionUser } from "./session-store";

export type { SessionUser };

/**
 * Current session, memoized per request with React `cache`. Deliberately NOT `use cache: private`:
 * that would keep the user in the browser for minutes, so logout/revocation would not apply immediately.
 */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? readSession(token) : null;
});

/** Throws 401 when there is no valid session. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) throw unauthenticated();
  return user;
}

/** Throws 401 when unauthenticated, 403 when the role is not allowed. */
export async function requireRole(...roles: Role[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.includes(user.role)) throw forbidden();
  return user;
}
