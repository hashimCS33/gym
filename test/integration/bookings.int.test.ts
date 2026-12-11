import { and, count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as cancelPOST } from "@/app/api/bookings/[id]/cancel/route";
import { GET as bookingGET } from "@/app/api/bookings/[id]/route";
import { GET as bookingsGET, POST as bookingsPOST } from "@/app/api/bookings/route";
import { GET as membershipGET } from "@/app/api/memberships/[id]/route";
import { GET as myMembershipGET } from "@/app/api/memberships/me/route";
import { db } from "@/db";
import { bookings, gymClasses } from "@/db/schema";
import { bookClass } from "@/server/data/bookings";
import { createActiveMembership, createClass, createUser, idCtx, jsonRequest, newKey, signIn, signOutLocally } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;

const book = (classId: string) => bookingsPOST(jsonRequest("POST", "/api/bookings", { classId }), undefined);
const getBookingReq = (id: string) => bookingGET(jsonRequest("GET", `/api/bookings/${id}`), idCtx(id));
const cancel = (id: string) => cancelPOST(jsonRequest("POST", `/api/bookings/${id}/cancel`), idCtx(id));
const getMembershipReq = (id: string) => membershipGET(jsonRequest("GET", `/api/memberships/${id}`), idCtx(id));

let coach: U, alice: U, bob: U, admin: U;
let classId: string;

beforeEach(async () => {
  [coach, alice, bob, admin] = await Promise.all([
    createUser("coach"),
    createUser("member"),
    createUser("member"),
    createUser("admin"),
  ]);
  await Promise.all([createActiveMembership(alice.id), createActiveMembership(bob.id)]);
  ({ id: classId } = await createClass(coach.id));
});

async function bookAs(user: U, id = classId) {
  await signIn(user);
  const res = await book(id);
  return { res, body: await res.json() };
}

describe("IDOR: bookings and memberships are scoped to their owner", () => {
  it("member A cannot read or cancel member B's booking (404), and B's booking is untouched", async () => {
    const { body } = await bookAs(bob);
    const bobBookingId = body.booking.id as string;

    await signIn(alice);
    expect((await getBookingReq(bobBookingId)).status).toBe(404);
    expect((await cancel(bobBookingId)).status).toBe(404);

    await signIn(bob);
    const check = await getBookingReq(bobBookingId);
    expect(check.status).toBe(200);
    expect((await check.json()).booking.status).toBe("booked");
  });

  it("member A cannot read member B's membership (404) but can read their own", async () => {
    await signIn(bob);
    const bobMembership = (await (await myMembershipGET(jsonRequest("GET", "/api/memberships/me"), undefined)).json())
      .membership;

    await signIn(alice);
    expect((await getMembershipReq(bobMembership.id)).status).toBe(404);

    const mine = await (await myMembershipGET(jsonRequest("GET", "/api/memberships/me"), undefined)).json();
    expect(mine.membership.userId).toBe(alice.id);
    expect((await getMembershipReq(mine.membership.id)).status).toBe(200);
  });

  it("malformed ids are 404, not 400 or 500", async () => {
    await signIn(alice);
    expect((await getBookingReq("not-a-uuid")).status).toBe(404);
    expect((await cancel("1 OR 1=1")).status).toBe(404);
    expect((await cancel("a".repeat(300))).status).toBe(404); // over the 64-char input bound: still 404 on a path id
    expect((await getMembershipReq("../x")).status).toBe(404);

    signOutLocally();
    expect((await cancel("a".repeat(300))).status).toBe(401); // authentication before any id parsing
  });

  it("listMyBookings returns only the caller's bookings, without sensitive columns", async () => {
    await bookAs(bob);
    await bookAs(alice);
    const res = await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined);
    const { bookings: list } = await res.json();
    expect(list).toHaveLength(1);
    expect(list[0].userId).toBe(alice.id);
    expect(JSON.stringify(list)).not.toMatch(/password/i);
  });

  it("admin cross-user access is explicit: admin can read and cancel any booking", async () => {
    const { body } = await bookAs(bob);
    await signIn(admin);
    expect((await getBookingReq(body.booking.id)).status).toBe(200);
    expect((await cancel(body.booking.id)).status).toBe(200);
  });
});

describe("RBAC and authentication on booking endpoints", () => {
  it("every endpoint returns 401 without a session", async () => {
    signOutLocally();
    const id = "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f";
    const responses = await Promise.all([
      bookingsGET(jsonRequest("GET", "/api/bookings"), undefined),
      book(classId),
      getBookingReq(id),
      cancel(id),
      myMembershipGET(jsonRequest("GET", "/api/memberships/me"), undefined),
      getMembershipReq(id),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
  });

  it("coaches and admins cannot book (403)", async () => {
    expect((await bookAs(coach)).res.status).toBe(403);
    expect((await bookAs(admin)).res.status).toBe(403);
  });

  it("coaches cannot list member bookings (403)", async () => {
    await signIn(coach);
    expect((await bookingsGET(jsonRequest("GET", "/api/bookings"), undefined)).status).toBe(403);
  });

  it("ignores smuggled userId in the body (400, strict schema)", async () => {
    await signIn(alice);
    const res = await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId, userId: bob.id }), undefined);
    expect(res.status).toBe(400);
  });
});

describe("bookClass rules", () => {
  it("books a future class for a member with an active membership (201)", async () => {
    const { res, body } = await bookAs(alice);
    expect(res.status).toBe(201);
    expect(body.booking).toMatchObject({ userId: alice.id, classId, status: "booked", cancelledAt: null });
  });

  it("requires an active membership (403)", async () => {
    const noMembership = await createUser("member");
    const { res, body } = await bookAs(noMembership);
    expect(res.status).toBe(403);
    expect(body.error).toBe("FORBIDDEN");
  });

  it("rejects a full class (409)", async () => {
    const { id: tiny } = await createClass(coach.id, { capacity: 1 });
    expect((await bookAs(bob, tiny)).res.status).toBe(201);
    const { res, body } = await bookAs(alice, tiny);
    expect(res.status).toBe(409);
    expect(body.error).toBe("CLASS_FULL");
  });

  it("rejects a class that already started (409)", async () => {
    const { id: past } = await createClass(coach.id, { startsInMs: -60_000 });
    const { res, body } = await bookAs(alice, past);
    expect(res.status).toBe(409);
    expect(body.error).toBe("CLASS_STARTED");
  });

  it("rejects double booking (409), but allows rebooking after cancel; a repeated cancel is idempotent (200)", async () => {
    const first = await bookAs(alice);
    const { res, body } = await bookAs(alice);
    expect(res.status).toBe(409);
    expect(body.error).toBe("ALREADY_BOOKED");

    expect((await cancel(first.body.booking.id)).status).toBe(200);
    const again = await cancel(first.body.booking.id);
    expect(again.status).toBe(200);
    expect((await again.json()).booking).toMatchObject({ id: first.body.booking.id, status: "cancelled" });
    expect((await bookAs(alice)).res.status).toBe(201);
  });

  it("returns 404 for an unknown class", async () => {
    expect((await bookAs(alice, "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f")).res.status).toBe(404);
  });

  it("serializes on the class row lock: bookClass waits while another transaction holds the class row", async () => {
    let release!: () => void;
    let markLocked!: () => void;
    const released = new Promise<void>((r) => (release = r));
    const locked = new Promise<void>((r) => (markLocked = r));

    // FOR NO KEY UPDATE conflicts with bookClass's FOR UPDATE but not with the FK's KEY SHARE lock taken
    // by the booking INSERT, so this only blocks if bookClass really locks the class row.
    const holder = db.transaction(async (tx) => {
      await tx.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.id, classId)).for("no key update");
      markLocked();
      await released;
    });
    await locked;

    let settled = false;
    const attempt = bookClass({ id: alice.id, role: "member" }, { classId, idempotencyKey: newKey() }).finally(
      () => (settled = true),
    );
    await new Promise((r) => setTimeout(r, 400));
    const blocked = !settled; // must be blocked on the row lock
    release();
    await holder;
    expect(blocked).toBe(true);
    await expect(attempt).resolves.toMatchObject({ ok: true, data: { status: "booked" } });
  });

  it("concurrent bookings for the last seat: exactly one of many succeeds", async () => {
    const { id: lastSeat } = await createClass(coach.id, { capacity: 1 });
    const extra = await Promise.all(Array.from({ length: 6 }, () => createUser("member")));
    await Promise.all(extra.map((u) => createActiveMembership(u.id)));
    const contenders = [alice, bob, ...extra];

    const results = await Promise.all(
      contenders.map((u) => bookClass({ id: u.id, role: "member" }, { classId: lastSeat, idempotencyKey: newKey() })),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const rejected = results.filter((r) => !r.ok);
    expect(rejected).toHaveLength(contenders.length - 1);
    for (const r of rejected) expect(r).toMatchObject({ status: 409, code: "CLASS_FULL" });

    const [{ booked }] = await db
      .select({ booked: count() })
      .from(bookings)
      .where(and(eq(bookings.classId, lastSeat), eq(bookings.status, "booked")));
    expect(booked).toBe(1);
  });

  it("concurrent double booking by the same member (different keys): exactly one succeeds", async () => {
    const member = { id: alice.id, role: "member" as const };
    const results = await Promise.all([
      bookClass(member, { classId, idempotencyKey: newKey() }),
      bookClass(member, { classId, idempotencyKey: newKey() }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ status: 409, code: "ALREADY_BOOKED" });
  });
});
