import "server-only";
import { redirect } from "next/navigation";
import { getSession, type SessionUser } from "./session";

/** For Server Components: the session user, or a redirect to /login. Same check as `requireUser()`. */
export async function requirePageUser(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) redirect("/login");
  return user;
}
