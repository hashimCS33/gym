import { randomInt } from "node:crypto";

// Pure module: temporary passwords issued by the front desk (no server imports, unit-testable).

/** 31 characters: A–Z and 2–9 without I, L, O (and no 0/1), so a password read aloud or copied by hand survives. */
export const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** 16 × log2(31) ≈ 79 bits. */
export const TEMP_PASSWORD_LENGTH = 16;
export const TEMP_PASSWORD_TTL_MS = 72 * 60 * 60 * 1000;

/** CSPRNG, uniform per character (`randomInt` rejects biased draws). */
export function generateTemporaryPassword(): string {
  let out = "";
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  return out;
}

export function temporaryPasswordExpiry(issuedAt: Date): Date {
  return new Date(issuedAt.getTime() + TEMP_PASSWORD_TTL_MS);
}
