import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "../../db/client";
import { assertSafeTestTargets } from "./targets";

/** Runs once before the integration project: applies all migrations to the test database. */
export default async function setup() {
  const { dbUrl } = assertSafeTestTargets(process.env);
  const { client, db } = createDb(dbUrl, { max: 1 });
  try {
    await client`SET client_min_messages TO WARNING`;
    await migrate(db, { migrationsFolder: "./drizzle" });
  } finally {
    await client.end();
  }
}
