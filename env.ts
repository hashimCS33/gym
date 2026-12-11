import "server-only";
import { parseEnv, type Env } from "./env.schema";

export type { Env };

let cached: Env | undefined;

/** Validated server env. Lazy, so importing this module never crashes builds or tests. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
