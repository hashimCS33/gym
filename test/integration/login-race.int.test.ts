import { describe, expect, it, vi } from "vitest";
import { login } from "@/server/auth/service";
import { readSession } from "@/server/auth/session-store";
import { changeMyPassword, setUserRole } from "@/server/data/users";
import { redis } from "@/server/redis";
import { createUser, PASSWORD } from "./helpers";

// Deterministic interleaving: pause the next login right after its password check (user already read,
// session not yet created), run a role/password change to completion, then let the login continue.
const gate = vi.hoisted(() => ({
  hold: null as null | { reached: () => void; release: Promise<void> },
}));

vi.mock("@/server/auth/password", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/server/auth/password")>();
  return {
    ...mod,
    verifyPassword: async (hash: string, password: string) => {
      const valid = await mod.verifyPassword(hash, password);
      const hold = gate.hold;
      if (hold) {
        gate.hold = null; // only the first call (the login under test) pauses
        hold.reached();
        await hold.release;
      }
      return valid;
    },
  };
});

function pauseNextPasswordCheck() {
  let reached!: () => void;
  let release!: () => void;
  const isReached = new Promise<void>((r) => (reached = r));
  gate.hold = { reached, release: new Promise<void>((r) => (release = r)) };
  return { isReached, release };
}

const sessionIdsOf = (userId: string) => redis.smembers(`app:user-sessions:${userId}`);

describe("login racing a credential change (regression: stale session after revoke-all)", () => {
  it("a role change committed mid-login leaves no session with the old role", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    const { isReached, release } = pauseNextPasswordCheck();

    const pending = login({ email: member.email, password: PASSWORD }, "203.0.113.7");
    const outcome = pending.then(
      (r) => ({ ok: true as const, token: r.token }),
      (e: unknown) => ({ ok: false as const, error: e }),
    );
    await isReached;
    await setUserRole({ id: admin.id, role: "admin" }, member.id, { role: "coach" });
    release();

    const result = await outcome;
    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error).toMatchObject({ status: 401, code: "invalid_credentials" });
    expect(await sessionIdsOf(member.id)).toEqual([]);
  });

  it("a password change committed mid-login leaves only the changer's fresh session", async () => {
    const member = await createUser("member");
    const { isReached, release } = pauseNextPasswordCheck();

    const outcome = login({ email: member.email, password: PASSWORD }, "203.0.113.7").then(
      (r) => ({ ok: true as const, token: r.token }),
      () => ({ ok: false as const }),
    );
    await isReached;
    const fresh = await changeMyPassword(
      { id: member.id, role: "member" },
      { currentPassword: PASSWORD, newPassword: "a-brand-new-password" },
    );
    release();

    expect((await outcome).ok).toBe(false);
    expect(await readSession(fresh)).toEqual({ id: member.id, role: "member" });
    expect(await sessionIdsOf(member.id)).toHaveLength(1);
  });
});
