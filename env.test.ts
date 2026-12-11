import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "./env.schema";

const valid = {
  DATABASE_URL: "postgres://gym:pw@localhost:5432/gym",
  REDIS_URL: "redis://localhost:6379",
};

describe("parseEnv", () => {
  it("accepts a valid env and defaults NODE_ENV", () => {
    expect(parseEnv(valid)).toEqual({ ...valid, NODE_ENV: "development" });
  });

  it("strips unrelated variables", () => {
    expect(parseEnv({ ...valid, PATH: "/usr/bin" })).not.toHaveProperty("PATH");
  });

  it("rejects missing variables and names them", () => {
    expect(() => parseEnv({ DATABASE_URL: valid.DATABASE_URL })).toThrow(/REDIS_URL/);
  });

  it("rejects wrong URL protocols", () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: "mysql://x@localhost/db" })).toThrow(/DATABASE_URL/);
  });

  it("does not echo secret values in errors", () => {
    const secret = "super-secret-password";
    expect(() => parseEnv({ ...valid, REDIS_URL: `http://:${secret}@host` })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(secret) }),
    );
  });
});

describe("getEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("parses process.env once and caches the result", async () => {
    vi.stubEnv("DATABASE_URL", valid.DATABASE_URL);
    vi.stubEnv("REDIS_URL", valid.REDIS_URL);
    vi.stubEnv("NODE_ENV", "test");
    const { getEnv } = await import("./env");

    const first = getEnv();
    expect(first).toEqual({ ...valid, NODE_ENV: "test" });

    vi.stubEnv("REDIS_URL", "redis://changed:6379");
    expect(getEnv()).toBe(first);
  });

  it("throws when process.env is invalid", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("REDIS_URL", valid.REDIS_URL);
    const { getEnv } = await import("./env");
    expect(() => getEnv()).toThrow(/DATABASE_URL/);
  });
});

describe("DATABASE_POOL_MAX", () => {
  it("is optional and coerced to a bounded integer", () => {
    expect(parseEnv(valid).DATABASE_POOL_MAX).toBeUndefined();
    expect(parseEnv({ ...valid, DATABASE_POOL_MAX: "20" }).DATABASE_POOL_MAX).toBe(20);
    expect(() => parseEnv({ ...valid, DATABASE_POOL_MAX: "0" })).toThrow(/DATABASE_POOL_MAX/);
    expect(() => parseEnv({ ...valid, DATABASE_POOL_MAX: "abc" })).toThrow(/DATABASE_POOL_MAX/);
  });
});
