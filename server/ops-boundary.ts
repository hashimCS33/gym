import "server-only";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import type { Role } from "@/db/schema/enums";
import { isOpsCode, opsFail, type OpsCode, type OpsFailure, type OpsResult } from "@/lib/ops-result";
import { requireRole, type SessionUser } from "@/server/auth/session";
import { AppError, safeErrorSummary } from "@/server/errors";
import { limitStaffMutation } from "@/server/rate-limit";

const BY_STATUS: Record<number, OpsCode> = { 400: "INVALID_REQUEST", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 429: "RATE_LIMITED" };
const ALIASES: Record<string, OpsCode> = { TOO_MANY_ATTEMPTS: "RATE_LIMITED" };

/** Client-safe failure for anything thrown below a Server Action. Unexpected errors are logged as a summary only. */
export function toOpsFailure(error: unknown): OpsFailure {
  unstable_rethrow(error);
  if (error instanceof AppError) {
    const code = error.code.toUpperCase();
    const known = isOpsCode(code) ? code : ALIASES[code];
    if (!known) console.warn("unmapped error code at the action boundary", { code: error.code, status: error.status });
    const mapped = known ?? BY_STATUS[error.status] ?? "INTERNAL_ERROR";
    const retryAfter = Number(error.headers["Retry-After"]);
    return opsFail(mapped, Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfter } : {});
  }
  if (error instanceof ZodError) {
    return opsFail("INVALID_REQUEST", { fields: [...new Set(error.issues.map((i) => i.path.join(".")).filter(Boolean))] });
  }
  console.error("staff action failed", safeErrorSummary(error));
  return opsFail("INTERNAL_ERROR");
}

type ActionOptions = {
  /** Roles let past the boundary (default staff and admin); the data layer re-checks the exact permission. */
  roles?: Role[];
  /** Per-user limiter (default: staff mutations, 60/min). */
  limit?: (userId: string) => Promise<OpsFailure | null>;
  /** Re-rendered after a success (default: the whole staff area). */
  revalidate?: () => void;
};

/**
 * Server Action boundary for the staff and coach areas: authenticate (the data layer re-checks permissions and
 * row scope) → rate-limit → run → typed result. Successful changes re-render the area.
 */
export async function runStaffAction<T>(op: (user: SessionUser) => Promise<OpsResult<T>>, options: ActionOptions = {}): Promise<OpsResult<T>> {
  const { roles = ["staff", "admin"], limit = limitStaffMutation, revalidate = () => revalidatePath("/staff", "layout") } = options;
  try {
    const user = await requireRole(...roles);
    const limited = await limit(user.id);
    if (limited) return limited;
    const result = await op(user);
    if (result.ok) {
      // The change is committed: a failed re-render must not report it as failed (the client would retry it).
      try {
        revalidate();
      } catch (error) {
        unstable_rethrow(error);
        console.error("staff action succeeded but revalidation failed", safeErrorSummary(error));
      }
    }
    return result;
  } catch (error) {
    return toOpsFailure(error);
  }
}
