/** Coach mode · progression, record and plateau rules (SCAFFOLD ONLY, not wired into the app).
 *
 *  This file holds the tunable numbers and the contracts (function types) the build will
 *  implement. There is no runtime logic yet. Every number here is a product default from
 *  docs/coach-mode/SPEC.md §5 and §6.5 and can change after the Figma review. */

import type {
  CoachFeedback,
  CoachMealInput,
  CoachMealSlot,
  CoachMealSuggestion,
  CoachNutritionInput,
  CoachSettings,
  Exercise,
  ExerciseSlot,
  Exposure,
  NextTarget,
  PersonalRecord,
  ProgressState,
  RepRange,
  SwapCandidate,
  WorkoutSession,
} from "./types";

/* ── Rep ranges: heavy first, never "toning" ──────────────────────────── */

/** Defaults by slot role. Main lifts live at 3–8 reps; nothing defaults above 15. */
export const DEFAULT_REP_RANGES = {
  strengthMain: { min: 3, max: 6 },
  main: { min: 5, max: 8 },
  secondary: { min: 6, max: 10 },
  accessory: { min: 8, max: 12 },
  /** Calves, core and small isolation work only. */
  smallMuscle: { min: 10, max: 15 },
} as const satisfies Record<string, RepRange>;

/** A working set this many reps past the top of its range means the load is too light. */
export const TOO_LIGHT_REPS_OVER_RANGE = 3;

/** Working sets aim for 1–2 reps in reserve. Warm-ups never count toward progress or records. */
export const TARGET_RIR = { main: 2, accessory: 1 } as const;

/* ── Load increments (defaults; the person can edit them in Settings) ─── */

export const DEFAULT_INCREMENTS = {
  kg: { barbellUpper: 2.5, barbellLower: 5, dumbbell: 2, machine: 5 },
  lb: { barbellUpper: 5, barbellLower: 10, dumbbell: 5, machine: 10 },
} as const;

/** Stall reset: drop the working load by about this share, rounded down to a real increment. */
export const RESET_DROP = 0.1;

/* ── e1RM ─────────────────────────────────────────────────────────────── */

/** Epley: load × (1 + reps / 30). Sets above this many reps are not used for e1RM (too noisy). */
export const E1RM_MAX_REPS = 12;

/* ── Progress states ──────────────────────────────────────────────────── */

export const PLATEAU_RULES = {
  /** Coach says nothing about progress until an exercise has this many exposures. */
  minExposures: 4,
  /** A gain smaller than this share of top-set e1RM counts as flat. */
  flatTolerance: 0.01,
  /** Consecutive flat exposures (no PR of any kind, no added load or reps) that make a stall. */
  stallExposures: 3,
  /** Flat exposures, with or without a reset in between, that make a plateau. */
  plateauExposures: 6,
  /** A stall after this many resets on the same exercise is a plateau, and Coach suggests a swap. */
  resetsBeforeSwap: 1,
  /** Top-set e1RM down by this share across this many exposures = regression. */
  regressionDrop: 0.05,
  regressionExposures: 2,
  /** A gap longer than this restarts the window (time off, not a plateau). */
  maxGapDays: 14,
  /** Exposures below this completion share are ignored (cut-short sessions). */
  minCompletion: 0.5,
} as const;

/** Nutrition-first check before blaming the exercise (spec §5.5). Read from the diary on the device. */
export const NUTRITION_CHECK = {
  windowDays: 7,
  /** Days under the protein target, out of the window, that make Coach mention protein first. */
  proteinShortDays: 4,
  /** Days under 70% of the energy target that make Coach mention food first. */
  energyShortDays: 4,
  energyShortShare: 0.7,
} as const;

/** Swap ranking weights (spec §5.6). Higher score = better swap. */
export const SWAP_WEIGHTS = {
  samePattern: 40,
  samePrimaryMuscle: 30,
  equipmentAvailable: 20,
  differentImplement: 10,
  notDoneRecently: 10,
  sameDifficultyOrEasier: 5,
  /** Hard filters (score never matters): excluded by the person, flagged for pain in the last 14 days, or needs missing equipment. */
} as const;

export const SWAP_RECENT_DAYS = 28;

/** Meal suggestions (premium Coach, spec §6.5). */
export const MEAL_SUGGESTION_RULES = {
  maxPerMeal: 1,
  maxPerDay: 3,
  /** On a rest day, suggest only when protein is at least this far behind the day's pace. */
  restDayProteinBehindG: 20,
  /** No suggestion when less than this much of the energy target remains. */
  minRemainingKcal: 150,
  /** A dismissed food is not suggested again for this many days. */
  dismissDays: 7,
  /** Foods logged within this many days score higher, so picks feel familiar. */
  recentFoodDays: 14,
} as const;

/** Protein floor while Coach mode is on, in g per kg body weight per day (spec §6). Applied inside
 *  estimateNutritionTargets as a floor on protein grams, never as a second target path. */
export const COACH_PROTEIN_FLOOR_G_PER_KG = 1.6;

/* ── Contracts the build implements (types only, no runtime yet) ──────── */

export type EstimateE1rm = (loadKg: number, reps: number) => number | null;

export type BuildExposures = (sessions: WorkoutSession[], exerciseId: string) => Exposure[];

export type DetectRecords = (
  session: WorkoutSession,
  previous: PersonalRecord[],
) => PersonalRecord[];

export type ClassifyProgress = (exposures: Exposure[], resetsUsed: number) => ProgressState;

export type PlanNextTarget = (
  slot: ExerciseSlot,
  exposures: Exposure[],
  state: ProgressState,
  settings: CoachSettings,
) => NextTarget;

export type RankSwaps = (
  current: Exercise,
  catalogue: Exercise[],
  settings: CoachSettings,
  recentSessions: WorkoutSession[],
) => SwapCandidate[];

/** Pure and deterministic: same input, same suggestions. Never writes to the diary. */
export type SuggestCoachMeals = (input: CoachMealInput, catalogue: readonly CoachMealCandidate[]) => CoachMealSuggestion[];

/** The slice of a catalogue food the suggestion function needs. The build maps the app's food
 *  catalogue (meal roles, diet pattern and exclusion checks already applied) onto this. */
export interface CoachMealCandidate {
  foodId: string;
  foodName: string;
  searchTerm: string;
  meals: CoachMealSlot[];
  /** Per typical portion, for scoring only; never shown. */
  kcal: number;
  proteinG: number;
  carbsG: number;
}

export type ReviewSession = (
  session: WorkoutSession,
  history: WorkoutSession[],
  records: PersonalRecord[],
  nutrition: CoachNutritionInput,
) => CoachFeedback[];
