import { describe, expect, it } from "vitest";
import { assertSafeTestTargets } from "./targets";

const ok = {
  DATABASE_URL_TEST: "postgres://u:p@localhost:5433/gym_test",
  REDIS_URL_TEST: "redis://localhost:6379/1",
};

describe("assertSafeTestTargets", () => {
  it("accepts local *_test databases and a non-zero Redis DB", () => {
    expect(assertSafeTestTargets(ok)).toEqual({ dbUrl: ok.DATABASE_URL_TEST, redisUrl: ok.REDIS_URL_TEST });
  });

  it.each([
    [{ ...ok, DATABASE_URL_TEST: undefined }],
    [{ ...ok, DATABASE_URL_TEST: "postgres://u:p@db.example.com:5432/gym_test" }],
    [{ ...ok, DATABASE_URL_TEST: "postgres://u:p@localhost:5432/gym" }],
    [{ ...ok, REDIS_URL_TEST: "redis://localhost:6379" }],
    [{ ...ok, REDIS_URL_TEST: "redis://localhost:6379/0" }],
    [{ ...ok, REDIS_URL_TEST: "redis://cache.example.com:6379/1" }],
  ])("refuses unsafe targets %#", (env) => {
    expect(() => assertSafeTestTargets(env)).toThrow();
  });
});
