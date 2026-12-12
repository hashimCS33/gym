import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { auditEvents, membershipPlans } from "@/db/schema";
import { listAuditEvents, listMemberHistory, recordAudit } from "@/server/data/audit";
import { createPlan, listPlans, setPlanActive, updatePlan } from "@/server/data/plans";
import { createUser } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const as = (u: U) => ({ id: u.id, role: u.role });
const monthly = { code: "monthly", name: "Monthly", durationDays: 30, priceCents: 4900 };

describe("plan catalog", () => {
  it("admins create, edit and archive plans; every change is audited", async () => {
    const admin = await createUser("admin");
    const plan = await createPlan(as(admin), monthly);
    expect(plan).toMatchObject({ code: "monthly", name: "Monthly", durationDays: 30, priceCents: 4900, currency: "USD", isActive: true });

    await updatePlan(as(admin), plan.id, { name: "Monthly Plus", durationDays: 31, priceCents: 5900 });
    await setPlanActive(as(admin), plan.id, { active: false });

    const [row] = await db.select().from(membershipPlans).where(eq(membershipPlans.id, plan.id));
    expect(row).toMatchObject({ code: "monthly", name: "Monthly Plus", durationDays: 31, priceCents: 5900, isActive: false });
    const actions = (await db.select({ action: auditEvents.action }).from(auditEvents)).map((r) => r.action).sort();
    expect(actions).toEqual(["plan.archived", "plan.created", "plan.updated"]);
  });

  it("a duplicate code is 409 plan_code_taken", async () => {
    const admin = await createUser("admin");
    await createPlan(as(admin), monthly);
    await expect(createPlan(as(admin), monthly)).rejects.toMatchObject({ status: 409, code: "plan_code_taken" });
  });

  it("strict input: unknown keys, bad codes and out-of-range numbers are rejected", async () => {
    const admin = await createUser("admin");
    for (const bad of [
      { ...monthly, isActive: false },
      { ...monthly, id: crypto.randomUUID() },
      { ...monthly, code: "Monthly Plan" },
      { ...monthly, durationDays: 0 },
      { ...monthly, durationDays: 731 },
      { ...monthly, priceCents: -1 },
      { ...monthly, priceCents: 1.5 },
      { ...monthly, name: "" },
    ]) {
      await expect(createPlan(as(admin), bad)).rejects.toMatchObject({ name: "ZodError" });
    }
    await expect(updatePlan(as(admin), crypto.randomUUID(), { ...monthly })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("staff can list active plans but cannot change the catalog or see archived plans", async () => {
    const admin = await createUser("admin");
    const staff = await createUser("staff");
    const plan = await createPlan(as(admin), monthly);
    const old = await createPlan(as(admin), { ...monthly, code: "old" });
    await setPlanActive(as(admin), old.id, { active: false });

    expect((await listPlans(as(staff), { includeArchived: true })).map((p) => p.code)).toEqual(["monthly"]);
    expect((await listPlans(as(admin), { includeArchived: true })).map((p) => p.code).sort()).toEqual(["monthly", "old"]);
    await expect(createPlan(as(staff), { ...monthly, code: "x2" })).rejects.toMatchObject({ status: 403 });
    await expect(updatePlan(as(staff), plan.id, { name: "Hacked", durationDays: 1, priceCents: 0 })).rejects.toMatchObject({ status: 403 });
    await expect(setPlanActive(as(staff), plan.id, { active: false })).rejects.toMatchObject({ status: 403 });
  });

  it("members and coaches cannot read plans", async () => {
    for (const role of ["member", "coach"] as const) {
      await expect(listPlans(as(await createUser(role)), {})).rejects.toMatchObject({ status: 403 });
    }
  });

  it("unknown and malformed plan ids are 404", async () => {
    const admin = await createUser("admin");
    await expect(updatePlan(as(admin), crypto.randomUUID(), { name: "X", durationDays: 1, priceCents: 0 })).rejects.toMatchObject({ status: 404 });
    await expect(setPlanActive(as(admin), "not-a-uuid", { active: true })).rejects.toMatchObject({ status: 404 });
  });
});

describe("audit trail", () => {
  it("is written in the caller's transaction: a rollback removes the event too", async () => {
    const admin = await createUser("admin");
    await expect(
      db.transaction(async (tx) => {
        await recordAudit(tx, { actorId: admin.id, action: "plan.created", targetType: "plan", targetId: crypto.randomUUID(), metadata: { planCode: "xx" } });
        throw new Error("injected failure after the audit insert");
      }),
    ).rejects.toThrow("injected failure");
    expect(await db.select().from(auditEvents)).toEqual([]);
  });

  it("metadata is allowlisted per action: unknown keys, passwords and emails are refused", async () => {
    const admin = await createUser("admin");
    const target = crypto.randomUUID();
    for (const metadata of [
      { planCode: "xx", password: "hunter2" },
      { planCode: "xx", email: "a@b.c" },
      {},
    ]) {
      await expect(
        db.transaction((tx) =>
          recordAudit(tx, { actorId: admin.id, action: "plan.created", targetType: "plan", targetId: target, metadata: metadata as { planCode: string } }),
        ),
      ).rejects.toThrow("invalid audit event: plan.created");
    }
    await expect(
      db.transaction((tx) => recordAudit(tx, { actorId: admin.id, action: "password.reissued", targetType: "user", targetId: target, metadata: { temporaryPassword: "X" } as unknown as Record<string, never> })),
    ).rejects.toThrow("invalid audit event: password.reissued");
    expect(await db.select().from(auditEvents)).toHaveLength(0);
  });

  it("only admins read the full trail; it shows actor and target names", async () => {
    const admin = await createUser("admin");
    const staff = await createUser("staff");
    const member = await createUser("member");
    await db.transaction((tx) =>
      recordAudit(tx, { actorId: staff.id, action: "password.reissued", targetType: "user", targetId: member.id, metadata: {} }),
    );

    const events = await listAuditEvents(as(admin), {});
    expect(events.items).toHaveLength(1);
    expect(events.items[0]).toMatchObject({
      action: "password.reissued",
      actorName: expect.stringMatching(/^staff \d+$/),
      targetName: expect.stringMatching(/^member \d+$/),
      targetId: member.id,
    });
    await expect(listAuditEvents(as(staff), {})).rejects.toMatchObject({ status: 403 });
    await expect(listAuditEvents(as(member), {})).rejects.toMatchObject({ status: 403 });
  });

  it("member history shows staff only membership and check-in events of members they may manage", async () => {
    const staff = await createUser("staff");
    const member = await createUser("member");
    const coach = await createUser("coach");
    const mid = crypto.randomUUID();
    await db.transaction(async (tx) => {
      await recordAudit(tx, { actorId: staff.id, action: "membership.cancelled", targetType: "user", targetId: member.id, metadata: { membershipId: mid, releasedBookings: 2 } });
      await recordAudit(tx, { actorId: staff.id, action: "password.reissued", targetType: "user", targetId: member.id, metadata: {} });
    });

    const history = await listMemberHistory(as(staff), member.id);
    expect(history.map((h) => h.action)).toEqual(["membership.cancelled"]);
    await expect(listMemberHistory(as(staff), coach.id)).rejects.toMatchObject({ status: 404 });
    await expect(listMemberHistory(as(member), member.id)).rejects.toMatchObject({ status: 403 });
  });
});

describe("audit trail paging", () => {
  it("pages through events that share one microsecond timestamp (one transaction) without dropping any", async () => {
    const admin = await createUser("admin");
    const member = await createUser("member");
    // A job writes many events in one transaction: Postgres gives them all the same now() (microseconds).
    await db.transaction(async (tx) => {
      for (let i = 0; i < 60; i++) {
        await recordAudit(tx, { actorId: null, action: "password.reissued", targetType: "user", targetId: member.id, metadata: {} });
      }
    });
    const stamps = await db.selectDistinct({ t: sql<string>`${auditEvents.createdAt}::text` }).from(auditEvents);
    expect(stamps).toHaveLength(1); // the precondition this test depends on

    const first = await listAuditEvents(as(admin), {});
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await listAuditEvents(as(admin), { cursor: first.nextCursor });
    expect(second.items).toHaveLength(10);
    expect(second.nextCursor).toBeNull();
    const ids = new Set([...first.items, ...second.items].map((e) => e.id));
    expect(ids.size).toBe(60);
  });
});
