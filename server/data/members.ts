import "server-only";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { ok, opsFail, type OpsResult } from "@/lib/ops-result";
import { hashPassword } from "@/server/auth/password";
import { assertCanAny, can, manageableRoles } from "@/server/auth/permissions";
import type { SessionUser } from "@/server/auth/session";
import { revokeAccess, revokeAccessAfterCommit } from "@/server/auth/revoke";
import { reauthRequired, verifyStepUp } from "@/server/auth/step-up";
import { generateTemporaryPassword, temporaryPasswordExpiry } from "@/server/auth/temp-password";
import { AppError, forbidden, isUniqueViolation } from "@/server/errors";
import {
  createAccountSchema,
  memberListSchema,
  parseIdOr404,
  reissuePasswordSchema,
  updateMemberSchema,
} from "@/server/validation";
import { recordAudit } from "./audit";
import { withIdempotentTx, withLockedTx } from "./idempotent-tx";
import { cancelCurrent, lockCurrent, releaseFutureBookings } from "./membership-lifecycle";
import { opsError, opsTxResults } from "./ops-tx";
import { coachHasUpcomingClasses, findManageableAccount } from "./scope";

const profileColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  phone: users.phone,
  role: users.role,
  deactivatedAt: users.deactivatedAt,
  mustChangePassword: users.mustChangePassword,
  passwordExpiresAt: users.passwordExpiresAt,
  createdAt: users.createdAt,
};

export type TemporaryPasswordState = "none" | "pending" | "expired";

function temporaryPasswordState(row: { mustChangePassword: boolean; passwordExpiresAt: Date | null }, now = new Date()): TemporaryPasswordState {
  if (!row.mustChangePassword) return "none";
  return row.passwordExpiresAt && row.passwordExpiresAt > now ? "pending" : "expired";
}

/** `%`, `_` and `\` match themselves; the pattern is always a bind parameter. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const PAGE = 50;

/**
 * Directory for the front desk: accounts the actor may manage, ordered by name (keyset pagination on
 * `lower(name), id`, 50 per page). `q` is a prefix of the name, email or phone.
 */
export async function listMembers(user: SessionUser, input: unknown) {
  assertCanAny(user.role, "member:read:any");
  const { q, status, cursor } = memberListSchema.parse(input);
  const filters: SQL[] = [inArray(users.role, manageableRoles(user.role))];
  if (q) {
    const prefix = `${escapeLike(q.toLowerCase())}%`;
    filters.push(or(like(sql`lower(${users.name})`, prefix), like(sql`lower(${users.email})`, prefix), like(users.phone, prefix)) as SQL);
  }
  if (status === "active") filters.push(eq(memberships.status, "active"), isNull(users.deactivatedAt));
  if (status === "paused") filters.push(eq(memberships.status, "paused"));
  if (status === "no_membership") filters.push(isNull(memberships.id), isNull(users.deactivatedAt));
  if (status === "deactivated") filters.push(isNotNull(users.deactivatedAt));
  if (cursor) {
    filters.push(sql`(lower(${users.name}), ${users.id}) > (select lower(c.name), c.id from users c where c.id = ${cursor})`);
  }

  const rows = await db
    .select({
      ...profileColumns,
      membershipId: memberships.id,
      membershipStatus: memberships.status,
      membershipPlan: memberships.plan,
      membershipEndsAt: memberships.endsAt,
      membershipResumeOn: memberships.resumeOn,
    })
    .from(users)
    .leftJoin(memberships, and(eq(memberships.userId, users.id), inArray(memberships.status, ["active", "paused"])))
    .where(and(...filters))
    .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
    .limit(PAGE + 1);

  const now = new Date();
  const items = rows.slice(0, PAGE).map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    deactivatedAt: r.deactivatedAt,
    temporaryPassword: temporaryPasswordState(r, now),
    membership: r.membershipId
      ? { id: r.membershipId, status: r.membershipStatus!, plan: r.membershipPlan!, endsAt: r.membershipEndsAt!, resumeOn: r.membershipResumeOn }
      : null,
  }));
  return { items, nextCursor: rows.length > PAGE ? items[PAGE - 1].id : null };
}

export type MemberListItem = Awaited<ReturnType<typeof listMembers>>["items"][number];

/** Profile, memberships (newest 20), recent bookings (20) and the temporary-password state of one account. */
export async function getMemberDetail(user: SessionUser, memberId: unknown) {
  assertCanAny(user.role, "member:read:any");
  const account = await findManageableAccount(user, memberId);
  const now = new Date();
  const [[profile], history, recent, [{ upcoming }]] = await Promise.all([
    db.select(profileColumns).from(users).where(eq(users.id, account.id)).limit(1),
    db
      .select({
        id: memberships.id,
        plan: memberships.plan,
        planId: memberships.planId,
        status: memberships.status,
        startsAt: memberships.startsAt,
        endsAt: memberships.endsAt,
        pausedAt: memberships.pausedAt,
        resumeOn: memberships.resumeOn,
        cancelledAt: memberships.cancelledAt,
        priceCents: memberships.priceCents,
      })
      .from(memberships)
      .where(eq(memberships.userId, account.id))
      .orderBy(desc(memberships.startsAt))
      .limit(20),
    db
      .select({
        id: bookings.id,
        status: bookings.status,
        cancellationSource: bookings.cancellationSource,
        classId: gymClasses.id,
        classTitle: gymClasses.title,
        classStartsAt: gymClasses.startsAt,
      })
      .from(bookings)
      .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
      .where(eq(bookings.userId, account.id))
      .orderBy(desc(gymClasses.startsAt))
      .limit(20),
    db
      .select({ upcoming: count() })
      .from(bookings)
      .innerJoin(gymClasses, eq(gymClasses.id, bookings.classId))
      .where(and(eq(bookings.userId, account.id), eq(bookings.status, "booked"), gt(gymClasses.startsAt, now))),
  ]);

  const { mustChangePassword, passwordExpiresAt, ...rest } = profile;
  return {
    member: { ...rest, passwordExpiresAt, temporaryPassword: temporaryPasswordState({ mustChangePassword, passwordExpiresAt }, now) },
    current: history.find((m) => m.status === "active" || m.status === "paused") ?? null,
    memberships: history,
    bookings: recent,
    upcomingBookings: upcoming,
  };
}

export type MemberDetail = Awaited<ReturnType<typeof getMemberDetail>>;

/**
 * Edits name, email and phone. An email change signs the account out everywhere (revoked before and after the
 * commit, see `server/auth/revoke.ts`); a taken email → 409 before any session is touched.
 */
export async function updateMember(user: SessionUser, memberId: unknown, input: unknown) {
  assertCanAny(user.role, "member:update");
  const data = updateMemberSchema.parse(input);
  const account = await findManageableAccount(user, memberId);
  if (data.email.toLowerCase() !== account.email.toLowerCase()) {
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(sql`lower(${users.email})`, data.email.toLowerCase()), ne(users.id, account.id)))
      .limit(1);
    if (taken) throw new AppError(409, "email_taken");
    await revokeAccess(account.id);
  }

  let emailChanged = false;
  let updated;
  try {
    updated = await db.transaction(async (tx) => {
      await findManageableAccount(user, account.id, { tx, lock: true });
      const [before] = await tx.select(profileColumns).from(users).where(eq(users.id, account.id));
      const fields = (["name", "email", "phone"] as const).filter((f) =>
        f === "phone" ? data.phone !== undefined && data.phone !== before.phone : data[f] !== before[f],
      );
      if (fields.length === 0) return before;
      emailChanged = fields.includes("email") && data.email.toLowerCase() !== before.email.toLowerCase();
      const [row] = await tx
        .update(users)
        .set({ name: data.name, email: data.email, ...(data.phone !== undefined ? { phone: data.phone } : {}) })
        .where(eq(users.id, account.id))
        .returning(profileColumns);
      await recordAudit(tx, { actorId: user.id, action: "member.updated", targetType: "user", targetId: account.id, metadata: { fields: [...fields] } });
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error, "users_email_lower_uniq")) throw new AppError(409, "email_taken");
    throw error;
  }
  if (emailChanged) await revokeAccessAfterCommit(account.id, "member.update");
  const { mustChangePassword, passwordExpiresAt, ...rest } = updated;
  return { ...rest, passwordExpiresAt, temporaryPassword: temporaryPasswordState({ mustChangePassword, passwordExpiresAt }) };
}

type CreatedAccount = {
  account: { id: string; name: string; email: string; phone: string | null; role: "member" | "coach" | "staff" };
  /** Only in the first response. Stored and replayed responses carry null (`passwordRedacted: true`). */
  temporaryPassword: string | null;
  expiresAt: string;
  passwordRedacted: boolean;
};

/**
 * Creates an account with a temporary password (shown once, 72 h, must be changed at first login). Idempotent:
 * a retry with the same key returns the same account WITHOUT the password (it is never stored anywhere but as
 * an Argon2 hash); reissue to get a new one.
 */
export async function createAccount(user: SessionUser, input: unknown): Promise<OpsResult<CreatedAccount>> {
  assertCanAny(user.role, "member:create");
  const { name, email, phone, role = "member", idempotencyKey } = createAccountSchema.parse(input);
  if (role !== "member" && !can(user.role, "user:create:staff")) throw forbidden();

  const temporaryPassword = generateTemporaryPassword();
  const [passwordHash, expiresAt] = [await hashPassword(temporaryPassword), temporaryPasswordExpiry(new Date())];

  return withIdempotentTx<OpsResult<CreatedAccount>>(
    user,
    "account.create",
    idempotencyKey,
    { name, email, phone, role },
    async (tx) => {
      let account: CreatedAccount["account"];
      try {
        account = await tx.transaction(async (sp) => {
          const [row] = await sp
            .insert(users)
            .values({ name, email, phone, role, passwordHash, mustChangePassword: true, passwordExpiresAt: expiresAt })
            .returning({ id: users.id, name: users.name, email: users.email, phone: users.phone, role: users.role });
          return row as CreatedAccount["account"];
        });
      } catch (error) {
        if (isUniqueViolation(error, "users_email_lower_uniq")) return opsFail("EMAIL_TAKEN");
        throw error;
      }
      await recordAudit(tx, { actorId: user.id, action: "account.created", targetType: "user", targetId: account.id, metadata: { role } });
      return ok({ account, temporaryPassword, expiresAt: expiresAt.toISOString(), passwordRedacted: false }, 201);
    },
    {
      ...opsTxResults,
      redact: (result) => (result.ok ? { ...result, data: { ...result.data, temporaryPassword: null, passwordRedacted: true } } : result),
    },
  );
}

/**
 * New temporary password for an account (old password and every session stop working). For a coach or staff
 * account the admin re-enters their own password (step-up), so a hijacked admin session cannot take over staff
 * accounts silently. Audited without the password. Sessions are revoked before and after the commit (see
 * `server/auth/revoke.ts`): once the new password is set it is always returned, even if the second revoke fails.
 */
export async function reissueTemporaryPassword(
  user: SessionUser,
  memberId: unknown,
  input: unknown,
): Promise<OpsResult<{ temporaryPassword: string; expiresAt: string }>> {
  assertCanAny(user.role, "member:password:reset");
  const { currentPassword } = reissuePasswordSchema.parse(input);
  const account = await findManageableAccount(user, memberId);
  const steppedUp = account.role !== "member";
  if (steppedUp) await verifyStepUp(user, currentPassword);

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const expiresAt = temporaryPasswordExpiry(new Date());
  await revokeAccess(account.id);

  const result = await withLockedTx<OpsResult<{ temporaryPassword: string; expiresAt: string }>>(
    "member.reissue-password",
    async (tx) => {
      const locked = await findManageableAccount(user, account.id, { tx, lock: true });
      if (locked.role !== "member" && !steppedUp) throw reauthRequired();
      if (locked.deactivatedAt) throw opsError("MEMBER_DEACTIVATED");
      await tx.update(users).set({ passwordHash, mustChangePassword: true, passwordExpiresAt: expiresAt }).where(eq(users.id, account.id));
      await recordAudit(tx, { actorId: user.id, action: "password.reissued", targetType: "user", targetId: account.id, metadata: {} });
      return ok({ temporaryPassword, expiresAt: expiresAt.toISOString() });
    },
    opsTxResults.busy,
  );
  if (result.ok) await revokeAccessAfterCommit(account.id, "member.reissue-password");
  return result;
}

/**
 * Deactivates an account (admin): cancels the current membership and releases future bookings, then sets
 * `deactivated_at`. Sessions are revoked before AND after the commit (see `server/auth/revoke.ts`; a login
 * racing this also re-checks the account after creating its session). Idempotent.
 */
export async function deactivateMember(admin: SessionUser, memberId: unknown): Promise<OpsResult<{ changed: boolean; releasedBookings: number }>> {
  assertCanAny(admin.role, "user:deactivate");
  if (parseIdOr404(memberId) === admin.id) throw opsError("CANNOT_CHANGE_SELF");
  const account = await findManageableAccount(admin, memberId);
  // Predictable refusal first, so it signs no one out (re-checked under the lock below).
  if (account.role === "coach" && !account.deactivatedAt && (await coachHasUpcomingClasses(db, account.id))) throw opsError("COACH_HAS_UPCOMING_CLASSES");
  await revokeAccess(account.id);

  const result = await withLockedTx<OpsResult<{ changed: boolean; releasedBookings: number }>>(
    "member.deactivate",
    async (tx) => {
      const locked = await findManageableAccount(admin, account.id, { tx, lock: true });
      if (locked.deactivatedAt) return ok({ changed: false, releasedBookings: 0 });
      const now = new Date();
      if (locked.role === "coach" && (await coachHasUpcomingClasses(tx, locked.id, now))) throw opsError("COACH_HAS_UPCOMING_CLASSES");
      const current = await lockCurrent(tx, locked.id);
      let releasedBookings: number;
      if (current) releasedBookings = (await cancelCurrent(tx, current, locked.id, now)).releasedBookings;
      else releasedBookings = await releaseFutureBookings(tx, locked.id, "membership_ended", now);
      await tx.update(users).set({ deactivatedAt: now }).where(eq(users.id, locked.id));
      await recordAudit(tx, {
        actorId: admin.id,
        action: "member.deactivated",
        targetType: "user",
        targetId: locked.id,
        metadata: { membershipId: current?.id ?? null, releasedBookings },
      });
      return ok({ changed: true, releasedBookings });
    },
    opsTxResults.busy,
  );
  if (result.ok && result.data.changed) await revokeAccessAfterCommit(account.id, "member.deactivate");
  return result;
}

export async function reactivateMember(admin: SessionUser, memberId: unknown): Promise<OpsResult<{ changed: boolean }>> {
  assertCanAny(admin.role, "user:deactivate");
  const account = await findManageableAccount(admin, memberId);
  return withLockedTx<OpsResult<{ changed: boolean }>>(
    "member.reactivate",
    async (tx) => {
      const locked = await findManageableAccount(admin, account.id, { tx, lock: true });
      if (!locked.deactivatedAt) return ok({ changed: false });
      await tx.update(users).set({ deactivatedAt: null }).where(eq(users.id, locked.id));
      await recordAudit(tx, { actorId: admin.id, action: "member.reactivated", targetType: "user", targetId: locked.id, metadata: {} });
      return ok({ changed: true });
    },
    opsTxResults.busy,
  );
}
