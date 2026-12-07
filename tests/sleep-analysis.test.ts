import { describe, expect, it } from "vitest";
import {
  HR_GAP_MS,
  analyzeSleepNight,
  addDays,
  bpmAxis,
  clockLabel,
  createSleepNightLoader,
  createTimeScale,
  formatDurationMs,
  formatReading,
  hourTicks,
  nightLabel,
  nightDateRange,
  normalizeSleepSegments,
  readingAt,
  sleepCycles,
  stageAt,
  summarizeWeekNight,
  weekDates,
  weekWindowEnd,
  type ReadySleepAnalysis,
  type SleepNightData,
  type SleepSegmentInput,
} from "../src/lib/sleepAnalysis";
import type { AppleHealthSleepHeartRate, AppleHealthSleepStages } from "../src/lib/appleHealth";
import {
  FIXTURE_DATE,
  FIXTURE_FULL,
  FIXTURE_FULL_EXPECTED as X,
  FIXTURE_NOT_CONNECTED,
  FIXTURE_NO_HR,
  FIXTURE_NO_SLEEP,
  fixtureWeek,
} from "./fixtures/sleepAnalysisFixtures";

const MIN = 60_000;

function ready(data: SleepNightData): ReadySleepAnalysis {
  const a = analyzeSleepNight(data);
  if (a.kind !== "ready") throw new Error(`expected a ready night, got ${a.kind}`);
  return a;
}

describe("sleep analysis model: full night", () => {
  const a = ready(FIXTURE_FULL);

  it("finds bed and wake, in-bed time and efficiency", () => {
    expect(a.startMs).toBe(X.startMs);
    expect(a.endMs).toBe(X.endMs);
    expect(a.inBedMs).toBe(X.inBedMs);
    expect(a.asleepMs).toBe(X.asleepMs);
    expect(a.efficiency).toBeCloseTo(502.5 / 535, 6);
  });

  it("sums the duration of each stage", () => {
    expect(a.stageMs).toEqual(X.stageMs);
    expect(a.unspecifiedMs).toBe(0);
    expect(a.stageMs.awake + a.stageMs.rem + a.stageMs.core + a.stageMs.deep).toBe(a.inBedMs);
  });

  it("counts contiguous REM blocks (touching REM segments are one)", () => {
    expect(a.remCycles).toBe(X.remCycles);
    // The fixture stores 05:00-05:40 as two touching segments.
    expect(a.segments.filter((s) => s.stage === "rem")).toHaveLength(4);
  });

  it("counts awake blocks of at least a minute (a 30 s blip is not one, touching awake merges)", () => {
    expect(a.awakenings).toBe(X.awakenings);
  });

  it("averages heart rate by stage", () => {
    const hr = a.heartRate!;
    expect(hr.byStage.deep.avg).toBeCloseTo(X.hrAvg.deep, 6);
    expect(hr.byStage.core.avg).toBeCloseTo(X.hrAvg.core, 6);
    expect(hr.byStage.rem.avg).toBeCloseTo(X.hrAvg.rem, 6);
    expect(hr.byStage.awake.avg).toBeCloseTo(X.hrAvg.awake, 6);
    expect(hr.byStage.deep.count + hr.byStage.core.count + hr.byStage.rem.count + hr.byStage.awake.count).toBe(X.hrSamples);
    expect(hr.asleepAvg).toBeCloseTo(X.hrAsleepAvg, 6);
    expect(hr.restingBpm).toBe(X.restingBpm);
  });

  it("finds the lowest heart rate with its timestamp and stage (3:10 AM, Deep, 52 bpm)", () => {
    const low = a.heartRate!.lowest!;
    expect(low.bpm).toBe(X.lowest.bpm);
    expect(low.ms).toBe(X.lowest.ms);
    expect(low.stage).toBe(X.lowest.stage);
    expect(new Date(low.ms).getHours()).toBe(3);
    expect(new Date(low.ms).getMinutes()).toBe(10);
  });

  it("keeps heart-rate gaps as gaps: the 04:22 -> 05:30 hole splits the line into two runs", () => {
    const hr = a.heartRate!;
    expect(hr.points).toHaveLength(X.hrSamples);
    expect(hr.runs).toHaveLength(X.hrRuns);
    const [first, second] = hr.runs;
    expect(second[0].ms - first[first.length - 1].ms).toBeGreaterThan(HR_GAP_MS);
    for (const run of hr.runs) {
      for (let i = 1; i < run.length; i += 1) expect(run[i].ms - run[i - 1].ms).toBeLessThanOrEqual(HR_GAP_MS);
    }
    expect(first).toHaveLength(13);
    expect(second).toHaveLength(9);
  });

  it("reads the scrubber without interpolating: a sample close by, nothing inside a gap", () => {
    const at = readingAt(a, X.lowest.ms);
    expect(at).toMatchObject({ stage: "deep", bpm: 52, sampleMs: X.lowest.ms });
    expect(formatReading(at)).toBe(`${clockLabel(X.lowest.ms)} · Deep · 52 bpm`);
    // 05:00 is 38 min after the last sample before the gap and 30 min before the next: no bpm.
    const inGap = readingAt(a, new Date(2026, 11, 5, 4, 55).getTime());
    expect(inGap.bpm).toBeNull();
    expect(inGap.stage).toBe("core");
    // Sub-minute pointer positions snap to the nearest whole minute so the clock never
    // shows the minute before the one the hairline sits on (3:09:59.8 → 3:10, not 3:09).
    for (const off of [-29_999, -250, 0, 250, 29_999]) {
      const r = readingAt(a, X.lowest.ms + off);
      expect(r.ms).toBe(X.lowest.ms);
      expect(formatReading(r)).toBe(`${clockLabel(X.lowest.ms)} · Deep · 52 bpm`);
    }
    expect(readingAt(a, X.lowest.ms + 30_001).ms).toBe(X.lowest.ms + MIN);
    // Clamped to the night.
    expect(readingAt(a, X.startMs - 10 * MIN).ms).toBe(X.startMs);
    expect(readingAt(a, X.endMs + 10 * MIN).ms).toBe(X.endMs);
  });

  it("looks the stage up by time", () => {
    expect(stageAt(a.segments, new Date(2026, 11, 5, 3, 10).getTime())).toBe("deep");
    expect(stageAt(a.segments, new Date(2026, 11, 5, 1, 55).getTime())).toBe("rem");
    expect(stageAt(a.segments, X.startMs - 1)).toBeNull();
  });
});

describe("sleep analysis model: other nights", () => {
  it("no heart rate: stages still analyse, heart rate is none", () => {
    const a = ready(FIXTURE_NO_HR);
    expect(a.heartRate).toBeNull();
    expect(a.heartRateState).toBe("none");
    expect(a.asleepMs).toBe(X.asleepMs);
  });

  it("denied heart rate is reported as denied, still no analysis", () => {
    const a = ready({ ...FIXTURE_NO_HR, heartRate: { status: "denied" } });
    expect(a.heartRate).toBeNull();
    expect(a.heartRateState).toBe("denied");
  });

  it("no sleep: connected but nothing recorded", () => {
    expect(analyzeSleepNight(FIXTURE_NO_SLEEP)).toEqual({ kind: "no_sleep" });
  });

  it("a night that is only awake is not sleep", () => {
    const awakeOnly: SleepNightData = {
      ...FIXTURE_FULL,
      stages: { status: "ready", segments: [{ stage: "awake", startMs: 0, endMs: 600 * MIN }] },
    };
    expect(analyzeSleepNight(awakeOnly)).toEqual({ kind: "no_sleep" });
  });

  it("not connected, and connected-but-unavailable", () => {
    expect(analyzeSleepNight(FIXTURE_NOT_CONNECTED)).toEqual({ kind: "not_connected" });
    expect(analyzeSleepNight({ ...FIXTURE_FULL, stages: { status: "unavailable", segments: [] } })).toEqual({ kind: "unavailable" });
  });

  it("drops unusable heart rate and anything outside the night", () => {
    const base = FIXTURE_FULL.stages.segments;
    const a = ready({
      connected: true,
      stages: { status: "ready", segments: base },
      heartRate: {
        status: "ok",
        samples: [
          { t: new Date(X.startMs - 5 * MIN).toISOString(), bpm: 80 },
          { t: "not a date", bpm: 60 },
          { t: new Date(X.startMs + 60 * MIN).toISOString(), bpm: 0 },
          { t: new Date(X.startMs + 70 * MIN).toISOString(), bpm: Number.NaN },
          { t: new Date(X.startMs + 80 * MIN).toISOString(), bpm: 57 },
          { t: new Date(X.endMs + 5 * MIN).toISOString(), bpm: 90 },
        ],
      },
    });
    expect(a.heartRate!.points).toHaveLength(1);
    expect(a.heartRate!.runs).toHaveLength(1);
    expect(a.heartRate!.lowest!.bpm).toBe(57);
  });

  it("an ok payload without usable samples reads as no heart rate", () => {
    expect(ready({ ...FIXTURE_FULL, heartRate: { status: "ok", samples: [] } }).heartRateState).toBe("none");
  });

  it("resolves overlaps (first start keeps the time) and counts unstaged sleep as asleep", () => {
    const segs = normalizeSleepSegments([
      { stage: "core", startMs: 0, endMs: 60 * MIN },
      { stage: "deep", startMs: 30 * MIN, endMs: 90 * MIN },
      { stage: "unspecified", startMs: 90 * MIN, endMs: 120 * MIN },
      { stage: "bogus" as never, startMs: 0, endMs: 5 },
    ]);
    expect(segs).toEqual([
      { stage: "core", startMs: 0, endMs: 60 * MIN },
      { stage: "deep", startMs: 60 * MIN, endMs: 90 * MIN },
      { stage: "unspecified", startMs: 90 * MIN, endMs: 120 * MIN },
    ]);
    const a = ready({ connected: true, stages: { status: "ready", segments: segs }, heartRate: { status: "empty" } });
    expect(a.unspecifiedMs).toBe(30 * MIN);
    expect(a.asleepMs).toBe(120 * MIN);
    expect(a.efficiency).toBe(1);
  });

  it("a single isolated heart-rate sample is its own run", () => {
    const a = ready({
      connected: true,
      stages: { status: "ready", segments: [{ stage: "core", startMs: 0, endMs: 120 * MIN }] },
      heartRate: { status: "ok", samples: [{ t: new Date(10 * MIN).toISOString(), bpm: 61 }, { t: new Date(100 * MIN).toISOString(), bpm: 63 }] },
    });
    expect(a.heartRate!.runs.map((r) => r.length)).toEqual([1, 1]);
  });
});

describe("sleep cycles", () => {
  function nightWith(segments: SleepSegmentInput[]): ReadySleepAnalysis {
    return ready({ connected: true, stages: { status: "ready", segments }, heartRate: { status: "empty" } });
  }

  const seg = (stage: SleepSegmentInput["stage"], fromMin: number, toMin: number): SleepSegmentInput => ({
    stage,
    startMs: fromMin * MIN,
    endMs: toMin * MIN,
  });

  it("closes a cycle at each REM run and lets the last one run to wake", () => {
    const cycles = sleepCycles(ready(FIXTURE_FULL));
    expect(cycles).toHaveLength(4);
    expect(cycles.map((c) => c.index)).toEqual([1, 2, 3, 4]);
    expect(cycles[0].startMs).toBe(X.startMs);
    expect(cycles[0].endMs).toBe(new Date(2026, 11, 5, 2, 10).getTime());
    expect(cycles[1].endMs).toBe(new Date(2026, 11, 5, 5, 40).getTime());
    expect(cycles[2].endMs).toBe(new Date(2026, 11, 5, 7, 10).getTime());
    // The final REM (8:20) does not start a fifth cycle; the night ends at 8:37.
    expect(cycles[3].endMs).toBe(X.endMs);
    expect(cycles[3].startMs).toBe(cycles[2].endMs);
    for (const cycle of cycles) expect(cycle.endMs).toBeGreaterThan(cycle.startMs);
    expect(cycles.reduce((sum, c) => sum + c.remMs, 0)).toBe(X.stageMs.rem);
  });

  it("merges a REM under 10 minutes that ends under 20 minutes after its cycle started", () => {
    const a = nightWith([
      seg("core", 0, 10),
      seg("rem", 10, 15), // 5 min, ends 15 min in: merges forward
      seg("core", 15, 60),
      seg("rem", 60, 75), // 15 min: closes cycle 1
      seg("core", 75, 100),
      seg("rem", 100, 130), // closes cycle 2
      seg("core", 130, 150),
    ]);
    const cycles = sleepCycles(a);
    expect(cycles).toHaveLength(2);
    expect(cycles[0].endMs).toBe(75 * MIN);
    expect(cycles[0].remMs).toBe(20 * MIN); // the merged 5 min belongs to cycle 1
    expect(cycles[1].startMs).toBe(75 * MIN);
    expect(cycles[1].endMs).toBe(150 * MIN);
  });

  it("a REM of 10 minutes or more ends a cycle even inside the first 20 minutes", () => {
    const a = nightWith([
      seg("core", 0, 2),
      seg("rem", 2, 12), // 10 min, ends 12 min in: still a boundary
      seg("core", 12, 50),
      seg("rem", 50, 70),
      seg("core", 70, 90),
    ]);
    const cycles = sleepCycles(a);
    expect(cycles).toHaveLength(2);
    expect(cycles[0].endMs).toBe(12 * MIN);
  });

  it("a short REM ending 20 minutes or more after its cycle started ends a cycle", () => {
    const a = nightWith([
      seg("core", 0, 25),
      seg("rem", 25, 30), // 5 min, but 30 min into the night
      seg("core", 30, 70),
      seg("rem", 70, 90),
      seg("core", 90, 100),
    ]);
    const cycles = sleepCycles(a);
    expect(cycles).toHaveLength(2);
    expect(cycles[0].endMs).toBe(30 * MIN);
  });

  it("a night with no REM has no cycles", () => {
    expect(sleepCycles(nightWith([seg("core", 0, 60), seg("deep", 60, 120)]))).toEqual([]);
  });

  it("folds trailing sleep after the last REM into the last cycle", () => {
    const cycles = sleepCycles(nightWith([seg("core", 0, 10), seg("rem", 10, 30), seg("core", 30, 120)]));
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({ index: 1, startMs: 0, endMs: 120 * MIN, remMs: 20 * MIN });
  });

  it("keeps one whole-night cycle when every REM is short and early", () => {
    const cycles = sleepCycles(
      nightWith([seg("core", 0, 5), seg("rem", 5, 10), seg("core", 10, 12), seg("rem", 12, 17), seg("core", 17, 30)]),
    );
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({ startMs: 0, endMs: 30 * MIN });
  });
});

describe("night date range", () => {
  it("names the bed night and the wake day", () => {
    expect(nightDateRange("2026-12-05")).toMatch(/^Dec 4–5$/);
    expect(nightDateRange("2026-12-01")).toContain("30"); // Nov 30 – Dec 1
  });
});

describe("sleep analysis model: geometry, formatting, dates", () => {
  it("shares one linear time scale", () => {
    const s = createTimeScale(1000, 3000, 40, 240);
    expect(s.x(1000)).toBe(40);
    expect(s.x(3000)).toBe(240);
    expect(s.x(2000)).toBe(140);
    expect(s.msAt(140)).toBe(2000);
    expect(s.msAt(-50)).toBe(1000);
    expect(s.msAt(999)).toBe(3000);
  });

  it("hour ticks fall on whole local hours inside the night, thinned to the limit", () => {
    const ticks = hourTicks(X.startMs, X.endMs, 6);
    expect(ticks.length).toBeLessThanOrEqual(6);
    for (const t of ticks) {
      expect(new Date(t).getMinutes()).toBe(0);
      expect(t).toBeGreaterThanOrEqual(X.startMs);
      expect(t).toBeLessThanOrEqual(X.endMs);
    }
    expect(hourTicks(X.startMs, X.endMs, 40)).toHaveLength(9); // 00:00 .. 08:00
  });

  it("builds an auto bpm axis with four ticks on 5-bpm steps", () => {
    const axis = bpmAxis(52, 74);
    expect(axis.ticks).toHaveLength(4);
    expect(axis.lo).toBeLessThanOrEqual(52);
    expect(axis.hi).toBeGreaterThanOrEqual(74);
    expect(axis.ticks.every((t) => t % 5 === 0)).toBe(true);
    const flat = bpmAxis(60, 60);
    expect(flat.hi - flat.lo).toBeGreaterThanOrEqual(15);
  });

  it("formats durations", () => {
    expect(formatDurationMs((8 * 60 + 43) * MIN)).toBe("8h 43m");
    expect(formatDurationMs(9 * 60 * MIN)).toBe("9h 00m");
    expect(formatDurationMs(43 * MIN)).toBe("43m");
    expect(formatDurationMs(0)).toBe("0m");
  });

  it("labels the night and walks day keys", () => {
    expect(addDays("2026-12-05", -1)).toBe("2026-12-04");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(nightLabel("2026-12-05", "2026-12-05")).toMatch(/^Last night · .+ 4–5$/);
    expect(nightLabel("2026-12-03", "2026-12-05")).toMatch(/^(?!Last night).+ · .+ 2–3$/);
    expect(nightLabel("2026-12-01", "2026-12-05")).toContain("30"); // Nov 30 – Dec 1
    expect(weekDates("2026-12-05")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  });

  it("anchors the seven-night window on today unless the night is older", () => {
    expect(weekWindowEnd("2026-12-03", "2026-12-05")).toBe("2026-12-05");
    expect(weekWindowEnd("2026-11-20", "2026-12-05")).toBe("2026-11-26");
    expect(weekWindowEnd("2026-12-05", "2026-12-05")).toBe("2026-12-05");
  });

  it("summarises the week from per-night data", () => {
    const week = fixtureWeek();
    expect(Object.keys(week)).toHaveLength(7);
    expect(summarizeWeekNight(FIXTURE_DATE, undefined).state).toBe("loading");
    const full = summarizeWeekNight("2026-12-05", week["2026-12-05"]);
    expect(full).toMatchObject({ state: "ready", asleepMs: X.asleepMs });
    expect(full.avgBpm).toBeCloseTo(X.hrAsleepAvg, 6);
    expect(summarizeWeekNight("2026-12-03", week["2026-12-03"]).avgBpm).toBeNull();
    expect(summarizeWeekNight("2026-12-02", week["2026-12-02"]).state).toBe("no_sleep");
    expect(summarizeWeekNight("2026-12-01", week["2026-12-01"]).asleepMs).toBeLessThan(X.asleepMs);
  });
});

describe("createSleepNightLoader", () => {
  it("makes no native read when Apple Health is not connected", async () => {
    let calls = 0;
    const load = createSleepNightLoader({
      connected: () => false,
      readStages: async () => {
        calls += 1;
        return { status: "ready", segments: [] };
      },
    });
    expect(analyzeSleepNight(await load("2026-12-05")).kind).toBe("not_connected");
    expect(calls).toBe(0);
  });

  it("combines the stage and heart-rate reads and survives a throwing read", async () => {
    const load = createSleepNightLoader({
      connected: () => true,
      readStages: async () => FIXTURE_FULL.stages,
      readHeartRate: async () => FIXTURE_FULL.heartRate,
    });
    expect(ready(await load("2026-12-05")).heartRate!.lowest!.bpm).toBe(52);
    const broken = createSleepNightLoader({
      connected: () => true,
      readStages: async () => FIXTURE_FULL.stages,
      readHeartRate: async () => {
        throw new Error("bridge");
      },
    });
    expect(ready(await broken("2026-12-05")).heartRateState).toBe("none");
    const noHr = createSleepNightLoader({ connected: () => true, readStages: async () => FIXTURE_FULL.stages });
    expect(ready(await noHr("2026-12-05")).heartRateState).toBe("none");
  });

  it("accepts the real D1 bridge shapes ({tMs,bpm}) directly and keeps the samples", async () => {
    const stages = FIXTURE_FULL.stages as AppleHealthSleepStages;
    const lowest = ready(FIXTURE_FULL).heartRate!.lowest!;
    const bridgeHr: AppleHealthSleepHeartRate = {
      status: "ok",
      restingBpm: 55,
      samples: ready(FIXTURE_FULL).heartRate!.points.map((p) => ({ tMs: p.ms, bpm: p.bpm })),
    };
    // Type-compat with the exact production wiring.
    const load = createSleepNightLoader({
      connected: () => true,
      readStages: async () => stages,
      readHeartRate: async () => bridgeHr,
    });
    const a = ready(await load("2026-12-05"));
    expect(a.heartRateState).toBe("ok");
    expect(a.heartRate!.points).toHaveLength(bridgeHr.samples.length);
    expect(a.heartRate!.runs).toHaveLength(2);
    expect(a.heartRate!.lowest).toMatchObject({ bpm: 52, ms: lowest.ms, stage: "deep" });
    expect(a.heartRate!.restingBpm).toBe(55);
    expect(formatReading(readingAt(a, lowest.ms))).toMatch(/Deep · 52 bpm$/);
  });

  it("yields the same analysis for ISO {t} and bridge {tMs} samples", () => {
    const iso = ready(FIXTURE_FULL);
    const heartRate = {
      status: "ok" as const,
      restingBpm: FIXTURE_FULL.heartRate.restingBpm,
      samples: iso.heartRate!.points.map((p) => ({ tMs: p.ms, bpm: p.bpm })),
    };
    expect(analyzeSleepNight({ ...FIXTURE_FULL, heartRate })).toEqual(iso);
  });
});
