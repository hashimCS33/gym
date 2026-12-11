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
