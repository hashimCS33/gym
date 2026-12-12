import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { db } from "@/db";
import { auditEvents, bookings, idempotencyKeys, memberships, users } from "@/db/schema";
import type { OpsResult } from "@/lib/ops-result";
import { createSession, readSession } from "@/server/auth/session-store";
import { login } from "@/server/auth/service";
import {
  createAccount,
  deactivateMember,
  getMemberDetail,
  listMembers,
  reactivateMember,
  reissueTemporaryPassword,
  updateMember,
} from "@/server/data/members";
import { listMemberHistory } from "@/server/data/audit";
import { redis } from "@/server/redis";
import { createActiveMembership, createClass, createUser, insertBooking, jsonRequest, newKey, PASSWORD } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });

function data<T>(r: OpsResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}`);
  return r.data;
}

const loginRes = (email: string, password: string) =>
  loginPOST(jsonRequest("POST", "/api/auth/login", { email, password }, { "x-forwarded-for": "203.0.113.20" }), undefined);

describe("creating accounts", () => {
  it("the desk creates a member with a one-time temporary password the member must change", async () => {
    const staff = await createUser("staff");
    const created = data(await createAccount(as(staff), { name: "Nina New", email: "Nina@Example.com", idempotencyKey: newKey() }));
    expect(created.account).toMatchObject({ name: "Nina New", email: "Nina@Example.com", role: "member" });
    expect(created.temporaryPassword).toMatch(/^[A-HJKMNP-Z2-9]{16}$/);
    expect(new Date(created.expiresAt).getTime() - Date.now()).toBeGreaterThan(71 * 60 * 60 * 1000);

    const res = await loginRes("nina@example.com", created.temporaryPassword!);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: { mustChangePassword: true } });

    const [event] = await db.select().from(auditEvents);
    expect(event).toMatchObject({ actorId: staff.id, action: "account.created", targetId: created.account.id, metadata: { role: "member" } });
  });

  it("never stores the temporary password: replays are redacted and no table contains it", async () => {
    const staff = await createUser("staff");
    const key = newKey();
    const input = { name: "Pia Private", email: "pia@example.com", idempotencyKey: key };
    const first = data(await createAccount(as(staff), input));
    const replay = data(await createAccount(as(staff), input));

    expect(replay.account).toEqual(first.account);
    expect(replay.temporaryPassword).toBeNull();
    expect(replay.passwordRedacted).toBe(true);

    const secret = first.temporaryPassword!;
    for (const table of [idempotencyKeys, auditEvents, users]) {
      const rows = await db.select().from(table);
      expect(JSON.stringify(rows)).not.toContain(secret);
    }
    const [{ n }] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from idempotency_keys where response_body::text like ${`%${secret}%`}`,
    );
    expect(n).toBe(0);
  });

  it("never logs the temporary password", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      const staff = await createUser("staff");
      const created = data(await createAccount(as(staff), { name: "Lo Gless", email: "logless@example.com", idempotencyKey: newKey() }));
      const reissued = data(await reissueTemporaryPassword(as(staff), created.account.id, {}));
      const logged = JSON.stringify(spies.map((s) => s.mock.calls));
      expect(logged).not.toContain(created.temporaryPassword);
      expect(logged).not.toContain(reissued.temporaryPassword);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("a duplicate email (any case) is EMAIL_TAKEN", async () => {
    const staff = await createUser("staff");
    data(await createAccount(as(staff), { name: "A", email: "dup@example.com", idempotencyKey: newKey() }));
    expect(await createAccount(as(staff), { name: "B", email: "DUP@example.com", idempotencyKey: newKey() })).toMatchObject({
      ok: false,
      code: "EMAIL_TAKEN",
    });
  });

  it("only admins choose a role (member, coach or staff); staff can create members only", async () => {
    const admin = await createUser("admin");
    const staff = await createUser("staff");
    const coach = data(await createAccount(as(admin), { name: "C", email: "c@example.com", role: "coach", idempotencyKey: newKey() }));
    expect(coach.account.role).toBe("coach");
    const desk = data(await createAccount(as(admin), { name: "S", email: "s@example.com", role: "staff", idempotencyKey: newKey() }));
    expect(desk.account.role).toBe("staff");

    await expect(createAccount(as(admin), { name: "X", email: "x@example.com", role: "admin", idempotencyKey: newKey() })).rejects.toMatchObject({ name: "ZodError" });
    await expect(createAccount(as(staff), { name: "Y", email: "y@example.com", role: "coach", idempotencyKey: newKey() })).rejects.toMatchObject({ status: 403 });
    expect(data(await createAccount(as(staff), { name: "Z", email: "z@example.com", role: "member", idempotencyKey: newKey() })).account.role).toBe("member");
  });

  it("strict input: passwords, ids, flags are refused; phone must be E.164", async () => {
    const staff = await createUser("staff");
    for (const extra of [{ password: "x" }, { id: crypto.randomUUID() }, { mustChangePassword: false }, { phone: "0612345678" }, { phone: "+1 555" }]) {
      await expect(createAccount(as(staff), { name: "Q", email: "q@example.com", idempotencyKey: newKey(), ...extra })).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(data(await createAccount(as(staff), { name: "Q", email: "q@example.com", phone: "+31612345678", idempotencyKey: newKey() })).account).toMatchObject({ phone: "+31612345678" });
  });

  it("members and coaches cannot create accounts", async () => {
    for (const role of ["member", "coach"] as const) {
      await expect(createAccount(as(await createUser(role)), { name: "N", email: `${role}-new@example.com`, idempotencyKey: newKey() })).rejects.toMatchObject({ status: 403 });
    }
  });
});

describe("member directory", () => {
  it("staff see members only; admins also see coaches and staff, never admins", async () => {
    const staff = await createUser("staff");
    const admin = await createUser("admin");
    const m = await createUser("member");
    const coach = await createUser("coach");

    const forStaff = await listMembers(as(staff), {});
    expect(forStaff.items.map((i) => i.id)).toEqual([m.id]);
    const forAdmin = (await listMembers(as(admin), {})).items.map((i) => i.id).sort();
    expect(forAdmin).toEqual([m.id, coach.id, staff.id].sort());
  });

  it("searches name, email and phone by prefix; LIKE wildcards in the query are literal", async () => {
    const staff = await createUser("staff");
    const a = await createUser("member", { email: "ana_100@example.com" });
    const b = await createUser("member", { email: "anax100@example.com" });
    await db.update(users).set({ name: "Zed Zebra", phone: "+15550001111" }).where(eq(users.id, b.id));

    expect((await listMembers(as(staff), { q: "ana_" })).items.map((i) => i.id)).toEqual([a.id]);
    expect((await listMembers(as(staff), { q: "zed" })).items.map((i) => i.id)).toEqual([b.id]);
    expect((await listMembers(as(staff), { q: "+1555" })).items.map((i) => i.id)).toEqual([b.id]);
    expect((await listMembers(as(staff), { q: "%" })).items).toEqual([]);
    expect((await listMembers(as(staff), { q: "\\" })).items).toEqual([]);
  });

  it("pages with a cursor, 50 at a time", async () => {
    const staff = await createUser("staff");
    await Promise.all(Array.from({ length: 55 }, () => createUser("member")));
    const first = await listMembers(as(staff), {});
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await listMembers(as(staff), { cursor: first.nextCursor });
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(55);
  });

  it("shows the current membership and filters by status", async () => {
    const staff = await createUser("staff");
    const active = await createUser("member");
    const none = await createUser("member");
    await createActiveMembership(active.id);
    const all = await listMembers(as(staff), {});
    expect(all.items.find((i) => i.id === active.id)?.membership).toMatchObject({ status: "active" });
    expect(all.items.find((i) => i.id === none.id)?.membership).toBeNull();
    expect((await listMembers(as(staff), { status: "active" })).items.map((i) => i.id)).toEqual([active.id]);
    expect((await listMembers(as(staff), { status: "no_membership" })).items.map((i) => i.id)).toEqual([none.id]);
  });

  it("members and coaches cannot list members", async () => {
    for (const role of ["member", "coach"] as const) {
      await expect(listMembers(as(await createUser(role)), {})).rejects.toMatchObject({ status: 403 });
    }
  });
});

describe("member detail and profile", () => {
  it("staff see a member's profile, memberships and recent bookings; never the password hash", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const coach = await createUser("coach");
    await createActiveMembership(m.id);
    const c = await createClass(coach.id);
    await insertBooking(m.id, c.id);

    const detail = await getMemberDetail(as(staff), m.id);
    expect(detail.member).toMatchObject({ id: m.id, email: m.email, role: "member", temporaryPassword: "none" });
    expect(detail.current).toMatchObject({ status: "active" });
    expect(detail.bookings).toHaveLength(1);
    expect(detail.upcomingBookings).toBe(1);
    expect(JSON.stringify(detail)).not.toMatch(/argon2|passwordHash/);
  });

  it("an admin cannot read or change another admin's account (404), and nothing is touched", async () => {
    const admin = await createUser("admin");
    const other = await createUser("admin");
    const token = await createSession({ id: other.id, role: "admin" });
    await expect(getMemberDetail(as(admin), other.id)).rejects.toMatchObject({ status: 404 });
    await expect(listMemberHistory(as(admin), other.id)).rejects.toMatchObject({ status: 404 });
    await expect(updateMember(as(admin), other.id, { name: "Taken Over", email: "attacker@example.com" })).rejects.toMatchObject({ status: 404 });
    await expect(reissueTemporaryPassword(as(admin), other.id, { currentPassword: PASSWORD })).rejects.toMatchObject({ status: 404 });
    await expect(reactivateMember(as(admin), other.id)).rejects.toMatchObject({ status: 404 });

    const [row] = await db.select({ email: users.email, mustChangePassword: users.mustChangePassword }).from(users).where(eq(users.id, other.id));
    expect(row).toEqual({ email: other.email, mustChangePassword: false });
    expect(await readSession(token)).not.toBeNull();
  });

  it("members and coaches cannot read or edit member records (403)", async () => {
    const m = await createUser("member");
    for (const role of ["member", "coach"] as const) {
      const u = as(await createUser(role));
      await expect(getMemberDetail(u, m.id)).rejects.toMatchObject({ status: 403 });
      await expect(updateMember(u, m.id, { name: "X", email: "x@example.com" })).rejects.toMatchObject({ status: 403 });
    }
  });

  it("staff on a coach, staff or admin record, or an unknown id, get 404", async () => {
    const staff = await createUser("staff");
    for (const target of [(await createUser("coach")).id, (await createUser("admin")).id, (await createUser("staff")).id, crypto.randomUUID(), "x"]) {
      await expect(getMemberDetail(as(staff), target)).rejects.toMatchObject({ status: 404 });
      await expect(updateMember(as(staff), target, { name: "X", email: "x@example.com" })).rejects.toMatchObject({ status: 404 });
      await expect(reissueTemporaryPassword(as(staff), target, {})).rejects.toMatchObject({ status: 404 });
    }
  });

  it("an email change revokes the member's sessions; a taken email is 409", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const other = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });

    await expect(updateMember(as(staff), m.id, { name: "M", email: other.email.toUpperCase() })).rejects.toMatchObject({ status: 409, code: "email_taken" });
    expect(await readSession(token)).not.toBeNull();

    const updated = await updateMember(as(staff), m.id, { name: "Renamed", email: "renamed@example.com", phone: "+15551234567" });
    expect(updated).toMatchObject({ name: "Renamed", email: "renamed@example.com", phone: "+15551234567" });
    expect(await readSession(token)).toBeNull();
    const [event] = await db.select().from(auditEvents).where(eq(auditEvents.action, "member.updated"));
    expect(event.metadata).toEqual({ fields: ["name", "email", "phone"] });
  });

  it("a name-only change keeps sessions", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    await updateMember(as(staff), m.id, { name: "Just Name", email: m.email });
    expect(await readSession(token)).not.toBeNull();
  });
});

describe("reissuing a temporary password", () => {
  it("invalidates the old password and every session; audited without the password", async () => {
    const staff = await createUser("staff");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    const result = data(await reissueTemporaryPassword(as(staff), m.id, {}));

    expect(await readSession(token)).toBeNull();
    await expect(login({ email: m.email, password: PASSWORD }, "203.0.113.30")).rejects.toMatchObject({ status: 401 });
    expect((await loginRes(m.email, result.temporaryPassword)).status).toBe(200);
    const events = await db.select().from(auditEvents);
    expect(events.map((e) => e.action)).toEqual(["password.reissued"]);
    expect(JSON.stringify(events)).not.toContain(result.temporaryPassword);
  });

  it("for a coach or staff account an admin must confirm their own password (step-up)", async () => {
    const admin = await createUser("admin");
    const coach = await createUser("coach");
    await expect(reissueTemporaryPassword(as(admin), coach.id, {})).rejects.toMatchObject({ status: 403, code: "reauth_required" });
    await expect(reissueTemporaryPassword(as(admin), coach.id, { currentPassword: "wrong-password" })).rejects.toMatchObject({ status: 403, code: "reauth_required" });
    expect((await reissueTemporaryPassword(as(admin), coach.id, { currentPassword: PASSWORD })).ok).toBe(true);
    // Members need no step-up.
    expect((await reissueTemporaryPassword(as(admin), (await createUser("member")).id, {})).ok).toBe(true);
  });

  it("members and coaches cannot reissue passwords", async () => {
    const m = await createUser("member");
    for (const role of ["member", "coach"] as const) {
      await expect(reissueTemporaryPassword(as(await createUser(role)), m.id, {})).rejects.toMatchObject({ status: 403 });
    }
  });
});

describe("deactivating and reactivating", () => {
  it("cancels the membership, releases future bookings, ends sessions and blocks login", async () => {
    const admin = await createUser("admin");
    const m = await createUser("member");
    const coach = await createUser("coach");
    await createActiveMembership(m.id);
    const c = await createClass(coach.id);
    await insertBooking(m.id, c.id);
    const token = await createSession({ id: m.id, role: "member" });

    const result = data(await deactivateMember(as(admin), m.id));
    expect(result).toMatchObject({ releasedBookings: 1, changed: true });
    expect(await readSession(token)).toBeNull();
    expect((await db.select({ s: memberships.status }).from(memberships))[0].s).toBe("cancelled");
    expect((await db.select({ s: bookings.cancellationSource }).from(bookings))[0].s).toBe("membership_ended");
    await expect(login({ email: m.email, password: PASSWORD }, "203.0.113.31")).rejects.toMatchObject({ status: 401 });

    expect(data(await deactivateMember(as(admin), m.id))).toMatchObject({ changed: false, releasedBookings: 0 });

    data(await reactivateMember(as(admin), m.id));
    expect((await login({ email: m.email, password: PASSWORD }, "203.0.113.31")).user.id).toBe(m.id);
    const actions = (await db.select({ a: auditEvents.action }).from(auditEvents)).map((r) => r.a).sort();
    expect(actions).toEqual(["member.deactivated", "member.reactivated"]);
  });

  it("revokes sessions even if one is created while deactivation runs (revoke before and after commit)", async () => {
    const admin = await createUser("admin");
    const m = await createUser("member");
    const before = await createSession({ id: m.id, role: "member" });
    const deactivation = deactivateMember(as(admin), m.id);
    const during = await createSession({ id: m.id, role: "member" });
    await deactivation;
    expect(await readSession(before)).toBeNull();
    expect(await readSession(during)).toBeNull();
  });

  it("a Redis failure on revoke surfaces as an error; retrying completes the deactivation", async () => {
    const admin = await createUser("admin");
    const m = await createUser("member");
    const token = await createSession({ id: m.id, role: "member" });
    const smembers = vi.spyOn(redis, "smembers").mockRejectedValueOnce(new Error("redis down"));
    await expect(deactivateMember(as(admin), m.id)).rejects.toThrow("redis down");
    smembers.mockRestore();

    data(await deactivateMember(as(admin), m.id));
    expect(await readSession(token)).toBeNull();
    const [row] = await db.select({ d: users.deactivatedAt }).from(users).where(eq(users.id, m.id));
    expect(row.d).not.toBeNull();
  });

  it("refuses self, admins (404), coaches with upcoming classes (409); staff cannot deactivate", async () => {
    const admin = await createUser("admin");
    const otherAdmin = await createUser("admin");
    const coach = await createUser("coach");
    await createClass(coach.id);
    const staff = await createUser("staff");

    await expect(deactivateMember(as(admin), admin.id)).rejects.toMatchObject({ status: 409, code: "cannot_change_self" });
    await expect(deactivateMember(as(admin), otherAdmin.id)).rejects.toMatchObject({ status: 404 });
    await expect(deactivateMember(as(admin), coach.id)).rejects.toMatchObject({ status: 409, code: "coach_has_upcoming_classes" });
    await expect(deactivateMember(as(staff), (await createUser("member")).id)).rejects.toMatchObject({ status: 403 });
    await expect(reactivateMember(as(staff), (await createUser("member")).id)).rejects.toMatchObject({ status: 403 });
  });

  it("a login racing the deactivation never leaves a live session", async () => {
    const admin = await createUser("admin");
    for (let i = 0; i < 10; i++) {
      const m = await createUser("member");
      const [loginResult] = await Promise.allSettled([login({ email: m.email, password: PASSWORD }, `203.0.113.${40 + i}`), deactivateMember(as(admin), m.id)]);
      if (loginResult.status === "fulfilled") expect(await readSession(loginResult.value.token)).toBeNull();
      expect(await redis.smembers(`app:user-sessions:${m.id}`)).toEqual([]);
    }
  });
});
