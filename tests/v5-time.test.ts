import { describe, expect, it } from "vitest";
import {
  addDaysToKey,
  deviceTimeZone,
  formatTime12h,
  isValidTimeZone,
  joinTime12h,
  localDateInZone,
  localTimeInZone,
  parseTime12hInput,
  resolveLocalTime,
  splitTime12h,
  wallClockInZone,
} from "../src/lib/localTime";

describe("12-hour meal times", () => {
  it.each([
    ["00:00", "12:00 AM"],
    ["08:05", "8:05 AM"],
    ["12:00", "12:00 PM"],
    ["18:30", "6:30 PM"],
    ["23:59", "11:59 PM"],
  ])("round-trips %s as %s", (stored, label) => {
    expect(formatTime12h(stored)).toBe(label);
    expect(parseTime12hInput(label.toLowerCase())).toBe(stored);
    const { hour12, minute, period } = splitTime12h(stored)!;
    expect(joinTime12h(hour12, minute, period)).toBe(stored);
  });

  it("accepts saved clock values and rejects invalid 12-hour input", () => {
    expect(parseTime12hInput("18:30")).toBe("18:30");
    expect(parseTime12hInput(" 8 pm ")).toBe("20:00");
    for (const invalid of ["8: PM", "13:00 PM", "8:60 AM", "0:30 AM", "25:00", ""]) {
      expect(parseTime12hInput(invalid)).toBeNull();
    }
    expect(splitTime12h("8:00")).toBeNull();
  });
});

/** The wall-clock → UTC resolver.
 *
 *  These are the DST cases the planner depends on: a non-existent local
 *  time is skipped, an ambiguous local time resolves to the earlier
 *  instant exactly once, and an unsupported zone or a malformed time fails
 *  closed. */
describe("time zone resolution", () => {
  it("resolves a normal local time in a real IANA zone", () => {
    const resolved = resolveLocalTime("2026-11-16", "08:00", "America/Denver");
    expect(resolved).not.toBeNull();
    // America/Denver is UTC-7 in November.
    expect(resolved!.utc).toBe("2026-11-16T15:00:00.000Z");
    expect(resolved!.resolution).toBe("exact");
  });

  it("skips a local time that does not exist (spring-forward gap)", () => {
    // 2026-03-08 is the US spring-forward date: 02:00 jumps to 03:00.
    expect(resolveLocalTime("2026-03-08", "02:30", "America/New_York")).toBeNull();
    // The minutes either side of the gap still resolve.
    expect(resolveLocalTime("2026-03-08", "01:30", "America/New_York")?.utc).toBe(
      "2026-03-08T06:30:00.000Z",
    );
    expect(resolveLocalTime("2026-03-08", "03:30", "America/New_York")?.utc).toBe(
      "2026-03-08T07:30:00.000Z",
    );
  });

  it("selects the earlier instant once for an ambiguous local time (fall-back overlap)", () => {
    // 2026-11-01 is the US fall-back date: 02:00 goes back to 01:00, so
    // 01:30 happens twice (EDT then EST).
    const resolved = resolveLocalTime("2026-11-01", "01:30", "America/New_York");
    expect(resolved).not.toBeNull();
    expect(resolved!.resolution).toBe("ambiguous_first_occurrence");
    // The earlier instant is the one still on daylight time.
    expect(resolved!.utc).toBe("2026-11-01T05:30:00.000Z");
    // Exactly one instant, never two.
    expect(resolveLocalTime("2026-11-01", "01:30", "America/New_York")!.epochMs).toBe(
      resolved!.epochMs,
    );
  });

  it("handles a midnight local time and the next-day offset", () => {
    const resolved = resolveLocalTime("2026-11-16", "00:30", "America/Denver");
    expect(resolved!.utc).toBe("2026-11-16T07:30:00.000Z");
    expect(localTimeInZone(resolved!.epochMs, "America/Denver")).toBe("00:30");
    // The same wall clock on the next local day is a different instant.
    const next = resolveLocalTime("2026-11-17", "00:30", "America/Denver");
    expect(next!.epochMs - resolved!.epochMs).toBe(24 * 3_600_000);
  });

  it("fails closed for an unsupported zone, a bad time and an impossible date", () => {
    expect(resolveLocalTime("2026-11-16", "08:00", "Not/AZone")).toBeNull();
    expect(resolveLocalTime("2026-11-16", "25:00", "America/Denver")).toBeNull();
    expect(resolveLocalTime("2026-11-16", "08:60", "America/Denver")).toBeNull();
    expect(resolveLocalTime("2026-02-30", "08:00", "America/Denver")).toBeNull();
    expect(resolveLocalTime("2026-13-01", "08:00", "America/Denver")).toBeNull();
    expect(resolveLocalTime("not-a-date", "08:00", "America/Denver")).toBeNull();
    expect(resolveLocalTime("2026-11-16", "8:00", "America/Denver")).toBeNull();
  });

  it("recognises real zones and rejects invented ones", () => {
    expect(isValidTimeZone("Europe/Berlin")).toBe(true);
    expect(isValidTimeZone("America/Denver")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(deviceTimeZone()).not.toBeNull();
  });

  it("reads the wall clock and the local date back in a zone", () => {
    const epoch = Date.parse("2026-11-16T15:00:00.000Z");
    expect(wallClockInZone(epoch, "America/Denver")).toBe("2026-11-16T08:00");
    expect(localDateInZone(epoch, "Europe/Berlin")).toBe("2026-11-16");
    // The same instant is the next day in Tokyo.
    expect(localDateInZone(Date.parse("2026-11-16T20:00:00.000Z"), "Asia/Tokyo")).toBe("2026-11-17");
  });

  it("adds days without touching UTC", () => {
    expect(addDaysToKey("2026-11-16", 1)).toBe("2026-11-17");
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToKey("2026-03-01", -1)).toBe("2026-02-28");
  });
});
