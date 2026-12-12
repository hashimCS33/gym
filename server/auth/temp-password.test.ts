import { describe, expect, it } from "vitest";
import {
  generateTemporaryPassword,
  TEMP_PASSWORD_ALPHABET,
  TEMP_PASSWORD_LENGTH,
  TEMP_PASSWORD_TTL_MS,
  temporaryPasswordExpiry,
} from "./temp-password";

describe("temporary passwords", () => {
  it("use a 31-character alphabet without look-alike characters", () => {
    expect(TEMP_PASSWORD_ALPHABET).toHaveLength(31);
    expect(new Set(TEMP_PASSWORD_ALPHABET).size).toBe(31);
    for (const ambiguous of ["0", "O", "1", "I", "L", "l", "o"]) expect(TEMP_PASSWORD_ALPHABET).not.toContain(ambiguous);
  });

  it("are 16 characters drawn only from that alphabet, and unique", () => {
    const passwords = Array.from({ length: 500 }, generateTemporaryPassword);
    expect(new Set(passwords).size).toBe(500);
    for (const p of passwords) {
      expect(p).toHaveLength(TEMP_PASSWORD_LENGTH);
      expect(TEMP_PASSWORD_LENGTH).toBe(16);
      for (const c of p) expect(TEMP_PASSWORD_ALPHABET).toContain(c);
    }
  });

  it("use every alphabet character (no modulo-truncated tail)", () => {
    const seen = new Set(Array.from({ length: 400 }, generateTemporaryPassword).join(""));
    expect(seen.size).toBe(31);
  });

  it("expire 72 hours after issue", () => {
    expect(TEMP_PASSWORD_TTL_MS).toBe(72 * 60 * 60 * 1000);
    const now = new Date("2026-12-12T10:00:00Z");
    expect(temporaryPasswordExpiry(now).toISOString()).toBe("2026-12-15T10:00:00.000Z");
  });
});
