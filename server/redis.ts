import "server-only";
import { Redis } from "ioredis";
import { getEnv } from "@/env";

const globalForRedis = globalThis as unknown as { redis?: Redis };

export const redis = globalForRedis.redis ?? new Redis(getEnv().REDIS_URL, { maxRetriesPerRequest: 3 });
// Reuse across dev hot reloads only; tests need a fresh client per test file.
if (getEnv().NODE_ENV === "development") globalForRedis.redis = redis;

const SEGMENT = /^[a-z0-9_-]+$/i;

/** Builds a namespaced key `app:<domain>:<id>`. Always pair writes with a TTL. */
export function redisKey(domain: string, id: string): string {
  if (!SEGMENT.test(domain) || !SEGMENT.test(id)) {
    throw new Error("Invalid Redis key segment");
  }
  return `app:${domain}:${id}`;
}
