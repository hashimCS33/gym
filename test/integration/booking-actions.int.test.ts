import { revalidatePath } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bookClassAction, cancelBookingAction } from "@/app/(member)/actions";
import { requirePageUser } from "@/server/auth/page-guard";
import { getClassDetail, listSchedule } from "@/server/data/classes";
import { createActiveMembership, createClass, createUser, newKey, signIn, signOutLocally } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
let coach: U, otherCoach: U, alice: U, bob: U;
let classId: string;

beforeEach(async () => {
  vi.mocked(revalidatePath).mockClear();
  [coach, otherCoach, alice, bob] = await Promise.all([
    createUser("coach"),
    createUser("coach"),
    createUser("member"),
    createUser("member"),
  ]);
  await Promise.all([createActiveMembership(alice.id), createActiveMembership(bob.id)]);
  ({ id: classId } = await createClass(coach.id, { capacity: 2, type: "hiit", room: "Studio A" }));
});

describe("booking Server Actions", () => {
  it("return UNAUTHENTICATED without a session and do no work", async () => {
    signOutLocally();
    expect(await bookClassAction({ classId, idempotencyKey: newKey() })).toEqual({
      ok: false,
      code: "UNAUTHENTICATED",
      status: 401,
    });
    expect(await cancelBookingAction({ bookingId: newKey(), idempotencyKey: newKey() })).toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("book and cancel for the session user, then revalidate the booking views", async () => {
    await signIn(alice);
    const booked = await bookClassAction({ classId, idempotencyKey: newKey() });
    expect(booked).toMatchObject({ ok: true, status: 201, data: { userId: alice.id, classId, status: "booked" } });
    expect(revalidatePath).toHaveBeenCalledWith("/schedule");
    expect(revalidatePath).toHaveBeenCalledWith("/bookings");
    expect(revalidatePath).toHaveBeenCalledWith("/classes/[id]", "page");

    if (!booked.ok) throw new Error("unreachable");
    expect(await cancelBookingAction({ bookingId: booked.data.id, idempotencyKey: newKey() })).toMatchObject({
      ok: true,
      data: { status: "cancelled" },
    });
  });

  it("a re-render failure after a committed booking still reports success and is logged", async () => {
    await signIn(alice);
    vi.mocked(revalidatePath).mockImplementationOnce(() => {
      throw new Error("revalidate exploded");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await bookClassAction({ classId, idempotencyKey: newKey() })).toMatchObject({ ok: true, status: 201 });
      expect(logged).toHaveBeenCalledWith("booking views revalidation failed", expect.objectContaining({ name: "Error" }));
    } finally {
      logged.mockRestore();
    }
  });

  it("reject smuggled or malformed input with INVALID_REQUEST (never books for another user)", async () => {
    await signIn(alice);
    const smuggled = { classId, idempotencyKey: newKey(), userId: bob.id } as { classId: string; idempotencyKey: string };
    expect(await bookClassAction(smuggled)).toEqual({ ok: false, code: "INVALID_REQUEST", status: 400 });
    expect(await bookClassAction({ classId: "x", idempotencyKey: newKey() })).toMatchObject({ code: "INVALID_REQUEST" });
    expect(await bookClassAction({ classId, idempotencyKey: "not-a-uuid" })).toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("reject an oversized bookingId with INVALID_REQUEST before any database work (regression: unbounded string)", async () => {
    await signIn(alice);
    const huge = await cancelBookingAction({ bookingId: "x".repeat(100_000), idempotencyKey: newKey() });
    expect(huge).toEqual({ ok: false, code: "INVALID_REQUEST", status: 400 });
    // Short malformed ids keep answering NOT_FOUND, like unknown ones.
    expect(await cancelBookingAction({ bookingId: "not-a-uuid", idempotencyKey: newKey() })).toMatchObject({ code: "NOT_FOUND" });

    // Authentication still comes first: signed out, the same input is UNAUTHENTICATED, not a validation error.
    signOutLocally();
    expect(await cancelBookingAction({ bookingId: "x".repeat(100_000), idempotencyKey: newKey() })).toMatchObject({
      code: "UNAUTHENTICATED",
    });
  });

  it("IDOR: cancelling another member's booking is NOT_FOUND", async () => {
    await signIn(bob);
    const bobs = await bookClassAction({ classId, idempotencyKey: newKey() });
    if (!bobs.ok) throw new Error("setup failed");
    await signIn(alice);
    expect(await cancelBookingAction({ bookingId: bobs.data.id, idempotencyKey: newKey() })).toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
  });

  it("results carry only codes and booking fields, never internals", async () => {
    await signIn(alice);
    const result = await bookClassAction({ classId: "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f", idempotencyKey: newKey() });
    expect(result).toEqual({ ok: false, code: "NOT_FOUND", status: 404 });
  });
});

describe("page data", () => {
  it("requirePageUser redirects to /login without a session", async () => {
    signOutLocally();
    await expect(requirePageUser()).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
    await signIn(alice);
    await expect(requirePageUser()).resolves.toMatchObject({ id: alice.id });
  });

  it("listSchedule returns server seat counts, the caller's own booking and coach names only", async () => {
    await signIn(bob);
    const bobs = await bookClassAction({ classId, idempotencyKey: newKey() });
    if (!bobs.ok) throw new Error("setup failed");
    await createClass(otherCoach.id, { type: "yoga" });

    const from = new Date();
    const to = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const asAlice = await listSchedule({ id: alice.id, role: "member" }, { from, to });
    expect(asAlice).toHaveLength(2);
    const hiit = asAlice.find((c) => c.id === classId);
    expect(hiit).toMatchObject({ type: "hiit", room: "Studio A", capacity: 2, bookedCount: 1, myBookingId: null });
    expect(JSON.stringify(asAlice)).not.toMatch(/email|password/i);

    const asBob = await listSchedule({ id: bob.id, role: "member" }, { from, to, type: "hiit" });
    expect(asBob).toEqual([expect.objectContaining({ id: classId, myBookingId: bobs.data.id })]);
  });

  it("listSchedule only returns classes inside the requested range", async () => {
    const from = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const to = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    expect(await listSchedule({ id: alice.id, role: "member" }, { from, to })).toEqual([]);
  });

  it("getClassDetail: 404 for malformed or unknown ids; coaches may read the schedule", async () => {
    const user = { id: alice.id, role: "member" as const };
    await expect(getClassDetail(user, "nope")).rejects.toMatchObject({ status: 404 });
    await expect(getClassDetail(user, newKey())).rejects.toMatchObject({ status: 404 });
    await expect(getClassDetail({ id: otherCoach.id, role: "coach" }, classId)).resolves.toMatchObject({
      id: classId,
      bookedCount: 0,
    });
  });
});
