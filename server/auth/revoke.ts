import "server-only";
import { safeErrorSummary } from "@/server/errors";
import { revokeAllUserDevices } from "./device";
import { revokeAllUserSessions } from "./session-store";

// Sessions live in Redis and account changes in Postgres, so the two cannot commit together. Every change that
// must end a user's sessions (password, email, role, deactivation) follows one rule:
//
//  1. Predictable refusals are checked first, so a refused change signs no one out.
//  2. `revokeAccess` BEFORE the change. If Redis is down this throws and nothing has changed, so "try again"
//     is true and a retry starts over. Every session that existed before the change is gone once it commits.
//     (A refusal found only under the lock, or BUSY, still comes after this revoke: the user signs in again.)
//  3. `revokeAccessAfterCommit` AFTER the commit, for sessions created meanwhile. The change already happened,
//     so this never throws: it retries with a short backoff, then logs.
//
// Residual risk: if every after-commit attempt fails, a session created between the two revokes survives until
// it idles out. For password, role and deactivation changes the login re-check (see `login`) also catches most
// of those; for an email change only this revoke does. Operators seeing the log line should sign the user out
// again (e.g. reissue the password or retry the change once Redis is healthy).

/** Ends every session and trusted device of a user. Throws if Redis fails. */
export async function revokeAccess(userId: string): Promise<void> {
  await Promise.all([revokeAllUserSessions(userId), revokeAllUserDevices(userId)]);
}

/** Waits before the 2nd and 3rd attempt: rides out a short Redis blip without holding the request long. */
const AFTER_COMMIT_BACKOFF_MS = [100, 400];

/** Second revoke, after the change committed: retried with backoff, then logged. Never throws. */
export async function revokeAccessAfterCommit(userId: string, op: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await revokeAccess(userId);
    } catch (error) {
      const wait = AFTER_COMMIT_BACKOFF_MS[attempt];
      if (wait !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      console.error("session revoke after commit failed; sessions created during the change may survive until they idle out", {
        op,
        userId,
        ...safeErrorSummary(error),
      });
      return;
    }
  }
}
