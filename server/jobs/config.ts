// Pure constants (no DB/Redis imports): shared by `instrumentation.ts` and the job modules.

/** How often each server instance attempts the idempotency-key purge. */
export const IDEMPOTENCY_PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** How often each server instance attempts membership expiry and auto-resume. */
export const MEMBERSHIP_MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;
