import type { MicronutrientScore } from "../diaryNutrientPreviewModel";
import type { NutrientId } from "../../data/nutrients";
import { GROUPS, type Group } from "./catalog";

/**
 * Who earns and who celebrates. Pure: today's score and gates in, one plan out (spec sections 9.1 and 9.2).
 * It uses the same score the ring uses, never a second computation. Full means `covered === total`,
 * whatever the engine counts (28 today). Rewards are for micronutrients only: there is no Macros group.
 */
export const CALORIE_CEILING = 1.15;
export const SUPPLEMENT_SHARE_CAP = 0.5;
export const MAX_GROUP_MOMENTS_PER_DAY = 3;
export const MOMENT_GAP_MS = 90_000;

const TONE_TO_GROUP = { vitamin: "vitamins", mineral: "minerals", electrolyte: "electrolytes" } as const;

export interface DayInputs {
  dayKey: string;
  todayKey: string;
  /** The sample diary never counts. */
  isSample: boolean;
  hasEntries: boolean;
  score: MicronutrientScore;
  /** Nutrients that reach 100% when supplements count at most half of the target (earning only). */
  earnCovered: ReadonlySet<NutrientId>;
  /** Nutrients above their upper limit today. */
  aboveLimit: readonly NutrientId[];
  /** Calories eaten divided by the goal, or null with no goal. */
  caloriesRatio: number | null;
}

export interface DayRecord {
  groups: Group[];
  full: boolean;
  /** Group moments already played today. */
  moments: number;
  lastMomentAt: number;
  headsUp: NutrientId[];
}

export interface MomentPlan {
  /** none: nothing to do. nod: complete but the calorie gate holds the celebration back. group and full: play a moment. */
  kind: "none" | "nod" | "group" | "full";
  groups: Group[];
  /** What may count toward counters and items (the earning side of the gates). */
  earn: { groups: Group[]; full: boolean };
  /** Upper-limit nutrients not announced yet today. */
  headsUp: NutrientId[];
  reason?: "not-today" | "no-entries" | "cooldown" | "cap" | "calories";
}

export function emptyDayRecord(): DayRecord {
  return { groups: [], full: false, moments: 0, lastMomentAt: 0, headsUp: [] };
}

export function groupMembers(score: MicronutrientScore, group: Group): NutrientId[] {
  return score.segments.filter((s) => TONE_TO_GROUP[s.group] === group).map((s) => s.id);
}

export function evaluateDay(input: DayInputs, record: DayRecord, now: number): MomentPlan {
  const none = (reason: MomentPlan["reason"]): MomentPlan => ({ kind: "none", groups: [], earn: { groups: [], full: false }, headsUp: [], reason });
  // E1: the day is today. Past days never earn and never celebrate.
  if (input.dayKey !== input.todayKey) return none("not-today");
  if (input.isSample) return none("not-today");
  if (!input.hasEntries) return none("no-entries");

  const { score, aboveLimit, earnCovered } = input;
  const above = new Set(aboveLimit);
  const headsUp = aboveLimit.filter((id) => !record.headsUp.includes(id));

  const doneGroups: Group[] = [];
  const earnGroups: Group[] = [];
  for (const g of GROUPS) {
    const members = groupMembers(score, g);
    if (members.length === 0) continue;
    const covered = members.every((id) => score.segments.find((s) => s.id === id)?.state === "covered");
    // E3: a group with a nutrient above its upper limit does not celebrate.
    if (!covered || members.some((id) => above.has(id))) continue;
    doneGroups.push(g);
    // Earning counts supplements at most 50% of each target (E5).
    if (members.every((id) => earnCovered.has(id))) earnGroups.push(g);
  }
  const fullDone = score.total > 0 && score.covered === score.total && aboveLimit.length === 0;
  const fullEarn = fullDone && score.segments.every((s) => earnCovered.has(s.id));

  const newGroups = doneGroups.filter((g) => !record.groups.includes(g));
  const newFull = fullDone && !record.full;
  if (!newGroups.length && !newFull) return { ...none(undefined), headsUp };

  // E4: calories above 115% of the goal downgrade the moment to a quiet nod, and nothing is earned.
  if (input.caloriesRatio != null && input.caloriesRatio > CALORIE_CEILING) {
    return { kind: "nod", groups: [], earn: { groups: [], full: false }, headsUp, reason: "calories" };
  }
  const earn = { groups: earnGroups.filter((g) => newGroups.includes(g)), full: newFull && fullEarn };

  if (newFull) return { kind: "full", groups: [], earn, headsUp };
  // E6: three group moments a day at most, 90 s apart. A held-back moment is not marked as played, so it can still come.
  if (record.moments >= MAX_GROUP_MOMENTS_PER_DAY) return { ...none("cap"), headsUp };
  if (record.lastMomentAt && now - record.lastMomentAt < MOMENT_GAP_MS) return { ...none("cooldown"), headsUp };
  return { kind: "group", groups: newGroups, earn, headsUp };
}

/** Tier 1: nutrients that just became covered. Several at once collapse into one reaction. */
export function newlyCovered(before: ReadonlySet<NutrientId>, score: MicronutrientScore): NutrientId[] {
  return score.segments.filter((s) => s.state === "covered" && !before.has(s.id)).map((s) => s.id);
}

/**
 * Earning coverage: food counts fully, supplements count at most half of the target (spec E5).
 * Ratios are 1.0 at the target. A missing ratio (no reference, a different chemical form) never covers.
 */
export function earnReaches(foodRatio: number | null, supplementRatio: number | null): boolean {
  if (foodRatio == null && supplementRatio == null) return false;
  const food = foodRatio ?? 0;
  const supp = Math.min(supplementRatio ?? 0, SUPPLEMENT_SHARE_CAP);
  return food + supp >= 1;
}
