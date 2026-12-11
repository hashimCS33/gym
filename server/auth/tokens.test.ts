import { describe, expect, it } from "vitest";
import { generateSessionToken, hashToken, isWellFormedToken } from "./tokens";

describe("session tokens", () => {
  it("are 32 random bytes, base64url encoded, and unique", () => {
    const tokens = new Set(Array.from({ length: 100 }, generateSessionToken));
    expect(tokens.size).toBe(100);
    for (const t of tokens) {
      expect(Buffer.from(t, "base64url")).toHaveLength(32);
      expect(isWellFormedToken(t)).toBe(true);
    }
  });

  it("rejects malformed tokens before any lookup", () => {
    for (const bad of ["", "abc", `${generateSessionToken()}=`, "a".repeat(42), "a".repeat(42) + "!"]) {
      expect(isWellFormedToken(bad)).toBe(false);
    }
  });

  it("hashes deterministically to sha256 hex, never echoing the token", () => {
    const token = generateSessionToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
