/**
 * City leaderboards, computed from a list of opt-in entries.
 *
 * Privacy rules enforced here, not left to the screen:
 *  - opt-in only: an entry without `optedIn: true` does not exist;
 *  - a city id is the only location (the id shape cannot hold coordinates);
 *  - no positions until a board has MIN_COHORT people;
 *  - rows carry a display name and a rank, never bodyweight, sex or weights
 *    (a weight beside a score would give the bodyweight away).
 * Mike only: entries are built from sets logged in Mike, not imported history.
 *
 * In production the scoring belongs on a server (see
 * docs/build-180-variations/strength/proposed-schema.sql), so that other
 * people's bodyweights never reach the phone.
 */
import type { WorkoutSession } from "../types";
import { curveFor, standardFor } from "./strengthStandards";
import { bestLifts, isRecent, overallRank, rankLift, RECENCY_DAYS, validBodyweight } from "./strengthRank";
import type {
  BoardId,
  Leaderboard,
  LeaderboardEntry,
  LeaderboardRow,
  LeaderboardYou,
  Rank,
  StrengthSex,
} from "./types";

export const MIN_COHORT = 10;
export const DISPLAY_NAME_MAX = 24;
/** A lift this far past the top of the scale is a typo (pounds logged as kilos), not a record. */
export const PLAUSIBLE_OVER_CEILING = 1.2;
/** Id prefix of sessions brought in from another app's export (workoutImport.ts). */
const IMPORTED_PREFIX = "csv-";

/** country[-region]-city, letters and digits only: "us-tx-dallas", "sg-singapore". */
const CITY_ID = /^[a-z]{2}(-[a-z0-9]+)+$/;
/** Two numbers in a row is a coordinate, not a place name. */
const COORDINATE_LIKE = /-\d+-\d+(-|$)/;

export function isCityId(value: string): boolean {
  return value.length <= 80 && CITY_ID.test(value) && !COORDINATE_LIKE.test(value) && /[a-z]/.test(value.slice(3));
}

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Null when the parts cannot make a clean city id (e.g. coordinates typed as the city). */
export function normalizeCityId(country: string, region: string | null | undefined, city: string): string | null {
  const c = slug(country);
  const name = slug(city);
  if (c.length !== 2 || !/[a-z]/.test(name)) return null;
  const id = [c, slug(region ?? ""), name].filter(Boolean).join("-");
  return isCityId(id) ? id : null;
}

function cleanName(name: string): string {
  return [...name.replace(/[\p{Cc}\p{Cf}]+/gu, "").trim()].slice(0, DISPLAY_NAME_MAX).join("");
}

export interface BuildEntryInput {
  userId: string;
  displayName: string;
  city: string;
  sex?: StrengthSex | null;
  bodyweightKg: number | null | undefined;
  optedIn: boolean;
  sessions: readonly WorkoutSession[];
  asOf: string;
  windowDays?: number;
}

/** Your own submission. Null unless you opted in and there is something honest to send. */
export function buildLeaderboardEntry(input: BuildEntryInput): LeaderboardEntry | null {
  if (!input.optedIn || !validBodyweight(input.bodyweightKg)) return null;
  const displayName = cleanName(input.displayName);
  if (!displayName || !isCityId(input.city)) return null;
  const logged = input.sessions.filter((s) => !s.id.startsWith(IMPORTED_PREFIX));
  const best = bestLifts(logged, {
    asOf: input.asOf,
    windowDays: input.windowDays ?? RECENCY_DAYS,
    bodyweightKg: input.bodyweightKg,
  });
  if (best.size === 0) return null;
  return {
    userId: input.userId,
    displayName,
    city: input.city,
    sex: input.sex ?? "unspecified",
    bodyweightKg: input.bodyweightKg,
    optedIn: true,
    lifts: [...best.values()].map((b) => ({ exerciseId: b.exerciseId, e1rmKg: b.e1rmKg, achievedOn: b.achievedOn })),
  };
}

/** One person's rank on one board, or null when they are not on it. */
function boardRank(entry: LeaderboardEntry, board: BoardId, asOf: string, windowDays: number): Rank | null {
  const ranked = entry.lifts
    .filter((lift) => isRecent(lift.achievedOn, asOf, windowDays))
    .filter((lift) => {
      const standard = standardFor(lift.exerciseId);
      return !!standard
        && lift.e1rmKg / entry.bodyweightKg <= curveFor(standard, entry.sex).ceiling * PLAUSIBLE_OVER_CEILING;
    })
    .map((lift) => rankLift(lift.exerciseId, lift.e1rmKg, entry, lift.achievedOn));

  if (board === "overall") {
    const overall = overallRank(ranked);
    return overall.provisional ? null : overall.rank;
  }
  let top: Rank | null = null;
  for (const lift of ranked) {
    if (lift?.status === "ranked" && lift.exerciseId === board && (!top || lift.rank.score > top.score)) top = lift.rank;
  }
  return top;
}

export interface LeaderboardOptions {
  cityId: string;
  board: BoardId;
  youId?: string;
  /** Today, as YYYY-MM-DD. */
  asOf: string;
  windowDays?: number;
  /** Can raise the floor above MIN_COHORT, never lower it. */
  minCohort?: number;
  /** Rows shown either side of you. */
  around?: number;
}

export function cityLeaderboard(entries: readonly LeaderboardEntry[], options: LeaderboardOptions): Leaderboard {
  const { cityId, board, youId, asOf } = options;
  const windowDays = options.windowDays ?? RECENCY_DAYS;
  const minCohort = Math.max(MIN_COHORT, options.minCohort ?? MIN_COHORT);
  const around = options.around ?? 2;

  // One entry per person: a later one replaces an earlier one (that is also how opting out wins).
  const people = new Map<string, LeaderboardEntry>();
  for (const entry of entries) people.set(entry.userId, entry);

  const scored: { userId: string; displayName: string; rank: Rank }[] = [];
  for (const entry of people.values()) {
    if (entry.optedIn !== true || entry.city !== cityId || !isCityId(entry.city)) continue;
    if (!validBodyweight(entry.bodyweightKg)) continue;
    const displayName = cleanName(entry.displayName);
    if (!displayName) continue;
    const rank = boardRank(entry, board, asOf, windowDays);
    if (rank) scored.push({ userId: entry.userId, displayName, rank });
  }
  scored.sort((a, b) => b.rank.score - a.rank.score
    || a.displayName.localeCompare(b.displayName)
    || a.userId.localeCompare(b.userId));

  const counts = new Map<number, number>();
  for (const s of scored) counts.set(s.rank.score, (counts.get(s.rank.score) ?? 0) + 1);
  let position = 0;
  const rows: LeaderboardRow[] = scored.map((s, i) => {
    if (i === 0 || s.rank.score !== scored[i - 1]!.rank.score) position = i + 1;
    return {
      userId: s.userId,
      displayName: s.displayName,
      position,
      tied: counts.get(s.rank.score)! > 1,
      score: s.rank.score,
      tier: s.rank.tier,
      division: s.rank.division,
      isYou: s.userId === youId,
    };
  });

  const open = rows.length >= minCohort;
  const index = rows.findIndex((r) => r.isYou);
  let you: LeaderboardYou | null = null;
  if (index >= 0) {
    const row = rows[index]!;
    const below = rows.filter((r) => r.score < row.score).length;
    const tiedOthers = counts.get(row.score)! - 1;
    const above = rows.filter((r) => r.score > row.score);
    you = {
      position: open ? row.position : null,
      percentile: open ? Math.round((100 * (below + tiedOthers / 2)) / (rows.length - 1)) : null,
      topPercent: open ? Math.max(1, Math.ceil((100 * row.position) / rows.length)) : null,
      score: row.score,
      tier: row.tier,
      division: row.division,
      neighbours: open ? rows.slice(Math.max(0, index - around), index + around + 1) : [],
      pointsToPass: open && above.length > 0 ? above[above.length - 1]!.score - row.score + 1 : null,
    };
  }

  return {
    cityId,
    board,
    status: open ? "ok" : "cohort-too-small",
    cohortSize: rows.length,
    minCohort,
    rows: open ? rows : [],
    you,
  };
}
