import { describe, expect, it } from "vitest";
import { exercises } from "../src/lib/train/catalog";
import { LB_TO_KG } from "../src/lib/train/progress";
import type { LoggedSet, SetKind, WeightUnit, WorkoutSession } from "../src/lib/train/types";
import {
  STRENGTH_STANDARDS,
  TIER_IDS,
  bestLifts,
  curveFor,
  overallRank,
  rankFromScore,
  rankLift,
  ratioForScore,
  scoreFromRatio,
  standardFor,
  strengthSummary,
} from "../src/lib/train/strength";

const ASOF = "2026-12-23";
let n = 0;

function set(amount: number | null, reps: number, unit: WeightUnit = "kg", kind: SetKind = "working"): LoggedSet {
  n += 1;
  return {
    id: `set-${n}`,
    kind,
    reps,
    load: amount === null ? null : { amount, unit },
    completedAt: "2026-12-20T10:00:00Z",
  };
}

function session(date: string, lifts: Record<string, LoggedSet[]>, extra: Partial<WorkoutSession> = {}): WorkoutSession {
  n += 1;
  return {
    id: `s-${n}`,
    date,
    startedAt: `${date}T10:00:00Z`,
    endedAt: `${date}T11:00:00Z`,
    exercises: Object.entries(lifts).map(([exerciseId, sets]) => ({ exerciseId, sets })),
    deload: false,
    updatedAt: `${date}T11:00:00Z`,
    editVersion: 1,
    deletedAt: null,
    ...extra,
  };
}

const man = { bodyweightKg: 80, sex: "male" as const };

describe("standards table", () => {
  it("only names catalog exercises, with their movement pattern", () => {
    for (const standard of STRENGTH_STANDARDS) {
      const exercise = exercises.find((e) => e.id === standard.exerciseId);
      expect(exercise, standard.exerciseId).toBeDefined();
      expect(standard.pattern).toBe(exercise!.pattern);
      expect(standard.load === "per-hand").toBe(exercise!.loadKind === "dumbbell-pair");
      expect(standard.load === "bodyweight-plus").toBe(exercise!.loadKind === "bodyweight-plus");
    }
  });

  it("rises strictly from floor to ceiling for both sexes, women never above men", () => {
    for (const standard of STRENGTH_STANDARDS) {
      for (const sex of ["male", "female", "unspecified"] as const) {
        const curve = curveFor(standard, sex);
        const all = [curve.floor, ...curve.thresholds, curve.ceiling];
        all.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(all[i]!));
      }
      standard.female.thresholds.forEach((v, i) => expect(v).toBeLessThan(standard.male.thresholds[i]!));
    }
  });
});

describe("tiers, divisions and progress", () => {
  it("starts each tier exactly on its threshold", () => {
    const standard = standardFor("barbell-back-squat")!;
    standard.male.thresholds.forEach((ratio, i) => {
      const at = rankLift("barbell-back-squat", ratio * 80, man);
      const under = rankLift("barbell-back-squat", ratio * 80 - 0.1, man);
      expect(at).toMatchObject({ status: "ranked", rank: { tier: TIER_IDS[i + 1] } });
      expect(under).toMatchObject({ status: "ranked", rank: { tier: TIER_IDS[i] } });
    });
  });

  it("splits a tier into III, II and I", () => {
    expect(rankFromScore(500)).toMatchObject({ tier: "gold", division: "III", progress: 0 });
    expect(rankFromScore(541)).toMatchObject({ tier: "gold", division: "III" });
    expect(rankFromScore(542)).toMatchObject({ tier: "gold", division: "II" });
    expect(rankFromScore(584)).toMatchObject({ tier: "gold", division: "I" });
    expect(rankFromScore(624)).toMatchObject({ tier: "gold", division: "I" });
    expect(rankFromScore(625)).toMatchObject({ tier: "platinum", division: "III" });
  });

  it("reports progress to the next division and names it", () => {
    expect(rankFromScore(521)).toMatchObject({ progress: 0.5, next: { tier: "gold", division: "II", score: 542 } });
    expect(rankFromScore(600).next).toEqual({ tier: "platinum", division: "III", score: 625 });
    expect(rankFromScore(860).next).toEqual({ tier: "titan", division: null, score: 875 });
    for (let score = 0; score <= 1000; score += 0.5) {
      const rank = rankFromScore(score);
      expect(rank.progress).toBeGreaterThanOrEqual(0);
      expect(rank.progress).toBeLessThanOrEqual(1);
      expect(rank.score).toBeLessThanOrEqual(score);
    }
  });

  it("has no divisions or next step in Titan and clamps the ends", () => {
    expect(rankFromScore(875)).toMatchObject({ tier: "titan", division: null, next: null, progress: 0 });
    expect(rankFromScore(5000)).toMatchObject({ score: 1000, tier: "titan", progress: 1 });
    expect(rankFromScore(-4)).toMatchObject({ score: 0, tier: "wood", division: "III" });
  });

  it("gives the load that reaches the next division", () => {
    const lift = rankLift("barbell-bench-press", 92, man);
    if (lift?.status !== "ranked") throw new Error("expected a rank");
    const next = rankLift("barbell-bench-press", lift.nextE1rmKg! + 1e-6, man);
    expect(next).toMatchObject({ rank: { score: lift.rank.next!.score } });
    expect(rankLift("barbell-bench-press", lift.nextE1rmKg! - 0.2, man)).toMatchObject({
      rank: { division: lift.rank.division, tier: lift.rank.tier },
    });
  });

  it("inverts scoreFromRatio", () => {
    const curve = standardFor("barbell-deadlift")!.male;
    for (const score of [0, 90, 125, 500, 777, 875, 1000]) {
      expect(scoreFromRatio(ratioForScore(score, curve), curve)).toBeCloseTo(score, 6);
    }
  });
});

describe("sex and bodyweight", () => {
  it("blends male and female when sex is not given", () => {
    const standard = standardFor("barbell-back-squat")!;
    expect(curveFor(standard, "unspecified").thresholds[3]).toBeCloseTo((1.5 + 1.2) / 2, 4);
    expect(curveFor(standard, undefined)).toEqual(curveFor(standard, "unspecified"));
    const score = (sex: "male" | "female" | "unspecified") => {
      const lift = rankLift("barbell-back-squat", 100, { bodyweightKg: 80, sex });
      return lift?.status === "ranked" ? lift.rank.score : NaN;
    };
    expect(score("female")).toBeGreaterThan(score("unspecified"));
    expect(score("unspecified")).toBeGreaterThan(score("male"));
  });

  it("is relative to bodyweight", () => {
    expect(rankLift("barbell-bench-press", 100, { bodyweightKg: 80, sex: "male" })).toMatchObject({ rank: { tier: "gold" } });
    expect(rankLift("barbell-bench-press", 150, { bodyweightKg: 120, sex: "male" })).toMatchObject({ rank: { tier: "gold" } });
  });

  it("returns null for an exercise with no standard", () => {
    expect(rankLift("leg-press", 300, man)).toBeNull();
    expect(rankLift("custom-abc", 300, man)).toBeNull();
    expect(rankLift("assisted-pull-up", 60, man)).toBeNull();
  });

  it("stays unranked with a reason when bodyweight is missing or impossible", () => {
    for (const bodyweightKg of [undefined, null, 0, 900, NaN]) {
      expect(rankLift("barbell-bench-press", 100, { bodyweightKg })).toEqual({
        status: "unranked",
        exerciseId: "barbell-bench-press",
        reason: "no-bodyweight",
      });
    }
    const summary = strengthSummary([session("2026-12-20", { "pull-up": [set(null, 5)] })], {}, { asOf: ASOF });
    expect(summary.lifts).toEqual([{ status: "unranked", exerciseId: "pull-up", reason: "no-bodyweight" }]);
    expect(summary.overall.rank).toBeNull();
  });
});

describe("best set", () => {
  const best = (sessions: WorkoutSession[], id = "barbell-bench-press", bodyweightKg = 80) =>
    bestLifts(sessions, { asOf: ASOF, bodyweightKg }).get(id);

  it("uses the app's Epley estimate and ignores sets above 12 reps", () => {
    const found = best([session("2026-12-20", { "barbell-bench-press": [set(100, 3), set(80, 8), set(70, 30)] })]);
    expect(found?.e1rmKg).toBeCloseTo(110, 6);
    expect(found).toMatchObject({ setLoadKg: 100, setReps: 3 });
  });

  it("excludes warm-ups, myo-reps, unfinished sets, open and deleted sessions", () => {
    const open = session("2026-12-21", { "barbell-bench-press": [set(200, 1)] }, { endedAt: null });
    const deleted = session("2026-12-21", { "barbell-bench-press": [set(200, 1)] }, { deletedAt: "2026-12-22" });
    const rest = session("2026-12-20", {
      "barbell-bench-press": [
        set(200, 1, "kg", "warmup"),
        set(190, 1, "kg", "myo-reps"),
        { ...set(180, 1), completedAt: "" },
        set(90, 1),
      ],
    });
    expect(best([open, deleted, rest])?.e1rmKg).toBe(90);
  });

  it("only looks back 90 days", () => {
    const old = session("2026-09-01", { "barbell-bench-press": [set(140, 1)] });
    const edge = session("2026-09-24", { "barbell-bench-press": [set(110, 1)] });
    const recent = session("2026-12-01", { "barbell-bench-press": [set(100, 1)] });
    expect(best([old, edge, recent])?.e1rmKg).toBe(110);
    expect(best([old])).toBeUndefined();
  });

  it("counts bodyweight plus added load for pull-ups", () => {
    const found = best([session("2026-12-20", { "pull-up": [set(null, 5), set(20, 1)] })], "pull-up");
    expect(found?.e1rmKg).toBeCloseTo(100, 6);
    expect(best([session("2026-12-20", { "pull-up": [set(null, 1)] })], "pull-up")?.e1rmKg).toBe(80);
  });

  it("treats lb and kg logs the same", () => {
    const inLb = strengthSummary(
      [session("2026-12-20", { "barbell-back-squat": [set(315, 3, "lb")], "pull-up": [set(45, 4, "lb")] })],
      man,
      { asOf: ASOF },
    );
    const inKg = strengthSummary(
      [session("2026-12-20", { "barbell-back-squat": [set(315 * LB_TO_KG, 3)], "pull-up": [set(45 * LB_TO_KG, 4)] })],
      man,
      { asOf: ASOF },
    );
    expect(inLb.lifts).toEqual(inKg.lifts);
    expect(inLb.overall).toEqual(inKg.overall);
  });

  it("lists a trained lift with only high-rep sets as unranked, not Wood", () => {
    const summary = strengthSummary(
      [session("2026-12-20", { "barbell-bench-press": [set(40, 20)], "leg-press": [set(200, 8)] })],
      man,
      { asOf: ASOF },
    );
    expect(summary.lifts).toEqual([{ status: "unranked", exerciseId: "barbell-bench-press", reason: "no-eligible-set" }]);
  });
});

describe("overall rank", () => {
  const lift = (id: string, ratio: number) => rankLift(id, ratio * 80, man);

  it("is provisional below three lifts or two patterns", () => {
    expect(overallRank([])).toMatchObject({ rank: null, provisional: true, needsLifts: 3, needsPatterns: 2 });
    expect(overallRank([lift("barbell-bench-press", 1.25), lift("barbell-deadlift", 2)])).toMatchObject({
      provisional: true,
      needsLifts: 1,
      needsPatterns: 0,
    });
    // Three lifts, one pattern.
    expect(
      overallRank([
        lift("barbell-bench-press", 1.25),
        lift("incline-barbell-bench-press", 1),
        lift("incline-dumbbell-press", 0.4),
      ]),
    ).toMatchObject({ provisional: true, needsPatterns: 1 });
  });

  it("is settled with three lifts across two patterns and weights them", () => {
    const squat = lift("barbell-back-squat", 1.5); // 500, weight 1
    const bench = lift("barbell-bench-press", 1.25); // 500, weight 1
    const front = lift("barbell-front-squat", 1.85); // 750, weight 0.5
    expect(overallRank([squat, bench, front])).toMatchObject({
      provisional: false,
      rank: { score: 550, tier: "gold" },
    });
  });

  it("counts variations of one lift once, using the stronger", () => {
    const result = overallRank([
      lift("barbell-bench-press", 1.0),
      lift("dumbbell-bench-press", 0.5),
      lift("pull-up", 1.5),
      lift("chin-up", 1.4),
      lift("leg-press", 4),
    ]);
    expect(result.rankedFamilies).toBe(2);
    expect(result.contributions.map((c) => c.exerciseId).sort()).toEqual(["dumbbell-bench-press", "pull-up"]);
    expect(result.provisional).toBe(true);
  });
});
