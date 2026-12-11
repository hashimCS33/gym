// Guard: integration tests TRUNCATE and FLUSHDB, so only ever point them at disposable local targets.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function assertSafeTestTargets(env: Record<string, string | undefined>) {
  const dbUrl = env.DATABASE_URL_TEST;
  const redisUrl = env.REDIS_URL_TEST;
  if (!dbUrl || !redisUrl) {
    throw new Error("Integration tests need DATABASE_URL_TEST and REDIS_URL_TEST (see .env.example).");
  }

  const db = new URL(dbUrl);
  if (!LOCAL_HOSTS.has(db.hostname) || !db.pathname.slice(1).endsWith("_test")) {
    throw new Error("DATABASE_URL_TEST must be a local database whose name ends in _test.");
  }

  const redis = new URL(redisUrl);
  const index = Number(redis.pathname.slice(1));
  if (!LOCAL_HOSTS.has(redis.hostname) || !Number.isInteger(index) || index < 1) {
    throw new Error("REDIS_URL_TEST must be a local Redis with a non-zero DB index, e.g. redis://localhost:6379/1.");
  }

  return { dbUrl, redisUrl };
}
