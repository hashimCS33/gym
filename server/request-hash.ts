import "server-only";
import { createHash } from "node:crypto";

export type IdempotencyScope = "booking.create" | "booking.cancel" | "account.create" | "membership.sell" | "membership.renew";

/** Stable JSON: object keys sorted recursively, so equal payloads always hash the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 of the scope plus the canonical, already-validated payload (never the raw request). */
export function requestHash(scope: IdempotencyScope, payload: Record<string, unknown>): string {
  return createHash("sha256").update(`${scope}\n${canonicalJson(payload)}`).digest("hex");
}
