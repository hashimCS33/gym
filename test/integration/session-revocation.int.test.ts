import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { users } from "@/db/schema";
import type { OpsResult } from "@/lib/ops-result";
import { verifyPassword } from "@/server/auth/password";
import { createSession, readSession } from "@/server/auth/session-store";
import { redis } from "@/server/redis";
import { deactivateMember, reissueTemporaryPassword, updateMember } from "@/server/data/members";
import { changeMyPassword, setUserRole } from "@/server/data/users";
import { createClass, createUser, failSessionRevokes, PASSWORD } from "./helpers";

// Credential, email and role changes end every session of the account. Sessions live in Redis and the change
// in Postgres, so they cannot commit together. The rule:
//  - revoke BEFORE the change: if Redis is down, fail with nothing changed (a retry starts over cleanly);
//  - revoke AFTER the commit, for sessions created meanwhile: the change already happened, so a failure there
//    is retried, then logged for operators, and the change is reported as done (never "nothing changed").

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const NEW_PASSWORD = "a-brand-new-password";

function data<T>(r: OpsResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}`);
  return r.data;
}

async function row(id: string) {
  const [r] = await db.select({ email: users.email, passwordHash: users.passwordHash, mustChangePassword: users.mustChangePassword, role: users.role }).from(users).where(eq(users.id, id));
  return r;
}

const failedRevokeLogged = (error: ReturnType<typeof vi.spyOn>) =>
  expect(error).toHaveBeenCalledWith(expect.stringMatching(/revoke after commit failed/), expect.objectContaining({ op: expect.any(String) }));

afterEach(() => vi.restoreAllMocks());

describe("email change", () => {
  it("Redis down before the change: nothing changes, sessions stay; the retry changes the email and ends them", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });

    const spy = failSessionRevokes(m.id, (n) => n === 1);
    await expect(updateMember(as(staff), m.id, { name: "M", email: "moved@example.com" })).rejects.toThrow("redis down");
    spy.mockRestore();
    expect((await row(m.id)).email).toBe(m.email);

    await updateMember(as(staff), m.id, { name: "M", email: "moved@example.com" });
    expect((await row(m.id)).email).toBe("moved@example.com");
    expect(await readSession(token)).toBeNull();
  });

  it("Redis down after the commit: reported as saved, logged; sessions from before the change are already gone", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    failSessionRevokes(m.id, (n) => n >= 2);
    await expect(updateMember(as(staff), m.id, { name: "M", email: "moved@example.com" })).resolves.toMatchObject({ email: "moved@example.com" });
    expect(await readSession(token)).toBeNull();
    failedRevokeLogged(error);
  });

  it("a taken email is refused before any session is touched", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const other = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    await expect(updateMember(as(staff), m.id, { name: "M", email: other.email.toUpperCase() })).rejects.toMatchObject({ status: 409, code: "email_taken" });
    expect(await readSession(token)).not.toBeNull();
  });
});

describe("reissued temporary password", () => {
  it("Redis down before the change: the old password still works and no session ends; the retry succeeds", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });

    const spy = failSessionRevokes(m.id, (n) => n === 1);
    await expect(reissueTemporaryPassword(as(staff), m.id, {})).rejects.toThrow("redis down");
    spy.mockRestore();
    const after = await row(m.id);
    expect(await verifyPassword(after.passwordHash, PASSWORD)).toBe(true);
    expect(after.mustChangePassword).toBe(false);

    const { temporaryPassword } = data(await reissueTemporaryPassword(as(staff), m.id, {}));
    expect(await verifyPassword((await row(m.id)).passwordHash, temporaryPassword)).toBe(true);
    expect(await readSession(token)).toBeNull();
  });

  it("Redis down after the commit: the new password is still shown to staff, and the failure is logged", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    failSessionRevokes(m.id, (n) => n >= 2);
    const { temporaryPassword } = data(await reissueTemporaryPassword(as(staff), m.id, {}));
    expect(await verifyPassword((await row(m.id)).passwordHash, temporaryPassword)).toBe(true);
    expect(await readSession(token)).toBeNull();
    failedRevokeLogged(error);
  });
});

describe("changing your own password", () => {
  it("Redis down before the change: the password is unchanged", async () => {
    const m = await createUser("member");
    failSessionRevokes(m.id, (n) => n === 1);
    await expect(changeMyPassword(as(m), { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).rejects.toThrow("redis down");
    expect(await verifyPassword((await row(m.id)).passwordHash, PASSWORD)).toBe(true);
  });

  it("Redis down after the commit: still signed in on a fresh session, other sessions already ended, failure logged", async () => {
    const m = await createUser("member");
    const other = await createSession({ id: m.id, role: "member" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    failSessionRevokes(m.id, (n) => n >= 2);
    const fresh = await changeMyPassword(as(m), { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    vi.restoreAllMocks();
    expect(await readSession(fresh)).toEqual({ id: m.id, role: "member" });
    expect(await readSession(other)).toBeNull();
    expect(await verifyPassword((await row(m.id)).passwordHash, NEW_PASSWORD)).toBe(true);
    failedRevokeLogged(error);
  });
});

describe("deactivation and role change", () => {
  it("deactivation: Redis down after the commit is reported as done and logged, not as 'nothing changed'", async () => {
    const admin = await createUser("admin");
    const m = await createUser("member");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    failSessionRevokes(m.id, (n) => n >= 2);
    expect(data(await deactivateMember(as(admin), m.id))).toMatchObject({ changed: true });
    failedRevokeLogged(error);
  });

  it("role change: sessions holding the old role end before the change commits", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    const token = await createSession({ id: coach.id, role: "coach" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    failSessionRevokes(coach.id, (n) => n >= 2);
    await expect(setUserRole(as(admin), coach.id, { role: "member" })).resolves.toMatchObject({ role: "member" });
    expect(await readSession(token)).toBeNull();
    failedRevokeLogged(error);
  });
});

describe("revoke ordering and retries", () => {
  it("deactivation: Redis down before the change leaves the account active and signed in; the retry completes", async () => {
    const admin = await createUser("admin");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    const spy = failSessionRevokes(m.id, (n) => n === 1);
    await expect(deactivateMember(as(admin), m.id)).rejects.toThrow("redis down");
    spy.mockRestore();
    const [before] = await db.select({ d: users.deactivatedAt }).from(users).where(eq(users.id, m.id));
    expect(before.d).toBeNull();
    expect(await readSession(token)).not.toBeNull();

    expect(data(await deactivateMember(as(admin), m.id))).toMatchObject({ changed: true });
    expect(await readSession(token)).toBeNull();
  });

  it("role change: Redis down before the change leaves the role as it was", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    failSessionRevokes(coach.id, (n) => n === 1);
    await expect(setUserRole(as(admin), coach.id, { role: "member" })).rejects.toThrow("redis down");
    expect((await row(coach.id)).role).toBe("coach");
  });

  it("a single failed after-commit revoke is retried: sessions created during the change end, nothing is logged", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let during = "";
    const original = redis.smembers.bind(redis);
    let calls = 0;
    // 1st lookup (before the change): a login sneaks in a session; 2nd (after commit) fails once; 3rd is the retry.
    vi.spyOn(redis, "smembers").mockImplementation((async (key: string) => {
      if (key === `app:user-sessions:${m.id}`) {
        calls += 1;
        if (calls === 1) {
          const ids = await original(key);
          during = await createSession({ id: m.id, role: "member" });
          return ids;
        }
        if (calls === 2) throw new Error("redis down");
      }
      return original(key);
    }) as unknown as typeof redis.smembers);

    await updateMember(as(staff), m.id, { name: "M", email: "moved@example.com" });
    expect(error).not.toHaveBeenCalled();
    expect(calls).toBe(3); // the retry really ran
    vi.restoreAllMocks();
    expect(await readSession(during)).toBeNull();
  });
});

describe("a refused change signs no one out", () => {
  it("deactivating a coach who still teaches upcoming classes is refused and the coach stays signed in", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    await createClass(coach.id);
    const token = await createSession({ id: coach.id, role: "coach" });
    await expect(deactivateMember(as(admin), coach.id)).rejects.toMatchObject({ status: 409, code: "coach_has_upcoming_classes" });
    expect(await readSession(token)).not.toBeNull();
  });

  it("demoting a coach who still teaches upcoming classes is refused and the coach stays signed in", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    await createClass(coach.id);
    const token = await createSession({ id: coach.id, role: "coach" });
    await expect(setUserRole(as(admin), coach.id, { role: "member" })).rejects.toMatchObject({ status: 409, code: "coach_has_upcoming_classes" });
    expect(await readSession(token)).not.toBeNull();
  });

  it("setting the role a user already has changes nothing and keeps their sessions", async () => {
    const admin = await createUser("admin");
    const staffer = await createUser("staff");
    const token = await createSession({ id: staffer.id, role: "staff" });
    await expect(setUserRole(as(admin), staffer.id, { role: "staff" })).resolves.toMatchObject({ role: "staff" });
    expect(await readSession(token)).not.toBeNull();
  });
});
