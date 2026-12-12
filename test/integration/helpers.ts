import { eq, sql } from "drizzle-orm";
import { vi } from "vitest";
import { db } from "@/db";
import { bookings, gymClasses, membershipPlans, memberships, users, type ClassType, type Role } from "@/db/schema";
import { getEnv } from "@/env";
import { SESSION_COOKIE } from "@/server/auth/cookie";
import { hashPassword } from "@/server/auth/password";
import { createSession } from "@/server/auth/session-store";
import { redis } from "@/server/redis";
import { requestCookies } from "./request-cookies";

export const PASSWORD = "correct-horse-battery";
const DAY = 24 * 60 * 60 * 1000;

/** Wipes all tables and the test Redis DB. Re-checks the target as defence in depth. */
export async function resetState() {
  const env = getEnv();
  if (env.NODE_ENV !== "test" || !new URL(env.DATABASE_URL).pathname.endsWith("_test")) {
    throw new Error("Refusing to reset a non-test database.");
  }
  await db.execute(sql`TRUNCATE TABLE audit_events, check_ins, idempotency_keys, bookings, gym_classes, memberships, membership_plans, users CASCADE`);
  await redis.flushdb();
}

let passwordHash: Promise<string> | undefined;
let counter = 0;

export async function createUser(role: Role = "member", overrides: { email?: string } = {}) {
  passwordHash ??= hashPassword(PASSWORD);
  counter += 1;
  const [user] = await db
    .insert(users)
    .values({
      email: overrides.email ?? `${role}${counter}@test.local`,
      name: `${role} ${counter}`,
      role,
      passwordHash: await passwordHash,
    })
    .returning({ id: users.id, email: users.email, role: users.role });
  return user;
}

export async function createActiveMembership(userId: string) {
  const now = Date.now();
  const [row] = await db
    .insert(memberships)
    .values({ userId, plan: "monthly", status: "active", startsAt: new Date(now - DAY), endsAt: new Date(now + 30 * DAY) })
    .returning({ id: memberships.id });
  return row;
}

export async function createClass(
  coachId: string,
  opts: { capacity?: number; startsInMs?: number; type?: ClassType; room?: string } = {},
) {
  const startsAt = new Date(Date.now() + (opts.startsInMs ?? DAY));
  const [row] = await db
    .insert(gymClasses)
    .values({
      title: "Test class",
      coachId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60 * 1000),
      capacity: opts.capacity ?? 10,
      type: opts.type,
      room: opts.room,
    })
    .returning({ id: gymClasses.id });
  return row;
}

/** Creates a real Redis session and makes it the current request's cookie. */
export async function signIn(user: { id: string; role: Role }) {
  const token = await createSession({ id: user.id, role: user.role });
  requestCookies.set(SESSION_COOKIE, token);
  return token;
}

export function signOutLocally() {
  requestCookies.clear();
}

export function jsonRequest(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", host: "localhost", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

export const newKey = () => crypto.randomUUID();

/** Gives a user a staff-issued temporary password (flagged, expiring). Returns the plaintext. */
export async function giveTemporaryPassword(userId: string, { expiresInMs = 72 * 60 * 60 * 1000 } = {}) {
  const temporary = "TEMPPASSWORD2345";
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(temporary),
      mustChangePassword: true,
      passwordExpiresAt: new Date(Date.now() + expiresInMs),
    })
    .where(eq(users.id, userId));
  return temporary;
}

/** Creates a flagged (password-change-only) session and makes it the request's cookie. */
export async function signInPendingPasswordChange(user: { id: string; role: Role }, expiresAt = new Date(Date.now() + 60 * 60 * 1000)) {
  const token = await createSession({ id: user.id, role: user.role, mustChangePassword: true }, { expiresAt });
  requestCookies.set(SESSION_COOKIE, token);
  return token;
}

export async function createPlanRow(overrides: Partial<{ code: string; name: string; durationDays: number; priceCents: number; isActive: boolean }> = {}) {
  counter += 1;
  const [row] = await db
    .insert(membershipPlans)
    .values({
      code: overrides.code ?? `plan-${counter}`,
      name: overrides.name ?? "Monthly",
      durationDays: overrides.durationDays ?? 30,
      priceCents: overrides.priceCents ?? 4900,
      isActive: overrides.isActive ?? true,
    })
    .returning({ id: membershipPlans.id, code: membershipPlans.code, durationDays: membershipPlans.durationDays });
  return row;
}

/** A booking straight in the table (no lock, no membership check): test setup only. */
export async function insertBooking(userId: string, classId: string) {
  const [row] = await db.insert(bookings).values({ userId, classId }).returning({ id: bookings.id });
  return row;
}

/**
 * Simulates Redis failing during "revoke all sessions" of one user: the nth lookups of that user's session set
 * (counted from 1, in call order) reject; everything else hits real Redis. Restore with `mockRestore()`.
 */
export function failSessionRevokes(userId: string, failOn: (nth: number) => boolean) {
  const original = redis.smembers.bind(redis);
  let calls = 0;
  const fake = (key: string) => {
    if (key === `app:user-sessions:${userId}`) {
      calls += 1;
      if (failOn(calls)) return Promise.reject(new Error("redis down"));
    }
    return original(key);
  };
  return vi.spyOn(redis, "smembers").mockImplementation(fake as unknown as typeof redis.smembers);
}
