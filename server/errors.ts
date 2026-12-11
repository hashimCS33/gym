/** Expected, client-safe failure. `code` is returned to the client; never put internals in it. */
export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429,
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
