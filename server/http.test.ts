import { inspect } from "node:util";
import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AppError } from "./errors";
import { clientIp, route } from "./http";

const req = (method: string, headers: Record<string, string> = {}) =>
  new Request("http://gym.test/api/x", { method, headers: { host: "gym.test", ...headers } });

describe("route()", () => {
  it("maps AppError to its status, code and headers", async () => {
    const handler = route(async () => {
      throw new AppError(429, "too_many_attempts", { "Retry-After": "60" });
    });
    const res = await handler(req("GET"), undefined);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(await res.json()).toEqual({ error: "too_many_attempts" });
  });

  it("maps ZodError to 400 with field paths only", async () => {
    const handler = route(async () => {
      z.strictObject({ email: z.email() }).parse({ email: "x" });
      return new Response();
    });
    const res = await handler(req("GET"), undefined);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request", fields: ["email"] });
  });

  it("hides unexpected errors behind a generic 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await route(async () => {
      throw new Error("db password is hunter2");
    })(req("GET"), undefined);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("hunter2");
    spy.mockRestore();
  });

  it("logs only a safe summary of unexpected errors: no query, params or query string (regression)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const drizzleError = Object.assign(
      new Error('Failed query: update "users" set "password_hash" = $1 where "email" = $2\nparams: $argon2id$v=19$secret,alice@gym.local'),
      { cause: { code: "23505", constraint_name: "users_email_lower_uniq", detail: "Key (email)=(alice@gym.local)" } },
    );
    const res = await route(async () => {
      throw drizzleError;
    })(new Request("http://gym.test/api/x?email=alice@gym.local", { method: "POST", headers: { host: "gym.test" } }), undefined);

    expect(res.status).toBe(500);
    const logged = inspect(spy.mock.calls, { depth: 10 });
    expect(logged).not.toMatch(/argon2|Failed query|password_hash|alice@gym\.local|params/);
    expect(spy).toHaveBeenCalledWith("Unhandled route error", {
      method: "POST",
      path: "/api/x",
      name: "Error",
      pgCode: "23505",
      constraint: "users_email_lower_uniq",
    });
    spy.mockRestore();
  });

  it("rethrows Next.js control-flow errors instead of turning them into 500s (regression)", async () => {
    const handler = route(async () => redirect("/login"));
    await expect(handler(req("GET"), undefined)).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  });

  it("blocks cross-origin state-changing requests, allows same-origin and safe methods", async () => {
    const ok = route(async () => new Response("ok"));
    expect((await ok(req("POST", { origin: "https://evil.example" }), undefined)).status).toBe(403);
    expect((await ok(req("POST", { "sec-fetch-site": "cross-site" }), undefined)).status).toBe(403);
    expect((await ok(req("POST", { origin: "null" }), undefined)).status).toBe(403);
    expect((await ok(req("POST", { origin: "http://gym.test" }), undefined)).status).toBe(200);
    expect((await ok(req("POST"), undefined)).status).toBe(200);
    expect((await ok(req("GET", { origin: "https://evil.example" }), undefined)).status).toBe(200);
  });
});

describe("clientIp", () => {
  it("uses the rightmost (proxy-appended) X-Forwarded-For hop, ignoring client-forged left entries (regression)", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.1" }))).toBe("203.0.113.1");
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.1" }))).toBe("203.0.113.1");
    expect(clientIp(new Headers({ "x-forwarded-for": " , " , "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
  });

  it("caps the length and falls back to unknown", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "x".repeat(500) }))).toHaveLength(64);
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("clientIp with TRUSTED_PROXY_HOPS", () => {
  const xff = (value: string, extra: Record<string, string> = {}) => new Headers({ "x-forwarded-for": value, ...extra });

  it("1 hop (default) takes the rightmost entry", () => {
    expect(clientIp(xff("6.6.6.6, 203.0.113.1"), 1)).toBe("203.0.113.1");
  });

  it("2 hops take the entry appended by the outer trusted proxy, ignoring forged left entries", () => {
    // client forged 6.6.6.6; edge proxy appended the real client 198.51.100.7; inner proxy appended the edge.
    expect(clientIp(xff("6.6.6.6, 198.51.100.7, 10.0.0.2"), 2)).toBe("198.51.100.7");
  });

  it("uses the leftmost entry when there are fewer entries than trusted hops (misconfiguration)", () => {
    expect(clientIp(xff("198.51.100.7"), 3)).toBe("198.51.100.7");
  });

  it("0 hops ignores X-Forwarded-For entirely", () => {
    expect(clientIp(xff("6.6.6.6, 203.0.113.1"), 0)).toBe("unknown");
    expect(clientIp(xff("6.6.6.6", { "x-real-ip": "198.51.100.2" }), 0)).toBe("198.51.100.2");
  });
});
