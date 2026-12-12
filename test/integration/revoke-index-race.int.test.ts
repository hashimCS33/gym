import { afterEach, describe, expect, it, vi } from "vitest";
import { revokeAllUserDevices, issueDeviceToken, isTrustedDevice } from "@/server/auth/device";
import { createSession, readSession, revokeAllUserSessions } from "@/server/auth/session-store";
import { redis } from "@/server/redis";
import { createUser } from "./helpers";

// A login can add a session between revoke-all's read of the user's session index and its delete. That
// session must stay findable in the index, so the next revoke-all (the after-commit one) ends it.

afterEach(() => vi.restoreAllMocks());

/** Runs `during` right after the next SMEMBERS of `keyPrefix` returns, before revoke-all deletes anything. */
function interleaveAfterRead(keyPrefix: string, during: () => Promise<unknown>) {
  const original = redis.smembers.bind(redis);
  return vi.spyOn(redis, "smembers").mockImplementationOnce((async (key: string) => {
    const ids = await original(key);
    if (key.startsWith(keyPrefix)) await during();
    return ids;
  }) as unknown as typeof redis.smembers);
}

describe("revoke-all keeps sessions created while it runs in the index", () => {
  it("a session created mid-revoke is ended by the next revoke-all", async () => {
    const user = await createUser("member");
    const before = await createSession({ id: user.id, role: "member" });
    let during = "";
    interleaveAfterRead("app:user-sessions:", async () => {
      during = await createSession({ id: user.id, role: "member" });
    });

    await revokeAllUserSessions(user.id);
    expect(await readSession(before)).toBeNull();
    await revokeAllUserSessions(user.id);
    expect(await readSession(during)).toBeNull();
  });

  it("a trusted device issued mid-revoke is forgotten by the next revoke-all", async () => {
    const user = await createUser("member");
    await issueDeviceToken(user.id, user.email);
    let during = "";
    interleaveAfterRead("app:login-devices:", async () => {
      during = await issueDeviceToken(user.id, user.email);
    });

    await revokeAllUserDevices(user.id);
    await revokeAllUserDevices(user.id);
    expect(await isTrustedDevice(during, user.email)).toBe(false);
  });
});
