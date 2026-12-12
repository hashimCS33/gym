import { describe, expect, it } from "vitest";
import { dayKey, dayRange, durationMinutes, isoWeek, nextDays, timeOfDay, weekLabel, weekdayShort, zonedTime } from "./gym-time";

describe("gym time helpers", () => {
  it("buckets instants into the zone's calendar day", () => {
    const instant = new Date("2026-12-11T23:30:00Z");
    expect(dayKey(instant, "UTC")).toBe("2026-12-11");
    expect(dayKey(instant, "Asia/Riyadh")).toBe("2026-12-12"); // UTC+3
    expect(dayKey(instant, "America/New_York")).toBe("2026-12-11");
  });

  it("dayRange covers exactly one local day, including across DST changes", () => {
    expect(dayRange("2026-12-11", "UTC")).toEqual({
      from: new Date("2026-12-11T00:00:00Z"),
      to: new Date("2026-12-12T00:00:00Z"),
    });
    expect(dayRange("2026-12-11", "Asia/Riyadh").from).toEqual(new Date("2026-12-10T21:00:00Z"));
    // US spring-forward day is 23 hours long.
    const { from, to } = dayRange("2026-03-08", "America/New_York");
    expect(from).toEqual(new Date("2026-03-08T05:00:00Z"));
    expect(to.getTime() - from.getTime()).toBe(23 * 60 * 60 * 1000);
  });

  it("lists consecutive days across month and year ends", () => {
    expect(nextDays("2026-12-30", 4)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("labels weeks and days", () => {
    expect(weekdayShort("2026-12-11")).toBe("Fri");
    expect(isoWeek("2026-12-11")).toBe(50);
    expect(isoWeek("2027-01-01")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
    expect(weekLabel(nextDays("2026-12-11", 7))).toBe("Week 50 · Dec 11 – 17");
    expect(weekLabel(nextDays("2026-12-29", 7))).toBe("Week 53 · Dec 29 – Jan 4");
  });

  it("formats times in the zone and durations in minutes", () => {
    const start = new Date("2026-12-11T07:00:00Z");
    expect(timeOfDay(start, "UTC")).toBe("07:00");
    expect(timeOfDay(start, "Asia/Riyadh")).toBe("10:00");
    expect(durationMinutes(start, new Date("2026-12-11T07:45:00Z"))).toBe(45);
  });
});

describe("zonedTime", () => {
  it("turns a gym-local day and HH:MM into an instant", () => {
    expect(zonedTime("2026-12-31", "18:30").toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(zonedTime("2026-03-29", "07:00", "Europe/Berlin").toISOString()).toBe("2026-03-29T05:00:00.000Z");
  });
});
