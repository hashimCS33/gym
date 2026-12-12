import { describe, expect, it } from "vitest";
import { weeklyOccurrences } from "./class-series";

describe("weeklyOccurrences", () => {
  it("steps exactly 7 days, across month and year ends", () => {
    const start = new Date("2026-12-24T18:00:00Z");
    const end = new Date("2026-12-24T19:00:00Z");
    const out = weeklyOccurrences(start, end, 3);
    expect(out.map((o) => o.startsAt.toISOString())).toEqual(["2026-12-24T18:00:00.000Z", "2026-12-31T18:00:00.000Z", "2027-01-07T18:00:00.000Z"]);
    expect(out.every((o) => o.endsAt.getTime() - o.startsAt.getTime() === 60 * 60 * 1000)).toBe(true);
  });

  it("handles February in a leap year", () => {
    const out = weeklyOccurrences(new Date("2028-02-22T07:00:00Z"), new Date("2028-02-22T08:00:00Z"), 2);
    expect(out[1].startsAt.toISOString()).toBe("2028-02-29T07:00:00.000Z");
  });
});
