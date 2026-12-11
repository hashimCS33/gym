import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getEnv } from "@/env";
import * as schema from "./schema";

// Reuse one connection pool across dev hot reloads.
const globalForDb = globalThis as unknown as { pgClient?: ReturnType<typeof postgres> };

const client = globalForDb.pgClient ?? postgres(getEnv().DATABASE_URL, { max: 10 });
if (getEnv().NODE_ENV !== "production") globalForDb.pgClient = client;

export const db = drizzle({ client, schema });
