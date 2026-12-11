import { beforeEach, describe, expect, it } from "vitest";
import { GET as rosterGET } from "@/app/api/classes/[id]/roster/route";
import { POST as classesPOST } from "@/app/api/classes/route";
import { POST as bookingsPOST } from "@/app/api/bookings/route";
import { createActiveMembership, createClass, createUser, idCtx, jsonRequest, signIn, signOutLocally } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;

const HOUR = 60 * 60 * 1000;
const create = (body: unknown) => classesPOST(jsonRequest("POST", "/api/classes", body), undefined);
const roster = (id: string) => rosterGET(jsonRequest("GET", `/api/classes/${id}/roster`), idCtx(id));

let admin: U, coach: U, otherCoach: U, member: U;

beforeEach(async () => {
  [admin, coach, otherCoach, member] = await Promise.all([
    createUser("admin"),
    createUser("coach"),
    createUser("coach"),
    createUser("member"),
  ]);
});

const validClass = () => ({
  title: "Boxing",
  coachId: coach.id,
  startsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
  endsAt: new Date(Date.now() + 25 * HOUR).toISOString(),
  capacity: 8,
});

describe("createClass (admin only)", () => {
  it("lets an admin create a class (201)", async () => {
    await signIn(admin);
    const res = await create(validClass());
    expect(res.status).toBe(201);
    expect((await res.json()).class).toMatchObject({ title: "Boxing", coachId: coach.id, capacity: 8 });
  });

  it("returns 401 unauthenticated and 403 for members and coaches", async () => {
    signOutLocally();
    expect((await create(validClass())).status).toBe(401);
    await signIn(member);
    expect((await create(validClass())).status).toBe(403);
    await signIn(coach);
    expect((await create(validClass())).status).toBe(403);
  });

  it("validates input: 400 for bad/extra fields, 422 for non-coach or past start", async () => {
    await signIn(admin);
    expect((await create({ ...validClass(), capacity: 0 })).status).toBe(400);
    expect((await create({ ...validClass(), id: "x" })).status).toBe(400);
    expect((await create({ ...validClass(), coachId: member.id })).status).toBe(422);
    expect(
      (
        await create({
          ...validClass(),
          startsAt: new Date(Date.now() - HOUR).toISOString(),
          endsAt: new Date(Date.now() + HOUR).toISOString(),
        })
      ).status,
    ).toBe(422);
  });
});

describe("listMyClassRoster", () => {
  async function classWithBooking() {
    const { id } = await createClass(coach.id);
    await createActiveMembership(member.id);
    await signIn(member);
    expect((await bookingsPOST(jsonRequest("POST", "/api/bookings", { classId: id }), undefined)).status).toBe(201);
    return id;
  }

  it("shows the coach the booked members of their own class, without emails or hashes", async () => {
    const id = await classWithBooking();
    await signIn(coach);
    const res = await roster(id);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.roster).toEqual([expect.objectContaining({ userId: member.id, name: expect.any(String) })]);
    expect(JSON.stringify(body)).not.toMatch(/email|password/i);
  });

  it("returns 404 when a coach asks for another coach's class", async () => {
    const id = await classWithBooking();
    await signIn(otherCoach);
    expect((await roster(id)).status).toBe(404);
  });

  it("returns 401 unauthenticated and 403 for members", async () => {
    const id = await classWithBooking();
    signOutLocally();
    expect((await roster(id)).status).toBe(401);
    await signIn(member);
    expect((await roster(id)).status).toBe(403);
  });

  it("admins can read any roster (explicit :any permission)", async () => {
    const id = await classWithBooking();
    await signIn(admin);
    expect((await roster(id)).status).toBe(200);
  });

  it("malformed or unknown class ids are 404", async () => {
    await signIn(coach);
    expect((await roster("nope")).status).toBe(404);
    expect((await roster("3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f")).status).toBe(404);
  });
});
