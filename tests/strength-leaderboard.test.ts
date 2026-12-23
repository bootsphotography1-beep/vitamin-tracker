import { describe, expect, it } from "vitest";
import type { WorkoutSession } from "../src/lib/train/types";
import {
  MIN_COHORT,
  buildLeaderboardEntry,
  cityLeaderboard,
  isCityId,
  normalizeCityId,
  type LeaderboardEntry,
} from "../src/lib/train/strength";

const ASOF = "2026-12-23";
const CITY = "us-tx-dallas";

/** A man at 100 kg, so 100 kg of e1RM is exactly 1x bodyweight. */
function person(id: string, bench: number, extra: Partial<LeaderboardEntry> = {}): LeaderboardEntry {
  return {
    userId: id,
    displayName: id,
    city: CITY,
    sex: "male",
    bodyweightKg: 100,
    optedIn: true,
    lifts: [
      { exerciseId: "barbell-bench-press", e1rmKg: bench, achievedOn: "2026-12-10" },
      { exerciseId: "barbell-back-squat", e1rmKg: bench * 1.3, achievedOn: "2026-12-10" },
      { exerciseId: "barbell-deadlift", e1rmKg: bench * 1.6, achievedOn: "2026-12-10" },
    ],
    ...extra,
  };
}

const crowd = (count: number) => Array.from({ length: count }, (_, i) => person(`p${String(i).padStart(2, "0")}`, 60 + i * 5));
const board = (entries: LeaderboardEntry[], youId = "p00", id = "barbell-bench-press", extra = {}) =>
  cityLeaderboard(entries, { cityId: CITY, board: id, youId, asOf: ASOF, ...extra });

describe("city ids", () => {
  it("normalises to city level only", () => {
    expect(normalizeCityId("US", "TX", "Dallas")).toBe("us-tx-dallas");
    expect(normalizeCityId("ch", null, "Zürich")).toBe("ch-zurich");
    expect(normalizeCityId("CA", "BC", "100 Mile House")).toBe("ca-bc-100-mile-house");
    expect(normalizeCityId("us", "tx", "32.7767, -96.7970")).toBeNull();
    expect(isCityId("us-32-7767")).toBe(false);
    expect(isCityId("us-tx-32.77")).toBe(false);
    expect(isCityId("Dallas")).toBe(false);
  });
});

describe("city leaderboard", () => {
  it("ranks by score and places you with neighbours", () => {
    const result = board(crowd(12), "p05");
    expect(result).toMatchObject({ status: "ok", cohortSize: 12, minCohort: MIN_COHORT });
    expect(result.rows.map((r) => r.userId).slice(0, 2)).toEqual(["p11", "p10"]);
    expect(result.you).toMatchObject({ position: 7, percentile: 45, topPercent: 59 });
    expect(result.you!.neighbours.map((r) => r.userId)).toEqual(["p07", "p06", "p05", "p04", "p03"]);
    expect(result.you!.pointsToPass).toBe(result.rows[5]!.score - result.rows[6]!.score + 1);
  });

  it("shares a position on a tie and skips the next one", () => {
    const entries = [...crowd(10), person("twin-b", 105), person("twin-a", 105)];
    const result = board(entries, "twin-b");
    const top = result.rows.slice(0, 4);
    expect(top.map((r) => [r.userId, r.position, r.tied])).toEqual([
      ["p09", 1, true],
      ["twin-a", 1, true],
      ["twin-b", 1, true],
      ["p08", 4, false],
    ]);
    // 9 of the 11 others are below, 2 are level: (9 + 1) / 11.
    expect(result.you).toMatchObject({ position: 1, percentile: 91, pointsToPass: null });
  });

  it("gives 100 and 0 percentile at the ends", () => {
    expect(board(crowd(10), "p09").you).toMatchObject({ position: 1, percentile: 100, topPercent: 10 });
    expect(board(crowd(10), "p00").you).toMatchObject({ position: 10, percentile: 0, topPercent: 100 });
  });

  it("hides positions below ten people, and the floor cannot be lowered", () => {
    const result = board(crowd(9), "p04", "barbell-bench-press", { minCohort: 2 });
    expect(result).toMatchObject({ status: "cohort-too-small", cohortSize: 9, minCohort: 10, rows: [] });
    expect(result.you).toMatchObject({ position: null, percentile: null, topPercent: null, neighbours: [] });
    expect(result.you!.score).toBeGreaterThan(0);
    expect(board(crowd(14), "p00", "barbell-bench-press", { minCohort: 20 }).status).toBe("cohort-too-small");
  });

  it("shows only opted-in people from that city with a recent lift", () => {
    const hidden = [
      person("out", 200, { optedIn: false }),
      person("elsewhere", 200, { city: "us-tx-austin" }),
      person("stale", 200, { lifts: [{ exerciseId: "barbell-bench-press", e1rmKg: 200, achievedOn: "2026-05-01" }] }),
      person("typo", 400),
      person("nameless", 200, { displayName: "  " }),
    ];
    const result = board([...crowd(10), ...hidden]);
    expect(result.cohortSize).toBe(10);
    expect(result.rows.map((r) => r.userId)).not.toEqual(expect.arrayContaining(["out", "elsewhere", "stale", "typo", "nameless"]));
    // Opting out later removes an earlier opted-in entry.
    expect(board([...crowd(11), person("p10", 110, { optedIn: false })]).cohortSize).toBe(10);
  });

  it("never exposes bodyweight, sex or weights in rows", () => {
    for (const row of board(crowd(11)).rows) {
      expect(Object.keys(row).sort()).toEqual(
        ["displayName", "division", "isYou", "position", "score", "tied", "tier", "userId"],
      );
    }
  });

  it("lists only settled ranks on the overall board", () => {
    const provisional = person("one-lift", 180, {
      lifts: [{ exerciseId: "barbell-bench-press", e1rmKg: 180, achievedOn: "2026-12-10" }],
    });
    expect(board([...crowd(10), provisional], "one-lift", "overall")).toMatchObject({ cohortSize: 10, you: null });
    expect(board([...crowd(10), provisional], "one-lift").cohortSize).toBe(11);
  });

  it("scores each person against their own sex", () => {
    const woman = person("w", 100, { sex: "female" });
    const result = board([...crowd(10), woman, person("m", 100)], "w");
    const score = (id: string) => result.rows.find((r) => r.userId === id)!.score;
    expect(score("w")).toBeGreaterThan(score("m"));
  });
});

describe("building your entry", () => {
  const session = (id: string, amount: number): WorkoutSession => ({
    id,
    date: "2026-12-20",
    startedAt: "2026-12-20T10:00:00Z",
    endedAt: "2026-12-20T11:00:00Z",
    exercises: [{
      exerciseId: "barbell-bench-press",
      sets: [{ id: `${id}-1`, kind: "working", reps: 1, load: { amount, unit: "kg" }, completedAt: "2026-12-20T10:10:00Z" }],
    }],
    deload: false,
    updatedAt: "2026-12-20T11:00:00Z",
    editVersion: 1,
    deletedAt: null,
  });
  const input = {
    userId: "me",
    displayName: "Sam",
    city: CITY,
    bodyweightKg: 80,
    optedIn: true,
    sessions: [session("s1", 100), session("csv-strong-abc", 180)],
    asOf: ASOF,
  };

  it("uses only lifts logged in Mike", () => {
    expect(buildLeaderboardEntry(input)!.lifts).toEqual([
      { exerciseId: "barbell-bench-press", e1rmKg: 100, achievedOn: "2026-12-20" },
    ]);
    expect(buildLeaderboardEntry({ ...input, sessions: [session("csv-hevy-x", 90)] })).toBeNull();
  });

  it("sends nothing without opt-in, bodyweight, a city or a name", () => {
    expect(buildLeaderboardEntry({ ...input, optedIn: false })).toBeNull();
    expect(buildLeaderboardEntry({ ...input, bodyweightKg: null })).toBeNull();
    expect(buildLeaderboardEntry({ ...input, city: "" })).toBeNull();
    expect(buildLeaderboardEntry({ ...input, displayName: " " })).toBeNull();
  });
});
