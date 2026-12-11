import { hash, verify } from "@node-rs/argon2";

// Pure module (no `server-only`, no secrets): also used by the seed script.
// @node-rs/argon2 defaults to Argon2id, m=19456 KiB, t=2, p=1 (OWASP minimum). Its `Algorithm`
// const enum can't be imported under `isolatedModules`, so the variant is asserted in tests.

export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

/** Constant-time verification (inside argon2). Returns false on malformed hashes instead of throwing. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Valid Argon2id hash of a random string. Verified against when the email is unknown so
// that "no such user" takes as long as "wrong password" (prevents user enumeration by timing).
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hash(crypto.randomUUID());
  return dummyHash;
}
