import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { PATCH as rolePATCH } from "@/app/api/admin/users/[id]/role/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as cancelPOST } from "@/app/api/bookings/[id]/cancel/route";
import { db } from "@/db";
import { bookings, gymClasses, users, type Role } from "@/db/schema";
import { DEVICE_COOKIE } from "@/server/auth/device";
import { LOGIN_MAX_ATTEMPTS, LOGIN_MAX_ATTEMPTS_PER_EMAIL } from "@/server/auth/rate-limit";
import { STEP_UP_MAX_ATTEMPTS } from "@/server/auth/step-up";
import { bookClass, cancelMyBooking } from "@/server/data/bookings";
import { createClass as createClassData } from "@/server/data/classes";
import { changeMyPassword, setUserRole } from "@/server/data/users";
import { AppError } from "@/server/errors";
import { redis } from "@/server/redis";
import { createActiveMembership, createClass, createUser, idCtx, jsonRequest, newKey, PASSWORD, signIn } from "./helpers";
import { requestCookies } from "./request-cookies";

const HOUR = 60 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const asSession = (u: { id: string; role: Role }) => ({ id: u.id, role: u.role });

const login = (email: string, password = PASSWORD, ip = "203.0.113.7") =>
  loginPOST(jsonRequest("POST", "/api/auth/login", { email, password }, { "x-forwarded-for": ip }), undefined);

function cookieFrom(res: Response, name: string): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
}

function deviceTokenFrom(res: Response): string {
  const cookie = cookieFrom(res, DEVICE_COOKIE);
  if (!cookie) throw new Error("no device cookie set");
  return decodeURIComponent(cookie.slice(DEVICE_COOKIE.length + 1).split(";")[0]);
}

/**
 * Burns the per-email budget from rotating IPs so only a trusted device can still sign in. Every attempt
 * counts (earlier successful logins in the test too), so the last ones may already be 429.
 */
async function exhaustPerEmailCap(email: string) {
  for (let i = 0; i < LOGIN_MAX_ATTEMPTS_PER_EMAIL; i++) {
    expect([401, 429]).toContain((await login(email, "wrong-password", `198.51.100.${i + 1}`)).status);
  }
}

describe("device cookie (per-email lockout mitigation)", () => {
  it("is set on successful login with hardened attributes; Redis stores only its hash", async () => {
    const user = await createUser("member");
    const res = await login(user.email);
    expect(res.status).toBe(200);

    const cookie = cookieFrom(res, DEVICE_COOKIE)!;
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*Secure/i);
    expect(cookie).toMatch(/;\s*SameSite=strict/i);
    expect(cookie).toMatch(/;\s*Path=\//i);
    expect(cookie).toMatch(/;\s*Max-Age=7776000/i);
    expect(cookie).not.toMatch(/Domain=/i);

    const token = deviceTokenFrom(res);
    expect(await redis.keys(`*${token}*`)).toEqual([]);
    expect(await redis.keys("app:login-device:*")).toHaveLength(1);
    expect(await redis.ttl((await redis.keys("app:login-device:*"))[0])).toBeGreaterThan(89 * 24 * 3600);
    expect(await redis.ttl(`app:login-devices:${user.id}`)).toBeGreaterThan(89 * 24 * 3600);
  });

  it("lets the account's own device sign in while the per-email cap is exhausted; others stay locked", async () => {
    const victim = await createUser("member");
    const other = await createUser("member");
    const victimDevice = deviceTokenFrom(await login(victim.email));
    const otherDevice = deviceTokenFrom(await login(other.email));

    await exhaustPerEmailCap(victim.email);

    // No cookie, another account's cookie, a forged cookie: still capped.
    expect((await login(victim.email, PASSWORD, "192.0.2.1")).status).toBe(429);
    requestCookies.set(DEVICE_COOKIE, otherDevice);
    expect((await login(victim.email, PASSWORD, "192.0.2.2")).status).toBe(429);
    requestCookies.set(DEVICE_COOKIE, "A".repeat(43));
    expect((await login(victim.email, PASSWORD, "192.0.2.3")).status).toBe(429);

    requestCookies.set(DEVICE_COOKIE, victimDevice);
    expect((await login(victim.email, PASSWORD, "192.0.2.4")).status).toBe(200);
  });

  it("still applies the per IP+email cap to trusted devices", async () => {
    const user = await createUser("member");
    requestCookies.set(DEVICE_COOKIE, deviceTokenFrom(await login(user.email)));
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
      expect((await login(user.email, "wrong-password")).status).toBe(401);
    }
    expect((await login(user.email)).status).toBe(429);
  });

  it("rotates on every login: the presented token stops being trusted", async () => {
    const user = await createUser("member");
    const first = deviceTokenFrom(await login(user.email));
    requestCookies.set(DEVICE_COOKIE, first);
    const second = deviceTokenFrom(await login(user.email));
    expect(second).not.toBe(first);

    await exhaustPerEmailCap(user.email);
    requestCookies.set(DEVICE_COOKIE, first);
    expect((await login(user.email, PASSWORD, "192.0.2.10")).status).toBe(429);
    requestCookies.set(DEVICE_COOKIE, second);
    expect((await login(user.email, PASSWORD, "192.0.2.11")).status).toBe(200);
  });

  it("is revoked by a password change", async () => {
    const user = await createUser("member");
    const device = deviceTokenFrom(await login(user.email));
    await changeMyPassword(asSession(user), { currentPassword: PASSWORD, newPassword: "a-brand-new-password" });

    await exhaustPerEmailCap(user.email);
    requestCookies.set(DEVICE_COOKIE, device);
    expect((await login(user.email, "a-brand-new-password", "192.0.2.20")).status).toBe(429);
    expect(await redis.exists(`app:login-devices:${user.id}`)).toBe(0);
  });
});

describe("cancelling a booking for a class that already started", () => {
  it("is 409 CLASS_STARTED for the member; admins (:any) can still cancel", async () => {
    const coach = await createUser("coach");
    const member = await createUser("member");
    const admin = await createUser("admin");
    await createActiveMembership(member.id);
    const { id: classId } = await createClass(coach.id);
    const booked = await bookClass(asSession(member), { classId, idempotencyKey: newKey() });
    if (!booked.ok) throw new Error("setup: booking failed");

    // The class starts: move it into the past (keeps ends_at > starts_at).
    await db
      .update(gymClasses)
      .set({ startsAt: new Date(Date.now() - HOUR), endsAt: new Date(Date.now() + HOUR) })
      .where(eq(gymClasses.id, classId));

    const cancel = (id: string) => cancelPOST(jsonRequest("POST", `/api/bookings/${id}/cancel`), idCtx(id));
    await signIn(member);
    const res = await cancel(booked.data.id);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "CLASS_STARTED" });

    await signIn(admin);
    expect((await cancel(booked.data.id)).status).toBe(200);
  });

  it("records who cancelled: an admin's correction is 'staff', the member's own cancellation is 'member'", async () => {
    const coach = await createUser("coach");
    const member = await createUser("member");
    const admin = await createUser("admin");
    await createActiveMembership(member.id);
    const book = async () => {
      const r = await bookClass(asSession(member), { classId: (await createClass(coach.id)).id, idempotencyKey: newKey() });
      if (!r.ok) throw new Error("setup: booking failed");
      return r.data.id;
    };
    const byAdmin = await book();
    const byMember = await book();
    expect((await cancelMyBooking(asSession(admin), { bookingId: byAdmin, idempotencyKey: newKey() })).ok).toBe(true);
    expect((await cancelMyBooking(asSession(member), { bookingId: byMember, idempotencyKey: newKey() })).ok).toBe(true);

    const source = async (id: string) => (await db.select({ s: bookings.cancellationSource }).from(bookings).where(eq(bookings.id, id)))[0].s;
    expect(await source(byAdmin)).toBe("staff");
    expect(await source(byMember)).toBe("member");
  });
});

describe("role changes involving admin (step-up)", () => {
  const setRole = (id: string, body: unknown) =>
    rolePATCH(jsonRequest("PATCH", `/api/admin/users/${id}/role`, body), idCtx(id));
  const roleOf = async (id: string) =>
    (await db.select({ role: users.role }).from(users).where(eq(users.id, id)))[0].role;

  it("promoting to admin needs the acting admin's current password", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    await signIn(admin);

    const missing = await setRole(member.id, { role: "admin" });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toEqual({ error: "reauth_required" });
    expect((await setRole(member.id, { role: "admin", currentPassword: "wrong-password" })).status).toBe(403);
    expect(await roleOf(member.id)).toBe("member");

    const res = await setRole(member.id, { role: "admin", currentPassword: PASSWORD });
    expect(res.status).toBe(200);
    expect(await roleOf(member.id)).toBe("admin");
  });

  it("demoting another admin needs the password too", async () => {
    const admin = await createUser("admin");
    const other = await createUser("admin");
    await signIn(admin);
    expect((await setRole(other.id, { role: "member" })).status).toBe(403);
    expect((await setRole(other.id, { role: "member", currentPassword: PASSWORD })).status).toBe(200);
  });

  it("rate-limits step-up attempts", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    await signIn(admin);
    for (let i = 0; i < STEP_UP_MAX_ATTEMPTS; i++) {
      expect((await setRole(member.id, { role: "admin", currentPassword: "wrong-password" })).status).toBe(403);
    }
    const blocked = await setRole(member.id, { role: "admin", currentPassword: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await redis.ttl(`app:ratelimit-stepup:${admin.id}`)).toBeGreaterThan(0);
  });

  it("rejects unknown body keys (strict)", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    await signIn(admin);
    expect((await setRole(member.id, { role: "coach", userId: admin.id })).status).toBe(400);
  });

  it("two admins demoting each other at once: exactly one wins, an admin always remains", async () => {
    for (let round = 0; round < 5; round++) {
      const a = await createUser("admin");
      const b = await createUser("admin");
      const results = await Promise.allSettled([
        setUserRole(asSession(a), b.id, { role: "member", currentPassword: PASSWORD }),
        setUserRole(asSession(b), a.id, { role: "member", currentPassword: PASSWORD }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toBeInstanceOf(AppError);
      expect((rejected.reason as AppError).status).toBe(403);
      const [{ admins }] = await db
        .select({ admins: sql<number>`count(*)::int` })
        .from(users)
        .where(sql`${users.id} in (${a.id}, ${b.id}) and ${users.role} = 'admin'`);
      expect(admins).toBe(1);
    }
  });
});

describe("coach demotion", () => {
  it("is blocked while the coach has upcoming classes; allowed once they have none", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    const { id: classId } = await createClass(coach.id);
    await signIn(admin);
    const setRole = (role: string) =>
      rolePATCH(jsonRequest("PATCH", `/api/admin/users/${coach.id}/role`, { role }), idCtx(coach.id));

    const blocked = await setRole("member");
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({ error: "coach_has_upcoming_classes" });

    await db
      .update(gymClasses)
      .set({ startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - 2 * HOUR) })
      .where(eq(gymClasses.id, classId));
    expect((await setRole("member")).status).toBe(200);
  });

  it("createClass waits for an in-flight role change of the coach and then sees it (no class for a non-coach)", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));

    // Simulates setUserRole's transaction: coach row locked, role changed, not yet committed.
    const roleChange = db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, coach.id)).for("no key update");
      await tx.update(users).set({ role: "member" }).where(eq(users.id, coach.id));
      locked();
      await held;
    });
    await isLocked;

    const startsAt = new Date(Date.now() + 24 * HOUR);
    const create = createClassData(asSession(admin), {
      title: "Race",
      coachId: coach.id,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + HOUR).toISOString(),
      capacity: 5,
    });
    const settled = create.then(
      () => "settled",
      () => "settled",
    );
    expect(await Promise.race([settled, sleep(300).then(() => "waiting")])).toBe("waiting");

    release();
    await roleChange;
    await expect(create).rejects.toMatchObject({ status: 422, code: "invalid_coach" });
    expect(await db.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.coachId, coach.id))).toEqual([]);
  });
});
