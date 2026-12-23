/**
 * Lift and overall strength ranks. Everything is computed on the device from
 * logged sets; nothing here reads storage or the network.
 *
 * Scale: 0 to 1000 points, eight tiers of 125 points each. A lift's points come
 * from its bodyweight ratio, interpolated between that tier's thresholds, so the
 * same ladder works for every lift and for the overall rank.
 */
import { epleyE1rm, toKg } from "../progress";
import type { LoggedSet, WorkoutSession } from "../types";
import { curveFor, standardFor } from "./strengthStandards";
import {
  TIER_IDS,
  type BestLift,
  type Division,
  type LiftFamily,
  type LiftRankResult,
  type OverallRank,
  type Rank,
  type RankedLift,
  type StandardCurve,
  type StrengthProfile,
} from "./types";

export const MAX_SCORE = 1000;
export const TIER_POINTS = MAX_SCORE / TIER_IDS.length;
/** Where III, II and I start inside a 125-point tier (and where the next tier starts). */
const DIVISION_STARTS = [0, 42, 84, TIER_POINTS] as const;
const DIVISIONS: readonly Division[] = ["III", "II", "I"];

export const RECENCY_DAYS = 90;
export const OVERALL_MIN_LIFTS = 3;
export const OVERALL_MIN_PATTERNS = 2;
/** Same bounds as bodyMetrics.ts, repeated so this module stays free of i18n and storage. */
export const BODYWEIGHT_KG = { min: 15, max: 450 } as const;

const EPS = 1e-6;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function validBodyweight(kg: number | null | undefined): kg is number {
  return typeof kg === "number" && Number.isFinite(kg) && kg >= BODYWEIGHT_KG.min && kg <= BODYWEIGHT_KG.max;
}

/** Ratio at each tier boundary: score 0, 125, … 875, 1000. */
function points(curve: StandardCurve): number[] {
  return [curve.floor, ...curve.thresholds, curve.ceiling];
}

/** Fractional score for a bodyweight ratio, 0..1000. */
export function scoreFromRatio(ratio: number, curve: StandardCurve): number {
  const p = points(curve);
  if (!Number.isFinite(ratio) || ratio <= p[0]!) return 0;
  for (let i = 1; i < p.length; i += 1) {
    if (ratio < p[i]! - 1e-9) {
      return (i - 1 + (ratio - p[i - 1]!) / (p[i]! - p[i - 1]!)) * TIER_POINTS;
    }
    if (ratio <= p[i]! + 1e-9) return i * TIER_POINTS;
  }
  return MAX_SCORE;
}

/** The inverse of scoreFromRatio. */
export function ratioForScore(score: number, curve: StandardCurve): number {
  const p = points(curve);
  const clamped = Math.min(MAX_SCORE, Math.max(0, score));
  const i = Math.min(p.length - 2, Math.floor(clamped / TIER_POINTS));
  const within = (clamped - i * TIER_POINTS) / TIER_POINTS;
  return p[i]! + within * (p[i + 1]! - p[i]!);
}

export function rankFromScore(raw: number): Rank {
  const exact = Math.min(MAX_SCORE, Math.max(0, Number.isFinite(raw) ? raw : 0));
  // Floored, so a shown score never sits in a tier it has not reached.
  const score = Math.floor(exact + EPS);
  const tierIndex = Math.min(TIER_IDS.length - 1, Math.floor(score / TIER_POINTS));
  const tier = TIER_IDS[tierIndex]!;
  const base = tierIndex * TIER_POINTS;
  const tierProgress = clamp01((exact - base) / TIER_POINTS);

  if (tier === "titan") {
    return { score, tier, division: null, progress: tierProgress, tierProgress, next: null };
  }

  const inTier = score - base;
  const d = inTier >= DIVISION_STARTS[2] ? 2 : inTier >= DIVISION_STARTS[1] ? 1 : 0;
  const start = base + DIVISION_STARTS[d];
  const end = base + DIVISION_STARTS[d + 1]!;
  const nextTier = TIER_IDS[d === 2 ? tierIndex + 1 : tierIndex]!;
  const nextDivision = nextTier === "titan" ? null : DIVISIONS[d === 2 ? 0 : d + 1]!;
  return {
    score,
    tier,
    division: DIVISIONS[d]!,
    progress: clamp01((exact - start) / (end - start)),
    tierProgress,
    next: { tier: nextTier, division: nextDivision, score: end },
  };
}

/* ── Best set ────────────────────────────────────────────────────────── */

export interface BestLiftOptions {
  /** Today, as YYYY-MM-DD. */
  asOf: string;
  windowDays?: number;
  /** Needed for pull-ups and chin-ups; without it they have no estimate. */
  bodyweightKg?: number | null;
}

function dayNumber(date: string): number {
  return Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000;
}

export function isRecent(date: string, asOf: string, windowDays = RECENCY_DAYS): boolean {
  const age = dayNumber(asOf) - dayNumber(date);
  return Number.isFinite(age) && age >= 0 && age <= windowDays;
}

/** Warm-ups never count. Myo-reps and rest-pause rows can add several mini-sets together, so they are out too. */
function countsForStrength(set: LoggedSet): boolean {
  return (
    (set.kind === "working" || set.kind === "failure" || set.kind === "drop") &&
    set.completedAt.trim().length > 0 &&
    set.reps > 0
  );
}

function finishedRecent(sessions: readonly WorkoutSession[], asOf: string, windowDays: number) {
  return sessions.filter((s) => s.deletedAt === null && !!s.endedAt && isRecent(s.date, asOf, windowDays));
}

/** Best estimated 1RM per ranked exercise in the window. */
export function bestLifts(sessions: readonly WorkoutSession[], options: BestLiftOptions): Map<string, BestLift> {
  const best = new Map<string, BestLift>();
  const bodyweight = validBodyweight(options.bodyweightKg) ? options.bodyweightKg : null;
  for (const session of finishedRecent(sessions, options.asOf, options.windowDays ?? RECENCY_DAYS)) {
    for (const exercise of session.exercises) {
      const standard = standardFor(exercise.exerciseId);
      if (!standard) continue;
      for (const set of exercise.sets) {
        if (!countsForStrength(set)) continue;
        const loadKg = set.load && Number.isFinite(set.load.amount) && set.load.amount > 0 ? toKg(set.load) : 0;
        let totalKg = loadKg;
        if (standard.load === "bodyweight-plus") {
          if (bodyweight === null) continue;
          totalKg = bodyweight + loadKg;
        }
        const e1rmKg = epleyE1rm(totalKg, set.reps);
        if (e1rmKg === null) continue;
        const current = best.get(exercise.exerciseId);
        const newer = current && Math.abs(e1rmKg - current.e1rmKg) < EPS && session.date > current.achievedOn;
        if (!current || e1rmKg > current.e1rmKg + EPS || newer) {
          best.set(exercise.exerciseId, {
            exerciseId: exercise.exerciseId,
            e1rmKg,
            achievedOn: session.date,
            setLoadKg: loadKg,
            setReps: set.reps,
            sessionId: session.id,
          });
        }
      }
    }
  }
  return best;
}

/* ── Ranks ───────────────────────────────────────────────────────────── */

/**
 * Null when the exercise has no standard: it is not ranked, ever. An exercise
 * with a standard but not enough to judge comes back "unranked" with a reason.
 */
export function rankLift(
  exerciseId: string,
  e1rmKg: number | null | undefined,
  profile: StrengthProfile,
  achievedOn: string | null = null,
): LiftRankResult | null {
  const standard = standardFor(exerciseId);
  if (!standard) return null;
  if (!validBodyweight(profile.bodyweightKg)) return { status: "unranked", exerciseId, reason: "no-bodyweight" };
  if (typeof e1rmKg !== "number" || !Number.isFinite(e1rmKg) || e1rmKg <= 0) {
    return { status: "unranked", exerciseId, reason: "no-eligible-set" };
  }
  const curve = curveFor(standard, profile.sex);
  const ratio = e1rmKg / profile.bodyweightKg;
  const rank = rankFromScore(scoreFromRatio(ratio, curve));
  return {
    status: "ranked",
    exerciseId,
    family: standard.family,
    pattern: standard.pattern,
    e1rmKg,
    ratio,
    achievedOn,
    rank,
    nextE1rmKg: rank.next ? ratioForScore(rank.next.score, curve) * profile.bodyweightKg : null,
  };
}

/** Weighted mean of the best ranked lift in each family. */
export function overallRank(lifts: readonly (LiftRankResult | null)[]): OverallRank {
  const byFamily = new Map<LiftFamily, RankedLift>();
  for (const lift of lifts) {
    if (lift?.status !== "ranked") continue;
    const current = byFamily.get(lift.family);
    if (!current || lift.rank.score > current.rank.score) byFamily.set(lift.family, lift);
  }
  const picked = [...byFamily.values()];
  const contributions = picked.map((l) => ({
    exerciseId: l.exerciseId,
    family: l.family,
    score: l.rank.score,
    weight: standardFor(l.exerciseId)!.weight,
  }));
  const totalWeight = contributions.reduce((sum, c) => sum + c.weight, 0);
  const patterns = new Set(picked.map((l) => l.pattern)).size;
  const needsLifts = Math.max(0, OVERALL_MIN_LIFTS - picked.length);
  const needsPatterns = Math.max(0, OVERALL_MIN_PATTERNS - patterns);
  return {
    rank: totalWeight > 0 ? rankFromScore(contributions.reduce((s, c) => s + c.score * c.weight, 0) / totalWeight) : null,
    provisional: needsLifts > 0 || needsPatterns > 0,
    rankedFamilies: picked.length,
    patterns,
    needsLifts,
    needsPatterns,
    contributions,
  };
}

export interface StrengthSummary {
  /** Every standard exercise trained in the window, strongest first, unranked last. */
  lifts: LiftRankResult[];
  overall: OverallRank;
  best: Map<string, BestLift>;
}

/** The whole picture for one person, straight from their logged sessions. */
export function strengthSummary(
  sessions: readonly WorkoutSession[],
  profile: StrengthProfile,
  options: { asOf: string; windowDays?: number },
): StrengthSummary {
  const windowDays = options.windowDays ?? RECENCY_DAYS;
  const best = bestLifts(sessions, { asOf: options.asOf, windowDays, bodyweightKg: profile.bodyweightKg });
  const trained = new Set<string>();
  for (const session of finishedRecent(sessions, options.asOf, windowDays)) {
    for (const exercise of session.exercises) {
      if (standardFor(exercise.exerciseId) && exercise.sets.some(countsForStrength)) trained.add(exercise.exerciseId);
    }
  }
  const lifts = [...trained].map((id) => {
    const lift = best.get(id);
    return rankLift(id, lift?.e1rmKg, profile, lift?.achievedOn ?? null)!;
  });
  lifts.sort((a, b) => (b.status === "ranked" ? b.rank.score : -1) - (a.status === "ranked" ? a.rank.score : -1)
    || a.exerciseId.localeCompare(b.exerciseId));
  return { lifts, overall: overallRank(lifts), best };
}
