import { describe, expect, it } from "vitest";
import { createUser, jsonRequest, signInPendingPasswordChange } from "./helpers";

// Every Route Handler and every exported Server Action, found by file convention, so new endpoints are covered
// automatically. Signed out → 401 / UNAUTHENTICATED; a temporary-password session → password_change_required
// (or a non-ok result for booking actions), except the allowlist below.
const routeModules = import.meta.glob<Record<string, unknown>>("/app/**/route.ts", { eager: true });
const actionModules = import.meta.glob<Record<string, unknown>>("/app/**/actions.ts", { eager: true });

const PUBLIC_ROUTES = new Set(["POST /app/api/auth/login/route.ts", "POST /app/api/auth/logout/route.ts"]);
const PENDING_ALLOWED_ROUTES = new Set(["POST /app/api/account/password/route.ts"]);
const PUBLIC_ACTIONS = new Set(["/app/login/actions.ts#loginAction", "/app/login/actions.ts#logoutAction", "/app/account/actions.ts#signOutAction"]);
const PENDING_ALLOWED_ACTIONS = new Set(["/app/account/actions.ts#changePasswordAction"]);
const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"];

const uuid = "00000000-0000-4000-8000-000000000000";
const ctx = { params: Promise.resolve({ id: uuid }) };

const routes = Object.entries(routeModules).flatMap(([file, mod]) =>
  METHODS.filter((m) => typeof mod[m] === "function").map((m) => ({ key: `${m} ${file}`, method: m, file, handler: mod[m] as (req: Request, ctx: unknown) => Promise<Response> })),
);
const actions = Object.entries(actionModules).flatMap(([file, mod]) =>
  Object.entries(mod)
    .filter(([, v]) => typeof v === "function")
    .map(([name, fn]) => ({ key: `${file}#${name}`, fn: fn as (...args: unknown[]) => Promise<unknown> })),
);

/** Plausible arguments: auth must be decided before any of them is looked at. */
const actionArgs = [uuid, { idempotencyKey: uuid, classId: uuid, bookingId: uuid }, new FormData()];

function outcome(value: unknown): string {
  if (value && typeof value === "object" && "code" in value) return String((value as { code: unknown }).code);
  if (value && typeof value === "object" && "status" in value) return String((value as { status: unknown }).status);
  return JSON.stringify(value);
}

describe("boundary sweep", () => {
  it("finds the endpoints", () => {
    expect(routes.length).toBeGreaterThanOrEqual(12);
    expect(actions.length).toBeGreaterThanOrEqual(10);
  });

  it.each(routes.filter((r) => !PUBLIC_ROUTES.has(r.key)).map((r) => [r.key, r] as const))("%s: signed out → 401", async (_key, r) => {
    const res = await r.handler(jsonRequest(r.method, "/x", r.method === "GET" ? undefined : {}), ctx);
    expect(res.status).toBe(401);
  });

  it.each(routes.filter((r) => !PUBLIC_ROUTES.has(r.key) && !PENDING_ALLOWED_ROUTES.has(r.key)).map((r) => [r.key, r] as const))(
    "%s: temporary-password session → 403 password_change_required",
    async (_key, r) => {
      await signInPendingPasswordChange(await createUser("admin"));
      const res = await r.handler(jsonRequest(r.method, "/x", r.method === "GET" ? undefined : {}), ctx);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "password_change_required" });
    },
  );

  it.each(actions.filter((a) => !PUBLIC_ACTIONS.has(a.key)).map((a) => [a.key, a] as const))("%s: signed out → UNAUTHENTICATED", async (key, a) => {
    const result = key.endsWith("#changePasswordAction") ? await a.fn({ status: "idle" }, new FormData()) : await a.fn(...actionArgs);
    expect(["UNAUTHENTICATED", "unauthenticated"]).toContain(outcome(result));
  });

  it.each(actions.filter((a) => !PUBLIC_ACTIONS.has(a.key) && !PENDING_ALLOWED_ACTIONS.has(a.key)).map((a) => [a.key, a] as const))(
    "%s: temporary-password session is refused",
    async (key, a) => {
      await signInPendingPasswordChange(await createUser(key.includes("(member)") ? "member" : "admin"));
      const result = await a.fn(...actionArgs);
      // Booking results have no such code: they must fail closed (FORBIDDEN) without touching data.
      expect(key.includes("(member)") ? ["FORBIDDEN"] : ["PASSWORD_CHANGE_REQUIRED"]).toContain(outcome(result));
    },
  );
});
