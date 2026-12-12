import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { changePasswordAction, signOutAction } from "@/app/account/actions";
import { logoutAction } from "@/app/login/actions";
import { db } from "@/db";
import { users } from "@/db/schema";
import { SESSION_COOKIE } from "@/server/auth/cookie";
import { verifyPassword } from "@/server/auth/password";
import { readSession } from "@/server/auth/session-store";
import { redis } from "@/server/redis";
import { createUser, jsonRequest, PASSWORD, signIn } from "./helpers";
import { cookieStore } from "./request-cookies";

// Signing out must always clear this browser's cookie, even when Redis (the session store) is down: the user
// asked to leave, and a stuck cookie on a shared front-desk computer is worse than a session left to idle out.

afterEach(() => vi.restoreAllMocks());

async function signedInWithRedisDown() {
  await signIn(await createUser("member"));
  vi.spyOn(redis, "get").mockRejectedValue(new Error("redis down"));
  return vi.spyOn(console, "error").mockImplementation(() => {});
}

describe("signing out while Redis is down", () => {
  it("the account page action clears the cookie, goes to /login and logs the failure", async () => {
    const error = await signedInWithRedisDown();
    await expect(signOutAction()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;.*\/login/) });
    expect(cookieStore().get(SESSION_COOKIE)?.value).toBe("");
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/logout/), expect.any(Object));
  });

  it("the login page action clears the cookie and reports signed out", async () => {
    await signedInWithRedisDown();
    expect(await logoutAction()).toMatchObject({ status: "signed-out" });
    expect(cookieStore().get(SESSION_COOKIE)?.value).toBe("");
  });

  it("the logout endpoint answers 200 and expires the cookie", async () => {
    await signedInWithRedisDown();
    const res = await logoutPOST(jsonRequest("POST", "/api/auth/logout"), undefined);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/Max-Age=0/i);
  });
});

describe("changePasswordAction", () => {
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  const hashOf = async (id: string) => (await db.select({ h: users.passwordHash }).from(users).where(eq(users.id, id)))[0].h;

  it("mismatched confirmation changes nothing", async () => {
    const coach = await createUser("coach");
    await signIn(coach);
    const result = await changePasswordAction({ status: "idle" }, form({ currentPassword: PASSWORD, newPassword: "a-brand-new-password", confirmPassword: "a-different-password" }));
    expect(result).toMatchObject({ status: "error", code: "mismatch" });
    expect(await verifyPassword(await hashOf(coach.id), PASSWORD)).toBe(true);
  });

  it("success sets a fresh session cookie, ends the old session and continues to the role's home", async () => {
    const coach = await createUser("coach");
    const old = await signIn(coach);
    await expect(
      changePasswordAction({ status: "idle" }, form({ currentPassword: PASSWORD, newPassword: "a-brand-new-password", confirmPassword: "a-brand-new-password" })),
    ).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;.*\/coach/) });
    const fresh = cookieStore().get(SESSION_COOKIE)?.value;
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(old);
    expect(await readSession(fresh!)).toEqual({ id: coach.id, role: "coach" });
    expect(await readSession(old)).toBeNull();
  });

  it("if the new session can't be created after the password changed, it says so and asks to sign in with the new password", async () => {
    const coach = await createUser("coach");
    await signIn(coach);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const realMulti = redis.multi.bind(redis);
    // Fail only the pipeline that creates a session (SET app:session:*), i.e. after the password update.
    vi.spyOn(redis, "multi").mockImplementation(((...args: Parameters<typeof redis.multi>) => {
      const pipeline = realMulti(...args);
      let createsSession = false;
      const realSet = pipeline.set.bind(pipeline);
      pipeline.set = ((key: string, ...rest: unknown[]) => {
        if (key.startsWith("app:session:")) createsSession = true;
        return (realSet as (...a: unknown[]) => typeof pipeline)(key, ...rest);
      }) as typeof pipeline.set;
      const realExec = pipeline.exec.bind(pipeline);
      pipeline.exec = (() => (createsSession ? Promise.reject(new Error("redis down")) : realExec())) as typeof pipeline.exec;
      return pipeline;
    }) as typeof redis.multi);

    const result = await changePasswordAction({ status: "idle" }, form({ currentPassword: PASSWORD, newPassword: "a-brand-new-password", confirmPassword: "a-brand-new-password" }));
    expect(result.status).toBe("error");
    expect(result.message).toMatch(/password was changed/i);
    expect(result.message).toMatch(/sign in/i);
    expect(result.message).not.toMatch(/try again/i);
    expect(await verifyPassword(await hashOf(coach.id), "a-brand-new-password")).toBe(true);
  });
});
