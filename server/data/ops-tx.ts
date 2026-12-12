import "server-only";
import { OPS_CODE_STATUS, opsFail, type OpsCode, type OpsFailure } from "@/lib/ops-result";
import { AppError } from "@/server/errors";

/** BUSY / mismatch results for `withIdempotentTx` and `withLockedTx` on front-desk operations. */
export const opsTxResults = {
  busy: (): OpsFailure => opsFail("BUSY", { retryAfter: 1 }),
  mismatch: (): OpsFailure => opsFail("IDEMPOTENCY_MISMATCH"),
};

type ThrowableCode = { [K in OpsCode]: (typeof OPS_CODE_STATUS)[K] extends 400 | 401 | 403 | 404 | 409 | 422 | 429 ? K : never }[OpsCode];

/** Transient contention (lock or statement timeout, queue full) for operations that throw instead of returning a result. */
export function busyError(): AppError {
  return new AppError(503, "busy", { "Retry-After": "1" });
}

/** Business rejection of a non-idempotent operation: thrown, so the transaction rolls back (nothing to store). */
export function opsError(code: ThrowableCode): AppError {
  return new AppError(OPS_CODE_STATUS[code] as 400 | 401 | 403 | 404 | 409 | 422 | 429, code.toLowerCase());
}
