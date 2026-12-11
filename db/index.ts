import "server-only";
import { getEnv } from "@/env";
import { createDb } from "./client";

// Reuse one pool across dev hot reloads only. Tests and production get a fresh pool per module load.
const globalForDb = globalThis as unknown as { appDb?: ReturnType<typeof createDb> };

/** Connections in this process's Postgres pool. */
export const dbPoolMax = getEnv().DATABASE_POOL_MAX ?? 10;

const instance = globalForDb.appDb ?? createDb(getEnv().DATABASE_URL, { max: dbPoolMax });
if (getEnv().NODE_ENV === "development") globalForDb.appDb = instance;

export const db = instance.db;
export const pgClient = instance.client;
