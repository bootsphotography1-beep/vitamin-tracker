import { describe, expect, it } from "vitest";
import { sanitizeAppleHealthSleepStages } from "../src/lib/appleHealth";
import { analyzeSleepNight, nightShare, sleepEffectiveness, type ReadySleepAnalysis, type SleepSegmentInput } from "../src/lib/sleepAnalysis";

/** The sleep score divides by Apple Health's In Bed time, and by first to last stage only when there is none. */
const at = (h: number, m = 0) => new Date(2026, 11, h < 12 ? 23 : 22, h, m).getTime();
const seg = (stage: SleepSegmentInput["stage"], startMs: number, endMs: number) => ({ stage, startMs, endMs });
// Asleep 23:00 to 07:00 with 30 minutes awake: 7.5 h asleep over an 8 h span.
const NIGHT = [seg("core", at(23), at(3)), seg("awake", at(3), at(3, 30)), seg("rem", at(3, 30), at(7))];
const read = (inBed?: { startMs: number; endMs: number }[], segments = NIGHT) =>
  analyzeSleepNight({ connected: true, stages: { status: "ready", segments, inBed }, heartRate: { status: "empty" } }) as ReadySleepAnalysis;
const HOUR = 3_600_000;

describe("time in bed", () => {
  it("uses the In Bed record, including lying awake before and after", () => {
    const a = read([{ startMs: at(22), endMs: at(8) }]);
    expect([a.inBedMs / HOUR, a.inBedSource, sleepEffectiveness(a)]).toEqual([10, "record", { percent: 75, rating: "fair" }]);
  });
  it("falls back to first to last stage only without a record", () => {
    for (const none of [undefined, []]) {
      const a = read(none);
      expect([a.inBedMs / HOUR, a.inBedSource, sleepEffectiveness(a).percent]).toEqual([8, "span", 94]);
    }
  });
  it("counts overlapping records from two sources once, and leaves real gaps out", () => {
    expect(read([{ startMs: at(22), endMs: at(2) }, { startMs: at(22, 30), endMs: at(7) }]).inBedMs / HOUR).toBe(9);
    expect(read([{ startMs: at(22), endMs: at(22, 40) }, { startMs: at(23), endMs: at(7) }]).inBedMs / HOUR).toBeCloseTo(8 + 40 / 60);
  });
  it("a record shorter than the sleep never pushes the score past 100%", () => {
    const a = read([{ startMs: at(1), endMs: at(2) }]);
    expect(a.inBedMs / HOUR).toBe(8);
    expect(a.efficiency).toBeLessThanOrEqual(1);
  });
  it("ignores an evening lie-down that has nothing to do with the night", () => {
    const alone = read([{ startMs: at(19), endMs: at(20) }]);
    expect([alone.inBedMs / HOUR, alone.inBedSource]).toEqual([8, "span"]);
    expect(read([{ startMs: at(19), endMs: at(20) }, { startMs: at(22, 30), endMs: at(7) }]).inBedMs / HOUR).toBe(8.5);
  });
  it("skips unreadable records", () => {
    expect(read([{ startMs: at(8), endMs: at(7) }, { startMs: NaN, endMs: at(7) }]).inBedSource).toBe("span");
  });
  it("shares of the night still add up to one with a longer In Bed record", () => {
    const a = read([{ startMs: at(22), endMs: at(8) }]);
    expect(nightShare(a, "core") + nightShare(a, "rem") + nightShare(a, "deep") + nightShare(a, "awake")).toBeCloseTo(1);
  });
});

it("rates the number that is shown", () => {
  const rate = (efficiency: number) => sleepEffectiveness({ efficiency });
  expect([rate(0.846), rate(0.844), rate(0.745), rate(0.744), rate(1.2), rate(0)].map((e) => `${e.percent} ${e.rating}`))
    .toEqual(["85 good", "84 fair", "75 fair", "74 low", "100 good", "0 low"]);
});

describe("the bridge payload", () => {
  const segments = [{ stage: "core", startIso: "2026-12-23T00:00:00Z", endIso: "2026-12-23T06:00:00Z" }];
  it("keeps readable In Bed records apart from the stages", () => {
    const out = sanitizeAppleHealthSleepStages({ status: "ready", segments, inBed: [{ startIso: "2026-12-22T23:00:00Z", endIso: "2026-12-23T07:00:00Z" }, { startIso: "x", endIso: "y" }, null] });
    expect(out.segments).toHaveLength(1);
    expect(out.inBed).toEqual([{ startMs: Date.parse("2026-12-22T23:00:00Z"), endMs: Date.parse("2026-12-23T07:00:00Z") }]);
  });
  it("reads an older native build without them as before", () => {
    expect(sanitizeAppleHealthSleepStages({ status: "ready", segments })).not.toHaveProperty("inBed");
  });
  it("In Bed without any sleep is still a night with no sleep data", () => {
    expect(sanitizeAppleHealthSleepStages({ status: "no_data", segments: [], inBed: [{ startIso: "2026-12-22T23:00:00Z", endIso: "2026-12-23T07:00:00Z" }] }).status).toBe("no_data");
  });
});
