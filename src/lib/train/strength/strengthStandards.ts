/**
 * Bodyweight-relative strength standards: estimated 1RM divided by bodyweight.
 *
 * Where the numbers come from
 *  - This is Mike's own table. Its shape follows the ratios widely published for
 *    untrained / novice / intermediate / advanced / elite adult lifters (the
 *    kind of chart found in coaching books and public strength-standard sites).
 *    No table is copied, and the numbers have NOT been validated against a
 *    dataset. Treat them as v1 and tune them once real Mike logs exist.
 *  - Rough reading: Stone = first months, Bronze = novice, Gold = a few solid
 *    years (intermediate), Diamond = advanced, Titan = competitive-level.
 *
 * Assumptions
 *  - 1RM is estimated with the app's Epley formula (sets of 12 reps or fewer).
 *  - Barbell lifts count the whole bar. Dumbbell lifts count one dumbbell, as
 *    Mike logs them. Pull-ups and chin-ups count bodyweight plus added load.
 *  - Ratios are linear in bodyweight, which flatters lighter lifters a little.
 *    An allometric correction is a possible v2.
 *  - No age adjustment in v1: age is optional in Mike, and a masters or junior
 *    coefficient would need its own sourced table.
 *  - "unspecified" sex uses the midpoint of the male and female curves.
 *  - Exercises that are not listed here (machines, cables, custom lifts) are
 *    never ranked: machine loads do not compare between gyms.
 */
import type { LiftStandard, StandardCurve, StrengthSex } from "./types";

type T = StandardCurve["thresholds"];
const curve = (thresholds: T, ceiling: number, floor = 0): StandardCurve => ({ floor, thresholds, ceiling });

const deadlift = {
  male: curve([1.0, 1.25, 1.5, 2.0, 2.25, 2.6, 3.0], 3.5),
  female: curve([0.65, 0.9, 1.15, 1.4, 1.75, 2.1, 2.5], 2.9),
};

export const STRENGTH_STANDARDS: readonly LiftStandard[] = [
  {
    exerciseId: "barbell-back-squat", family: "squat", pattern: "squat", weight: 1, load: "total",
    male: curve([0.75, 1.0, 1.25, 1.5, 1.9, 2.25, 2.75], 3.25),
    female: curve([0.5, 0.7, 0.9, 1.2, 1.5, 1.75, 2.15], 2.55),
  },
  {
    exerciseId: "barbell-bench-press", family: "bench", pattern: "horizontal-push", weight: 1, load: "total",
    male: curve([0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0], 2.35),
    female: curve([0.3, 0.45, 0.6, 0.75, 0.95, 1.1, 1.4], 1.65),
  },
  { exerciseId: "barbell-deadlift", family: "deadlift", pattern: "hinge", weight: 1, load: "total", ...deadlift },
  { exerciseId: "sumo-deadlift", family: "deadlift", pattern: "hinge", weight: 1, load: "total", ...deadlift },
  {
    exerciseId: "barbell-overhead-press", family: "overhead", pattern: "vertical-push", weight: 0.8, load: "total",
    male: curve([0.35, 0.45, 0.55, 0.75, 0.9, 1.05, 1.3], 1.5),
    female: curve([0.2, 0.28, 0.38, 0.5, 0.62, 0.75, 0.95], 1.1),
  },
  {
    exerciseId: "pull-up", family: "pull-up", pattern: "vertical-pull", weight: 0.8, load: "bodyweight-plus",
    male: curve([1.02, 1.12, 1.22, 1.35, 1.5, 1.65, 1.9], 2.2, 0.9),
    female: curve([0.88, 0.95, 1.02, 1.1, 1.22, 1.38, 1.6], 1.85, 0.75),
  },
  {
    exerciseId: "chin-up", family: "pull-up", pattern: "vertical-pull", weight: 0.8, load: "bodyweight-plus",
    male: curve([1.05, 1.15, 1.27, 1.4, 1.55, 1.72, 1.95], 2.25, 0.9),
    female: curve([0.9, 0.98, 1.06, 1.15, 1.27, 1.43, 1.65], 1.9, 0.75),
  },
  {
    exerciseId: "barbell-bent-over-row", family: "row", pattern: "horizontal-pull", weight: 0.6, load: "total",
    male: curve([0.45, 0.6, 0.75, 1.0, 1.25, 1.5, 1.75], 2.05),
    female: curve([0.25, 0.35, 0.5, 0.65, 0.8, 1.0, 1.2], 1.45),
  },
  {
    exerciseId: "barbell-front-squat", family: "front-squat", pattern: "squat", weight: 0.5, load: "total",
    male: curve([0.6, 0.8, 1.0, 1.25, 1.55, 1.85, 2.25], 2.65),
    female: curve([0.4, 0.55, 0.75, 1.0, 1.25, 1.45, 1.75], 2.1),
  },
  {
    exerciseId: "barbell-hip-thrust", family: "hip-thrust", pattern: "hip-extension", weight: 0.5, load: "total",
    male: curve([0.75, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5], 4.2),
    female: curve([0.6, 0.85, 1.2, 1.75, 2.25, 2.75, 3.25], 3.9),
  },
  {
    exerciseId: "incline-barbell-bench-press", family: "incline", pattern: "horizontal-push", weight: 0.5, load: "total",
    male: curve([0.4, 0.6, 0.8, 1.0, 1.2, 1.45, 1.7], 2.0),
    female: curve([0.25, 0.35, 0.48, 0.62, 0.77, 0.92, 1.15], 1.4),
  },
  {
    exerciseId: "dumbbell-bench-press", family: "bench", pattern: "horizontal-push", weight: 1, load: "per-hand",
    male: curve([0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85], 1.0),
    female: curve([0.1, 0.17, 0.23, 0.3, 0.38, 0.46, 0.57], 0.7),
  },
  {
    exerciseId: "incline-dumbbell-press", family: "incline", pattern: "horizontal-push", weight: 0.5, load: "per-hand",
    male: curve([0.15, 0.25, 0.33, 0.42, 0.52, 0.62, 0.75], 0.9),
    female: curve([0.08, 0.14, 0.2, 0.26, 0.32, 0.39, 0.49], 0.6),
  },
  {
    exerciseId: "seated-dumbbell-shoulder-press", family: "overhead", pattern: "vertical-push", weight: 0.8, load: "per-hand",
    male: curve([0.14, 0.2, 0.27, 0.35, 0.42, 0.5, 0.62], 0.75),
    female: curve([0.07, 0.11, 0.16, 0.21, 0.27, 0.33, 0.42], 0.52),
  },
];

const byId = new Map(STRENGTH_STANDARDS.map((s) => [s.exerciseId, s]));

/** Null for every exercise Mike does not rank. */
export function standardFor(exerciseId: string): LiftStandard | null {
  return byId.get(exerciseId) ?? null;
}

export function curveFor(standard: LiftStandard, sex: StrengthSex | null | undefined): StandardCurve {
  if (sex === "male") return standard.male;
  if (sex === "female") return standard.female;
  const mid = (a: number, b: number) => Math.round(((a + b) / 2) * 10_000) / 10_000;
  const { male, female } = standard;
  return {
    floor: mid(male.floor, female.floor),
    thresholds: male.thresholds.map((v, i) => mid(v, female.thresholds[i]!)) as unknown as T,
    ceiling: mid(male.ceiling, female.ceiling),
  };
}
