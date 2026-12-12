import { revalidatePath } from "next/cache";
import { describe, expect, it, vi } from "vitest";
import {
  createAccountAction,
  pauseMembershipAction,
  sellMembershipAction,
  updateMemberAction,
} from "@/app/(staff)/staff/actions";
import { dayKey } from "@/lib/gym-time";
import { opsMessage } from "@/lib/ops-messages";
import { STAFF_MUTATION_LIMIT } from "@/server/rate-limit";
import { createPlanRow, createUser, newKey, signIn, signInPendingPasswordChange } from "./helpers";

describe("staff Server Actions", () => {
  it("signed out → UNAUTHENTICATED; member or coach → FORBIDDEN; flagged session → PASSWORD_CHANGE_REQUIRED", async () => {
    const member = await createUser("member");
    const input = { name: "N", email: "n@example.com", idempotencyKey: newKey() };
    expect(await createAccountAction(input)).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    await signIn(member);
    expect(await createAccountAction(input)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    await signIn(await createUser("coach"));
    expect(await createAccountAction(input)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    await signInPendingPasswordChange(await createUser("staff"));
    expect(await createAccountAction(input)).toMatchObject({ ok: false, code: "PASSWORD_CHANGE_REQUIRED" });
  });

  it("the desk sells a plan through the action and the staff views are revalidated", async () => {
    const staff = await createUser("staff");
    const member = await createUser("member");
    const { id: planId } = await createPlanRow();
    await signIn(staff);
    vi.mocked(revalidatePath).mockClear();
    const result = await sellMembershipAction(member.id, { planId, startsOn: dayKey(new Date()), idempotencyKey: newKey() });
    expect(result).toMatchObject({ ok: true, status: 201 });
    expect(revalidatePath).toHaveBeenCalledWith("/staff", "layout");
  });

  it("a re-render failure after a committed change still reports success and is logged", async () => {
    const staff = await createUser("staff");
    const member = await createUser("member");
    const { id: planId } = await createPlanRow();
    await signIn(staff);
    vi.mocked(revalidatePath).mockImplementationOnce(() => {
      throw new Error("revalidate exploded");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await sellMembershipAction(member.id, { planId, startsOn: dayKey(new Date()), idempotencyKey: newKey() });
      expect(result).toMatchObject({ ok: true, status: 201 });
      expect(logged).toHaveBeenCalledWith("staff action succeeded but revalidation failed", expect.objectContaining({ name: "Error" }));
    } finally {
      logged.mockRestore();
    }
  });

  it("maps business errors and validation to typed codes, without internals", async () => {
    const staff = await createUser("staff");
    const member = await createUser("member");
    await signIn(staff);
    const invalid = await pauseMembershipAction(member.id, { resumeOn: "2099-01-01" });
    expect(invalid).toMatchObject({ ok: false, code: "INVALID_REQUEST", fields: ["resumeOn"] });
    // The field names the server reports are the ones the desk's messages know.
    expect(invalid.ok ? "" : opsMessage(invalid)).toBe("Check the resume date and try again.");
    const badPhone = await updateMemberAction(member.id, { name: "X", email: "x@example.com", phone: "not a phone" });
    expect(badPhone.ok ? "" : opsMessage(badPhone)).toBe("Check the phone number and try again.");
    const tomorrow = dayKey(new Date(Date.now() + 86_400_000));
    expect(await pauseMembershipAction(member.id, { resumeOn: tomorrow })).toEqual({ ok: false, code: "NO_CURRENT_MEMBERSHIP", status: 409 });
    expect(await updateMemberAction(crypto.randomUUID(), { name: "X", email: "x@example.com" })).toEqual({ ok: false, code: "NOT_FOUND", status: 404 });
    expect(await updateMemberAction(member.id, { name: "X", email: "x@example.com", role: "admin" })).toMatchObject({ ok: false, code: "INVALID_REQUEST" });
  });

  it(`staff mutations are rate-limited (${60}/min per user)`, async () => {
    expect(STAFF_MUTATION_LIMIT).toBe(60);
    const staff = await createUser("staff");
    await signIn(staff);
    for (let i = 0; i < STAFF_MUTATION_LIMIT; i++) {
      await updateMemberAction(crypto.randomUUID(), { name: "X", email: "x@example.com" });
    }
    const limited = await updateMemberAction(crypto.randomUUID(), { name: "X", email: "x@example.com" });
    expect(limited).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(limited.ok ? 0 : limited.retryAfter).toBeGreaterThan(0);
  });
});
