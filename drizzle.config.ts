import "dotenv/config";
import { defineConfig } from "drizzle-kit";
// Import the pure schema: `./env` is server-only and throws in plain Node.
import { parseEnv } from "./env.schema";

export default defineConfig({
  dialect: "postgresql",
  schema: "./db/schema/index.ts",
  out: "./drizzle",
  dbCredentials: { url: parseEnv(process.env).DATABASE_URL },
  strict: true,
  verbose: true,
});
