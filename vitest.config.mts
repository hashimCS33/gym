import "dotenv/config";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const sharedExclude = ["node_modules/**", ".next/**"];

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      // `server-only` throws outside the React Server runtime; stub it for tests.
      "server-only": fileURLToPath(new URL("./test/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["**/*.test.ts"],
          exclude: [...sharedExclude, "**/*.int.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "ui",
          environment: "jsdom",
          include: ["**/*.test.tsx"],
          exclude: sharedExclude,
          setupFiles: ["./test/ui/setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["**/*.int.test.ts"],
          exclude: sharedExclude,
          globalSetup: ["./test/integration/global-setup.ts"],
          setupFiles: ["./test/integration/setup.ts"],
          // One shared test DB + Redis DB: run files sequentially.
          fileParallelism: false,
          testTimeout: 20_000,
          hookTimeout: 30_000,
          // App code reads DATABASE_URL / REDIS_URL via getEnv(); point them at the test targets.
          env: {
            NODE_ENV: "test",
            DATABASE_URL: process.env.DATABASE_URL_TEST ?? "",
            REDIS_URL: process.env.REDIS_URL_TEST ?? "",
            // Concurrency tests fire 10+ transactions at once; each needs its own connection.
            DATABASE_POOL_MAX: "20",
          },
        },
      },
    ],
  },
});
