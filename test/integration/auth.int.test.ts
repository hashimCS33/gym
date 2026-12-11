import { describe, expect, it } from "vitest";
import { POST as passwordPOST } from "@/app/api/account/password/route";
import { PATCH as rolePATCH } from "@/app/api/admin/users/[id]/role/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { GET as bookingsGET } from "@/app/api/bookings/route";
import { SESSION_COOKIE } from "@/server/auth/cookie";
import { LOGIN_MAX_ATTEMPTS, LOGIN_MAX_ATTEMPTS_PER_EMAIL } from "@/server/auth/rate-limit";
import { readSession } from "@/server/auth/session-store";
import { hashToken } from "@/server/auth/tokens";
import { redis } from "@/server/redis";
import { createUser, idCtx, jsonRequest, PASSWORD, signIn } from "./helpers";
import { requestCookies } from "./request-cookies";

const login = (email: string, password = PASSWORD, headers: Record<string, string> = {}) =>
  loginPOST(jsonRequest("POST", "/api/auth/login", { email, password }, { "x-forwarded-for": "203.0.113.7", ...headers }), undefined);

function sessionSetCookie(res: Response): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
}

function tokenFrom(res: Response): string {
  const cookie = sessionSetCookie(res);
  if (!cookie) throw new Error("no session cookie set");
  return decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1).split(";")[0]);
}

describe("login", () => {
  it("succeeds, sets a hardened __Host- cookie and stores only the token hash in Redis", async () => {
    const user = await createUser("member");
    const res = await login(user.email);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { id: user.id, role: "member" } });

    const cookie = sessionSetCookie(res)!;
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*Secure/i);
    expect(cookie).toMatch(/;\s*SameSite=lax/i);
    expect(cookie).toMatch(/;\s*Path=\//i);
    expect(cookie).toMatch(/;\s*Max-Age=2592000/i);
    expect(cookie).not.toMatch(/Domain=/i);

    const token = tokenFrom(res);
    expect(await readSession(token)).toEqual({ id: user.id, role: "member" });
    expect(await redis.exists(`app:session:${hashToken(token)}`)).toBe(1);
    expect(await redis.keys(`*${token}*`)).toEqual([]);
    expect(await redis.ttl(`app:session:${hashToken(token)}`)).toBeGreaterThan(6 * 24 * 3600);
  });

  it("is case-insensitive on email", async () => {
    const user = await createUser("member");
    expect((await login(user.email.toUpperCase())).status).toBe(200);
  });

  it("returns the same generic 401 for a wrong password and an unknown email", async () => {
    const user = await createUser("member");
    const wrong = await login(user.email, "wrong-password");
    const unknown = await login("nobody@test.local");
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_credentials" });
      expect(sessionSetCookie(res)).toBeUndefined();
    }
  });

  it("issues a new token on every login and drops the browser's previous session (no fixation)", async () => {
    const user = await createUser("member");
    const first = tokenFrom(await login(user.email));
    requestCookies.set(SESSION_COOKIE, first);
    const second = tokenFrom(await login(user.email));
    expect(second).not.toBe(first);
    expect(await readSession(first)).toBeNull();
    expect(await readSession(second)).not.toBeNull();
  });

  it("rejects unknown body keys with 400", async () => {
    const res = await loginPOST(
      jsonRequest("POST", "/api/auth/login", { email: "a@test.local", password: "x", role: "admin" }),
      undefined,
    );
    expect(res.status).toBe(400);
  });

  it("rejects cross-site requests (CSRF)", async () => {
    const user = await createUser("member");
    expect((await login(user.email, PASSWORD, { origin: "https://evil.example" })).status).toBe(403);
    expect((await login(user.email, PASSWORD, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });
});

describe("login rate limit", () => {
  it(`returns 429 after ${LOGIN_MAX_ATTEMPTS} attempts per IP+email, even with the right password`, async () => {
    const user = await createUser("member");
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
      expect((await login(user.email, "wrong-password")).status).toBe(401);
    }
    const blocked = await login(user.email);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

    // Different IP is a different bucket.
    expect((await login(user.email, PASSWORD, { "x-forwarded-for": "198.51.100.9" })).status).toBe(200);
  });

  it(`caps attempts per email at ${LOGIN_MAX_ATTEMPTS_PER_EMAIL} even when the IP rotates (regression: XFF spoofing)`, async () => {
    const user = await createUser("member");
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS_PER_EMAIL; i++) {
      const res = await login(user.email, "wrong-password", { "x-forwarded-for": `198.51.100.${i + 1}` });
      expect(res.status).toBe(401);
    }
    const res = await login(user.email, PASSWORD, { "x-forwarded-for": "192.0.2.200" });
    expect(res.status).toBe(429);
  });

  it("ignores forged leftmost X-Forwarded-For entries when bucketing (regression)", async () => {
    const user = await createUser("member");
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
      const forged = { "x-forwarded-for": `10.0.0.${i}, 203.0.113.7` };
      expect((await login(user.email, "wrong-password", forged)).status).toBe(401);
    }
    expect((await login(user.email, PASSWORD, { "x-forwarded-for": "10.9.9.9, 203.0.113.7" })).status).toBe(429);
  });
});

describe("logout", () => {
  it("deletes the Redis session and clears the cookie; the token stops working", async () => {
    const user = await createUser("member");
    const token = await signIn(user);
    expect((await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined)).status).toBe(200);

    const res = await logoutPOST(jsonRequest("POST", "/api/auth/logout"), undefined);
    expect(res.status).toBe(200);
    expect(sessionSetCookie(res)).toMatch(/Max-Age=0/i);
    expect(await readSession(token)).toBeNull();
    expect((await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined)).status).toBe(401);
  });

  it("is a no-op without a session", async () => {
    expect((await logoutPOST(jsonRequest("POST", "/api/auth/logout"), undefined)).status).toBe(200);
  });
});

describe("session guard", () => {
  it("returns 401 without a cookie or with a malformed/unknown token", async () => {
    expect((await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined)).status).toBe(401);
    requestCookies.set(SESSION_COOKIE, "garbage");
    expect((await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined)).status).toBe(401);
    requestCookies.set(SESSION_COOKIE, "A".repeat(43));
    expect((await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined)).status).toBe(401);
  });
});

describe("password change", () => {
  const change = (body: unknown) => passwordPOST(jsonRequest("POST", "/api/account/password", body), undefined);

  it("revokes all of the user's sessions and issues a fresh one", async () => {
    const user = await createUser("member");
    const otherDevice = await signIn(user);
    const thisDevice = await signIn(user);

    const res = await change({ currentPassword: PASSWORD, newPassword: "a-brand-new-password" });
    expect(res.status).toBe(200);
    expect(await readSession(otherDevice)).toBeNull();
    expect(await readSession(thisDevice)).toBeNull();
    expect(await readSession(tokenFrom(res))).toEqual({ id: user.id, role: "member" });

    expect((await login(user.email)).status).toBe(401);
    expect((await login(user.email, "a-brand-new-password")).status).toBe(200);
  });

  it("rejects a wrong current password (403) and keeps sessions", async () => {
    const user = await createUser("member");
    const token = await signIn(user);
    expect((await change({ currentPassword: "nope", newPassword: "a-brand-new-password" })).status).toBe(403);
    expect(await readSession(token)).not.toBeNull();
  });

  it("returns 401 when unauthenticated", async () => {
    expect((await change({ currentPassword: PASSWORD, newPassword: "a-brand-new-password" })).status).toBe(401);
  });
});

describe("role change (admin)", () => {
  const setRole = (id: string, role: string) =>
    rolePATCH(jsonRequest("PATCH", `/api/admin/users/${id}/role`, { role }), idCtx(id));

  it("updates the role and revokes all of the target's sessions", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    const memberToken = await signIn(member);
    await signIn(admin);

    const res = await setRole(member.id, "coach");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { id: member.id, role: "coach" } });
    expect(await readSession(memberToken)).toBeNull();
  });

  it("forbids members (403), unauthenticated callers (401) and self-demotion (409)", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");

    expect((await setRole(member.id, "admin")).status).toBe(401);
    await signIn(member);
    expect((await setRole(member.id, "admin")).status).toBe(403);
    await signIn(admin);
    expect((await setRole(admin.id, "member")).status).toBe(409);
  });

  it("returns 404 for unknown users", async () => {
    await signIn(await createUser("admin"));
    expect((await setRole("3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f", "coach")).status).toBe(404);
  });
});
