import { z } from "zod";

// Pure schema + parser: no `server-only`, so drizzle-kit (plain Node) and unit tests can import it.
// App code must read env via `getEnv()` from `@/env`, never from this file.
// Not `.strict()`: process.env always contains unrelated system variables; unknown keys are stripped.
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Postgres pool size. Optional; `db/index.ts` falls back to 10. Integration tests raise it for real parallelism. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).optional(),
  /**
   * Reverse proxies in front of the app that append to X-Forwarded-For. Optional; `clientIp()` falls back to 1.
   * 0 = no trusted proxy (X-Forwarded-For is ignored). Must match the deployment, or rate limits key on forgeable IPs.
   */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Report key names only, never values.
    const keys = [...new Set(result.error.issues.map((i) => i.path.join(".")))];
    throw new Error(`Invalid environment variables: ${keys.join(", ")}`);
  }
  return result.data;
}
