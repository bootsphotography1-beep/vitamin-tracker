/**
 * Strength level types. Pure data: no UI strings, no storage, no network.
 * Every weight here is kilograms; screens convert for display (see ../units.ts).
 */
import type { MovementPattern } from "../types";

export const TIER_IDS = ["wood", "stone", "bronze", "silver", "gold", "platinum", "diamond", "titan"] as const;
export type TierId = (typeof TIER_IDS)[number];

/** III is where a tier starts, I is just under the next tier. Titan has no divisions. */
export type Division = "III" | "II" | "I";

export type StrengthSex = "male" | "female" | "unspecified";

/** Variations of one lift share a family, so they count once toward the overall rank. */
export type LiftFamily =
  | "squat"
  | "front-squat"
  | "deadlift"
  | "bench"
  | "incline"
  | "overhead"
  | "row"
  | "pull-up"
  | "hip-thrust";

/** Bodyweight multiples of estimated 1RM. */
export interface StandardCurve {
  /** Ratio that scores 0 (where Wood starts). */
  floor: number;
  /** Where Stone, Bronze, Silver, Gold, Platinum, Diamond and Titan start. */
  thresholds: readonly [number, number, number, number, number, number, number];
  /** Ratio that scores 1000. */
  ceiling: number;
}

export interface LiftStandard {
  exerciseId: string;
  family: LiftFamily;
  pattern: MovementPattern;
  /** Share of the overall rank, relative to the other ranked families. */
  weight: number;
  /** total: the bar. per-hand: one dumbbell. bodyweight-plus: bodyweight and added load together. */
  load: "total" | "per-hand" | "bodyweight-plus";
  male: StandardCurve;
  female: StandardCurve;
}

export interface Rank {
  /** Whole number, 0 to 1000. */
  score: number;
  tier: TierId;
  division: Division | null;
  /** 0..1 toward the next division (for Titan, toward 1000). */
  progress: number;
  /** 0..1 through the current tier. */
  tierProgress: number;
  /** The next division up. Null in Titan. */
  next: { tier: TierId; division: Division | null; score: number } | null;
}

export interface StrengthProfile {
  bodyweightKg?: number | null;
  sex?: StrengthSex | null;
}

/** The best estimated 1RM for one exercise inside the recency window. */
export interface BestLift {
  exerciseId: string;
  /** For bodyweight-plus lifts this is bodyweight plus added load. */
  e1rmKg: number;
  /** YYYY-MM-DD of the session. */
  achievedOn: string;
  /** The set behind the estimate, as typed (added load for bodyweight-plus). */
  setLoadKg: number;
  setReps: number;
  sessionId: string;
}

export type UnrankedReason = "no-bodyweight" | "no-eligible-set";

export type LiftRankResult =
  | {
      status: "ranked";
      exerciseId: string;
      family: LiftFamily;
      pattern: MovementPattern;
      e1rmKg: number;
      /** e1rm divided by bodyweight. */
      ratio: number;
      achievedOn: string | null;
      rank: Rank;
      /** Estimated 1RM that reaches the next division, in the same basis as e1rmKg. */
      nextE1rmKg: number | null;
    }
  | {
      status: "unranked";
      exerciseId: string;
      reason: UnrankedReason;
    };

export type RankedLift = Extract<LiftRankResult, { status: "ranked" }>;

export interface OverallRank {
  /** Null when nothing is ranked yet. */
  rank: Rank | null;
  /** True until there are enough lifts across enough movement patterns. */
  provisional: boolean;
  rankedFamilies: number;
  patterns: number;
  /** How many more ranked lifts and patterns the rank needs to be settled. */
  needsLifts: number;
  needsPatterns: number;
  contributions: { exerciseId: string; family: LiftFamily; score: number; weight: number }[];
}

/* ── City leaderboards ───────────────────────────────────────────────── */

export interface LeaderboardLift {
  exerciseId: string;
  e1rmKg: number;
  achievedOn: string;
}

/** One person's opt-in submission. Never shown to anyone: rows are built from it. */
export interface LeaderboardEntry {
  userId: string;
  displayName: string;
  /** Normalised city id, e.g. "us-tx-dallas". Never coordinates. */
  city: string;
  sex?: StrengthSex | null;
  bodyweightKg: number;
  optedIn: boolean;
  lifts: LeaderboardLift[];
}

/** "overall" or an exercise id that has a standard. */
export type BoardId = "overall" | (string & {});

/** What other people see: a name and a rank. No bodyweight, sex or weights. */
export interface LeaderboardRow {
  userId: string;
  displayName: string;
  /** Competition ranking: equal scores share a position (1, 2, 2, 4). */
  position: number;
  tied: boolean;
  score: number;
  tier: TierId;
  division: Division | null;
  isYou: boolean;
}

export interface LeaderboardYou {
  /** Null while the city is below the minimum cohort. */
  position: number | null;
  /** Share of the other lifters you score above (ties count half), 0..100. */
  percentile: number | null;
  /** "Top N%": your position as a share of the cohort, 1..100. */
  topPercent: number | null;
  score: number;
  tier: TierId;
  division: Division | null;
  /** The rows around you, you included. Empty while positions are hidden. */
  neighbours: LeaderboardRow[];
  /** Points needed to pass the nearest person above. Null when first or hidden. */
  pointsToPass: number | null;
}

export interface Leaderboard {
  cityId: string;
  board: BoardId;
  status: "ok" | "cohort-too-small";
  /** People with a rank on this board in this city. */
  cohortSize: number;
  minCohort: number;
  rows: LeaderboardRow[];
  you: LeaderboardYou | null;
}
