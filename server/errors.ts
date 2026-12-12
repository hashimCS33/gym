/** Expected, client-safe failure. `code` is returned to the client; never put internals in it. */
export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503,
    readonly code: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(code);
    this.name = "AppError";
  }
}

export const unauthenticated = () => new AppError(401, "unauthenticated");
export const forbidden = () => new AppError(403, "forbidden");
export const notFound = () => new AppError(404, "not_found");

/** Postgres unique violation (23505) on a specific constraint, unwrapping DrizzleQueryError. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const e = current as { code?: string; constraint_name?: string; cause?: unknown };
    if (e.code === "23505" && e.constraint_name === constraint) return true;
    current = e.cause;
  }
  return false;
}

/** Postgres SQLSTATE of an error, unwrapping DrizzleQueryError causes. */
export function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Log-safe summary of an unexpected error: name, SQLSTATE and constraint only. Drizzle's error messages
 * embed the failed query and its parameters (which can include hashes or personal data), so never log them.
 */
export function safeErrorSummary(error: unknown): { name: string; pgCode?: string; constraint?: string } {
  const name = error instanceof Error ? error.name : typeof error;
  let constraint: string | undefined;
  let current: unknown = error;
  for (let depth = 0; current && depth < 5 && !constraint; depth++) {
    const c = (current as { constraint_name?: unknown }).constraint_name;
    if (typeof c === "string") constraint = c;
    current = (current as { cause?: unknown }).cause;
  }
  return { name, pgCode: pgErrorCode(error), constraint };
}
