import { afterAll, beforeEach, vi } from "vitest";
import { requestCookies } from "./request-cookies";
import { resetState } from "./helpers";

vi.mock("next/headers", async () => {
  const { cookieStore } = await import("./request-cookies");
  return {
    cookies: async () => cookieStore(),
    headers: async () => new Headers(),
  };
});

// Route Handlers and Server Actions call revalidatePath, which needs a Next.js request context.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

beforeEach(async () => {
  requestCookies.clear();
  await resetState();
});

afterAll(async () => {
  const [{ pgClient }, { redis }] = await Promise.all([import("@/db"), import("@/server/redis")]);
  await pgClient.end();
  redis.disconnect();
});
