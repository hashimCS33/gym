import { revalidatePath } from "next/cache";
import { describe, expect, it, vi } from "vitest";
import { markAttendanceAction } from "@/app/(coach)/coach/actions";
import {
  cancelClassAction,
  checkInAction,
  checkInByQueryAction,
  createClassAction,
  updateClassAction,
  updateMemberAction,
} from "@/app/(staff)/staff/actions";
import { busyError } from "@/server/data/ops-tx";
import { toOpsFailure } from "@/server/ops-boundary";
import { STAFF_MUTATION_LIMIT } from "@/server/rate-limit";
import { createActiveMembership, createClass, createUser, insertBooking, signIn, signOutLocally } from "./helpers";

const HOUR = 60 * 60 * 1000;

describe("class operation actions (admin)", () => {
  it("admins create, edit and cancel classes; the front desk is refused", async () => {
    const coach = await createUser("coach");
    await signIn(await createUser("staff"));
    const startsAt = new Date(Date.now() + 24 * HOUR);
    const input = { title: "Spin", coachId: coach.id, startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + HOUR).toISOString(), capacity: 8 };
    expect(await createClassAction(input)).toMatchObject({ ok: false, code: "FORBIDDEN" });

    await signIn(await createUser("admin"));
    vi.mocked(revalidatePath).mockClear();
    const created = await createClassAction(input);
    expect(created).toMatchObject({ ok: true, status: 201 });
    expect(revalidatePath).toHaveBeenCalledWith("/staff", "layout");
    const id = created.ok ? created.data.classIds[0] : "";
    expect(await updateClassAction(id, { capacity: 6 })).toMatchObject({ ok: true });
    expect(await cancelClassAction(id, { reason: "Instructor away" })).toMatchObject({ ok: true, data: { changed: true } });
    expect(await updateClassAction(id, { capacity: 7 })).toEqual({ ok: false, code: "CLASS_CANCELLED", status: 409 });
  });

  it("a weekly series comes from the same action", async () => {
    const coach = await createUser("coach");
    await signIn(await createUser("admin"));
    const startsAt = new Date(Date.now() + 24 * HOUR);
    const result = await createClassAction({
      title: "Yoga",
      coachId: coach.id,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + HOUR).toISOString(),
      capacity: 10,
      weeks: 3,
    });
    expect(result).toMatchObject({ ok: true, data: { classIds: expect.any(Array) } });
    expect(result.ok && result.data.classIds).toHaveLength(3);
  });
});

describe("check-in actions", () => {
  it("check-ins have their own limit: a desk that used up its staff limit can still check members in", async () => {
    const staff = await createUser("staff");
    const member = await createUser("member");
    await createActiveMembership(member.id);
    await signIn(staff);
    for (let i = 0; i <= STAFF_MUTATION_LIMIT; i++) await updateMemberAction(crypto.randomUUID(), { name: "X", email: "x@example.com" });
    expect(await checkInAction(member.id)).toMatchObject({ ok: true, data: { status: "checked_in" } });
    expect(await checkInByQueryAction({ query: "nobody-zzz" })).toEqual({ ok: true, status: 200, data: { kind: "no_match" } });
  });

  it("signed out → UNAUTHENTICATED; members and coaches → FORBIDDEN", async () => {
    const member = await createUser("member");
    signOutLocally();
    expect(await checkInAction(member.id)).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    await signIn(member);
    expect(await checkInAction(member.id)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    await signIn(await createUser("coach"));
    expect(await checkInByQueryAction({ query: "m" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});

describe("markAttendanceAction (coach)", () => {
  it("the class's coach marks attendance and the coach view is revalidated; others are refused", async () => {
    const coach = await createUser("coach");
    const member = await createUser("member");
    const c = await createClass(coach.id, { startsInMs: -10 * 60 * 1000 });
    const { id: bookingId } = await insertBooking(member.id, c.id);

    signOutLocally();
    expect(await markAttendanceAction(bookingId, { attendance: "attended" })).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    await signIn(await createUser("staff"));
    expect(await markAttendanceAction(bookingId, { attendance: "attended" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    await signIn(await createUser("coach"));
    expect(await markAttendanceAction(bookingId, { attendance: "attended" })).toEqual({ ok: false, code: "NOT_FOUND", status: 404 });

    await signIn(coach);
    vi.mocked(revalidatePath).mockClear();
    expect(await markAttendanceAction(bookingId, { attendance: "attended" })).toMatchObject({ ok: true, data: { changed: true } });
    expect(revalidatePath).toHaveBeenCalledWith("/coach");
  });
});

it("contention surfaces as BUSY with a retry hint", () => {
  expect(toOpsFailure(busyError())).toEqual({ ok: false, code: "BUSY", status: 503, retryAfter: 1 });
});
