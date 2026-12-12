import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST as passwordPOST } from "@/app/api/account/password/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { GET as bookingsGET } from "@/app/api/bookings/route";
import { db } from "@/db";
import { users } from "@/db/schema";
import { DEVICE_COOKIE, SESSION_COOKIE } from "@/server/auth/cookie";
import { PENDING_PASSWORD_IDLE_TTL } from "@/server/auth/session-store";
import { createSession, readSession } from "@/server/auth/session-store";
import { requireRole, requireUser } from "@/server/auth/session";
import { STEP_UP_MAX_ATTEMPTS } from "@/server/auth/step-up";
import { changeMyPassword, getMyProfile } from "@/server/data/users";
import { hashToken } from "@/server/auth/tokens";
import { redis } from "@/server/redis";
import { createUser, giveTemporaryPassword, jsonRequest, PASSWORD, signIn, signInPendingPasswordChange } from "./helpers";

const login = (email: string, password: string) =>
  loginPOST(jsonRequest("POST", "/api/auth/login", { email, password }, { "x-forwarded-for": "203.0.113.9" }), undefined);

const cookieValue = (res: Response, name: string) => {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  return raw ? decodeURIComponent(raw.slice(name.length + 1).split(";")[0]) : undefined;
};
const sessionTtl = (token: string) => redis.ttl(`app:session:${hashToken(token)}`);

describe("pending-password sessions", () => {
  it("unflagged sessions still read back exactly { id, role }", async () => {
    const user = await createUser("member");
    expect(await readSession(await createSession({ id: user.id, role: "member" }))).toEqual({ id: user.id, role: "member" });
  });

  it("a flagged session reads back the flag and idles out after 15 minutes", async () => {
    const user = await createUser("member");
    const token = await createSession({ id: user.id, role: "member", mustChangePassword: true });
    expect(await readSession(token)).toEqual({ id: user.id, role: "member", mustChangePassword: true });
    expect(PENDING_PASSWORD_IDLE_TTL).toBe(15 * 60);
    const ttl = await sessionTtl(token);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(15 * 60);
  });

  it("a flagged session never outlives the temporary password, even while in use", async () => {
    const user = await createUser("member");
    const soon = await createSession({ id: user.id, role: "member", mustChangePassword: true }, { expiresAt: new Date(Date.now() + 60_000) });
    expect(await sessionTtl(soon)).toBeLessThanOrEqual(60);
    await readSession(soon); // sliding must not extend past the cap
    expect(await sessionTtl(soon)).toBeLessThanOrEqual(60);

    const past = await createSession({ id: user.id, role: "member", mustChangePassword: true }, { expiresAt: new Date(Date.now() + 1500) });
    await new Promise((r) => setTimeout(r, 1600));
    expect(await readSession(past)).toBeNull();
  });

  it("requireUser refuses a flagged session (403 password_change_required) unless explicitly allowed", async () => {
    const user = await createUser("member");
    await signInPendingPasswordChange(user);
    await expect(requireUser()).rejects.toMatchObject({ status: 403, code: "password_change_required" });
    await expect(requireRole("member")).rejects.toMatchObject({ status: 403, code: "password_change_required" });
    await expect(requireUser({ allowPendingPasswordChange: true })).resolves.toMatchObject({ id: user.id, mustChangePassword: true });
  });

  it("an unflagged session passes requireUser as before", async () => {
    const user = await createUser("member");
    await signIn(user);
    await expect(requireUser()).resolves.toEqual({ id: user.id, role: "member" });
  });

  it("REST routes refuse a flagged session; the password route accepts it", async () => {
    const user = await createUser("member");
    const temporary = await giveTemporaryPassword(user.id);
    await signInPendingPasswordChange(user);

    const denied = await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "password_change_required" });

    const changed = await passwordPOST(
      jsonRequest("POST", "/api/account/password", { currentPassword: temporary, newPassword: "my-own-new-password" }),
      undefined,
    );
    expect(changed.status).toBe(200);
    const fresh = cookieValue(changed, SESSION_COOKIE)!;
    expect(await readSession(fresh)).toEqual({ id: user.id, role: "member" });
  });
});

describe("signing in with a temporary password", () => {
  it("issues a flagged session and no device cookie", async () => {
    const user = await createUser("member");
    const temporary = await giveTemporaryPassword(user.id);
    const res = await login(user.email, temporary);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { id: user.id, role: "member", mustChangePassword: true } });
    expect(cookieValue(res, DEVICE_COOKIE)).toBeUndefined();
    const token = cookieValue(res, SESSION_COOKIE)!;
    expect(await readSession(token)).toMatchObject({ mustChangePassword: true });
    expect(await sessionTtl(token)).toBeLessThanOrEqual(PENDING_PASSWORD_IDLE_TTL);
  });

  it("an expired temporary password fails exactly like a wrong password", async () => {
    const user = await createUser("member");
    const temporary = await giveTemporaryPassword(user.id, { expiresInMs: -1000 });
    const expired = await login(user.email, temporary);
    const wrong = await login(user.email, "not-the-password");
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual(await wrong.json());
    expect(cookieValue(expired, SESSION_COOKIE)).toBeUndefined();
  });

  it("the previous password stops working once a temporary one is issued", async () => {
    const user = await createUser("member");
    await giveTemporaryPassword(user.id);
    expect((await login(user.email, PASSWORD)).status).toBe(401);
  });

  it("a deactivated account cannot sign in, with the same generic 401", async () => {
    const user = await createUser("member");
    await db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, user.id));
    const res = await login(user.email, PASSWORD);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_credentials" });
  });
});

describe("changing a temporary password", () => {
  it("clears the flag and expiry, revokes every session and returns a fresh unflagged one", async () => {
    const user = await createUser("member");
    const temporary = await giveTemporaryPassword(user.id);
    const old = await createSession({ id: user.id, role: "member", mustChangePassword: true });

    const fresh = await changeMyPassword(
      { id: user.id, role: "member", mustChangePassword: true },
      { currentPassword: temporary, newPassword: "a-brand-new-password" },
    );

    expect(await readSession(old)).toBeNull();
    expect(await readSession(fresh)).toEqual({ id: user.id, role: "member" });
    const [row] = await db
      .select({ must: users.mustChangePassword, expires: users.passwordExpiresAt })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row).toEqual({ must: false, expires: null });
    expect((await login(user.email, "a-brand-new-password")).status).toBe(200);
  });

  it("refuses a new password equal to the temporary one", async () => {
    const user = await createUser("member");
    const long = "LONGTEMPORARY23456789";
    const { hashPassword } = await import("@/server/auth/password");
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(long), mustChangePassword: true, passwordExpiresAt: new Date(Date.now() + 3_600_000) })
      .where(eq(users.id, user.id));
    await expect(
      changeMyPassword({ id: user.id, role: "member", mustChangePassword: true }, { currentPassword: long, newPassword: long }),
    ).rejects.toMatchObject({ status: 422, code: "password_reused" });
  });

  it("limits wrong current-password attempts to 5 per 15 minutes", async () => {
    const user = await createUser("member");
    for (let i = 0; i < STEP_UP_MAX_ATTEMPTS; i++) {
      await expect(
        changeMyPassword({ id: user.id, role: "member" }, { currentPassword: "wrong-password", newPassword: "whatever-new-pass" }),
      ).rejects.toMatchObject({ status: 403 });
    }
    await expect(
      changeMyPassword({ id: user.id, role: "member" }, { currentPassword: PASSWORD, newPassword: "whatever-new-pass" }),
    ).rejects.toMatchObject({ status: 429, code: "too_many_attempts" });
  });
});

describe("page guards", () => {
  const digest = async (p: Promise<unknown>) => {
    try {
      await p;
      return "no redirect";
    } catch (error) {
      return String((error as { digest?: string }).digest);
    }
  };

  it("send a temporary-password session to /account/password, except on that page", async () => {
    const { requirePageUser } = await import("@/server/auth/page-guard");
    const user = await createUser("member");
    await signInPendingPasswordChange(user);
    expect(await digest(requirePageUser())).toContain("/account/password");
    await expect(requirePageUser({ allowPendingPasswordChange: true })).resolves.toMatchObject({ id: user.id });
  });

  it("requirePageRole: signed out → /login, another role → 404, the role → the user", async () => {
    const { requirePageRole } = await import("@/server/auth/page-guard");
    expect(await digest(requirePageRole("staff", "admin"))).toContain("/login");
    await signIn(await createUser("member"));
    expect(await digest(requirePageRole("staff", "admin"))).toContain("404");
    const staff = await createUser("staff");
    await signIn(staff);
    await expect(requirePageRole("staff", "admin")).resolves.toMatchObject({ id: staff.id });
  });
});

describe("own profile", () => {
  it("returns only the caller's public fields, never the hash or password flags", async () => {
    const me = await createUser("member");
    await createUser("member");
    const profile = await getMyProfile({ id: me.id, role: me.role });
    expect(Object.keys(profile).sort()).toEqual(["email", "id", "name", "phone", "role"]);
    expect(profile.id).toBe(me.id);
  });

  it("a session for a user that no longer exists is 401", async () => {
    await expect(getMyProfile({ id: "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f", role: "member" })).rejects.toMatchObject({ status: 401 });
  });
});
