import { describe, expect, it, vi } from "vitest";

// Avoid opening a real connection when the module loads.
vi.mock("ioredis", () => ({ Redis: vi.fn() }));
vi.mock("@/env", () => ({
  getEnv: () => ({ NODE_ENV: "test", REDIS_URL: "redis://localhost:6379" }),
}));

const { redisKey } = await import("./redis");

describe("redisKey", () => {
  it("builds namespaced keys", () => {
    expect(redisKey("rate-limit", "user_42")).toBe("app:rate-limit:user_42");
  });

  it("rejects segments that could escape the namespace", () => {
    expect(() => redisKey("session", "x:admin")).toThrow();
    expect(() => redisKey("", "1")).toThrow();
    expect(() => redisKey("a b", "1")).toThrow();
  });
});
