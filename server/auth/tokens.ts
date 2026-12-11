import { createHash, randomBytes } from "node:crypto";

// Pure module: session token generation and hashing.

const TOKEN_BYTES = 32;
/** base64url of 32 bytes = 43 chars. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function isWellFormedToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

/** Only this hash is stored server-side; the raw token lives only in the cookie. */
export function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
