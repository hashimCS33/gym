import "server-only";
import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, forbidden, safeErrorSummary } from "@/server/errors";

export type IdContext = { params: Promise<{ id: string }> };
type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated Route Handlers (Server Actions have Next's built-in check).
 * Browsers send Origin / Sec-Fetch-Site on cross-site requests and scripts cannot forge them.
 */
function assertSameOrigin(req: Request): void {
  if (SAFE_METHODS.has(req.method)) return;
  if (req.headers.get("sec-fetch-site") === "cross-site") throw forbidden();
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw forbidden();
  }
  if (originHost !== host) throw forbidden();
}

function toErrorResponse(req: Request, error: unknown): Response {
  if (error instanceof AppError) {
    return NextResponse.json({ error: error.code }, { status: error.status, headers: error.headers });
  }
  if (error instanceof ZodError) {
    const fields = [...new Set(error.issues.map((i) => i.path.join(".")))];
    return NextResponse.json({ error: "invalid_request", fields }, { status: 400 });
  }
  // Summary only: Drizzle messages embed the query and its params (hashes, emails). No query string either.
  console.error("Unhandled route error", { method: req.method, path: new URL(req.url).pathname, ...safeErrorSummary(error) });
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

/** Wraps a Route Handler: origin check, typed error mapping, generic 500s. */
export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      assertSameOrigin(req);
      return await handler(req, ctx);
    } catch (error) {
      // Let Next.js control-flow errors through (prerender interrupts, redirect, notFound, dynamic usage).
      unstable_rethrow(error);
      return toErrorResponse(req, error);
    }
  };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, "invalid_json");
  }
}

/**
 * Best-effort client IP for rate limiting. Uses the RIGHTMOST X-Forwarded-For entry: the one appended
 * by the nearest proxy. The leftmost entry is client-controlled whenever a proxy appends (nginx default),
 * which would let attackers rotate fake IPs to evade limits. Login is also capped per email (rate-limit.ts),
 * so a forged IP can never lift the per-account limit.
 */
export function clientIp(headers: Headers): string {
  const hops = headers.get("x-forwarded-for")?.split(",").map((h) => h.trim()).filter(Boolean) ?? [];
  return (hops.at(-1) || headers.get("x-real-ip") || "unknown").slice(0, 64);
}
