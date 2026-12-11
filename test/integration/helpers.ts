import { sql } from "drizzle-orm";
import { db } from "@/db";
import { gymClasses, memberships, users, type ClassType, type Role } from "@/db/schema";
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
  await db.execute(sql`TRUNCATE TABLE idempotency_keys, bookings, gym_classes, memberships, users CASCADE`);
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
