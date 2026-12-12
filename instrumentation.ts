// Runs once per server instance at startup (Next.js instrumentation hook).

/** Delay before the first run, so startup and readiness checks are never slowed by maintenance work. */
const INITIAL_DELAY_MS = 60_000;

export async function register() {
  // `NEXT_RUNTIME` is a build-time constant Next.js sets per bundle (not configuration), and this check is the
  // documented way to keep Node-only code out of the Edge bundle, so it is read directly, not via getEnv().
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [{ scheduleRecurring }, { IDEMPOTENCY_PURGE_INTERVAL_MS, MEMBERSHIP_MAINTENANCE_INTERVAL_MS }] = await Promise.all([
    import("@/server/jobs/schedule"),
    import("@/server/jobs/config"),
  ]);
  scheduleRecurring(
    "idempotency-purge",
    // Loaded lazily: the DB and Redis clients are only created when the job first runs.
    async () => (await import("@/server/jobs/idempotency-purge")).runIdempotencyPurge(),
    { initialDelayMs: INITIAL_DELAY_MS, intervalMs: IDEMPOTENCY_PURGE_INTERVAL_MS },
  );
  scheduleRecurring(
    "membership-maintenance",
    async () => (await import("@/server/jobs/membership-maintenance")).runMembershipMaintenance(),
    { initialDelayMs: INITIAL_DELAY_MS, intervalMs: MEMBERSHIP_MAINTENANCE_INTERVAL_MS },
  );
}
