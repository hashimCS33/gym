import { describe, expect, it } from "vitest";
import { canonicalJson, requestHash } from "./request-hash";

describe("requestHash", () => {
  it("is independent of key order and ignores undefined fields", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: "s" } })).toBe('{"a":{"c":"s","d":[1,{"x":1,"y":2}]},"b":1}');
    expect(requestHash("booking.create", { classId: "a", extra: undefined })).toBe(requestHash("booking.create", { classId: "a" }));
  });

  it("differs by payload and by scope", () => {
    const base = requestHash("booking.create", { classId: "a" });
    expect(requestHash("booking.create", { classId: "b" })).not.toBe(base);
    expect(requestHash("booking.cancel", { classId: "a" })).not.toBe(base);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
  });
});
