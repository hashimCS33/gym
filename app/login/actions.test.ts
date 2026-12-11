import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: vi.fn() }),
  headers: async () => new Headers(),
}));

const login = vi.fn();
vi.mock("@/server/auth/service", () => ({ login: (...args: unknown[]) => login(...args), logout: vi.fn() }));

const { loginAction } = await import("./actions");

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

afterEach(() => vi.restoreAllMocks());

describe("loginAction", () => {
  it("returns a generic message and logs only a safe summary of unexpected errors (regression)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    login.mockRejectedValueOnce(
      Object.assign(new Error('Failed query: select "password_hash" from "users" where lower("email") = $1\nparams: alice@gym.local'), {
        cause: { code: "57P01" },
      }),
    );

    const state = await loginAction({ status: "idle" }, form({ email: "alice@gym.local", password: "hunter2-hunter2" }));

    expect(state).toEqual({ status: "error", message: "Something went wrong." });
    expect(inspect(spy.mock.calls, { depth: 10 })).not.toMatch(/Failed query|password_hash|alice@gym\.local|hunter2/);
    expect(spy).toHaveBeenCalledWith("loginAction failed", { name: "Error", pgCode: "57P01", constraint: undefined });
  });
});
