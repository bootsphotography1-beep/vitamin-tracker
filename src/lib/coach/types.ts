import type { Equipment, WeightUnit, Enrollment, WorkoutSession, PersonalRecord } from "../train/types";
import type { RestToneId } from "../train/restTones";
export type * from "../train/types";

export type FeedbackKind =
  | "pr"
  | "add-load"
  | "add-reps"
  | "too-light"
  | "stall-reset"
  | "plateau-swap"
  | "regression-check"
  | "protein-nudge"
  | "consistency"
  | "pain-swap";

/** A message from Mike as Coach. Copy lives in copy.ts, keyed by kind; params fill it. */
export interface CoachFeedback {
  id: string;
  kind: FeedbackKind;
  exerciseId?: string;
  sessionId?: string;
  params: Record<string, string | number>;
  createdAt: string;
  dismissedAt: string | null;
}

export interface SwapCandidate {
  exerciseId: string;
  /** Higher is a better fit. */
  score: number;
  /** Plain-language reasons shown under the option, e.g. "Same muscles, new angle". */
  reasons: string[];
}

/* ── Settings and the nutrition bridge ─────────────────────────────────── */

export interface CoachSettings {
  /** The Coach switch. Train itself is always on for everyone; this only turns the premium Coach
   *  layer (targets, review, plateau logic, protein floor, meal suggestions) on or off, and it is
   *  ignored without Premium. Default true once the person has Premium (spec §2a, §6.5). */
  enabled: boolean;
  unit: WeightUnit;
  /** Smallest jumps the person's gym allows, in their unit. */
  increments: {
    barbellUpper: number;
    barbellLower: number;
    dumbbell: number;
    machine: number;
  };
  /** Equipment the person has, for programs and swaps. */
  equipment: Equipment[];
  /** Exercises the person never wants suggested. */
  excludedExercises: string[];
  restTimerSound: boolean;
  /** Which sound ends a rest. Absent is the classic bell. */
  restTimerTone?: RestToneId;
  /** How loud it rings while Mike is open, 0 to 100. Absent is 100. */
  restTimerVolume?: number;
  /** Absent until enabled. Train remembers the source, never the readings. */
  heartRate?: { source: "health" | "watch" | "strap"; strapId?: string };
  /** The person has seen the Bluetooth introduction. Never store scan results or names. */
  wearableIntroSeen?: boolean;
}

/** What Coach hands the nutrition targets. One path only: estimateNutritionTargets stays the
 *  single source of macro grams (owner rule, 2026-12-12); this is an input to it, not a second target. */
export interface CoachNutritionInput {
  /** True only with Premium and the Coach switch on. Free users' targets never change. */
  coachEnabled: boolean;
  /** Neutral flag from the on-device profile module; Coach never sees why it is set. */
  proteinPriority: boolean;
  /** True when a session is planned or logged for the day. */
  trainingDay: boolean;
}

/* ── Meal suggestions (premium Coach, spec §6.5) ─────────────────────── */

/** Same meal ids as the diary and the Blood Buddy shadow foods. Kept local so this folder has no app imports. */
export type CoachMealSlot = "breakfast" | "lunch" | "dinner" | "snacks";

/** Why a food was suggested. Targets and training only: never a health outcome, a blood value,
 *  a supplement, a medication or a deficiency. */
export type CoachSuggestionReason = "training-day-protein" | "remaining-protein" | "remaining-carbs";

/** One suggested food, shown as a shadow row inside a meal card on Today (the Blood Buddy row
 *  pattern). Food name only: no serving, grams or calories, and it is never written to the diary.
 *  The person adds it through the normal Add food search. Computed when Today renders; not stored. */
export interface CoachMealSuggestion {
  /** Stable for the day: `${forDate}:${meal}:${foodId}`. */
  id: string;
  source: "mike-coach";
  /** Local day key (YYYY-MM-DD). Today only in MVP. */
  forDate: string;
  meal: CoachMealSlot;
  /** Catalogue food id. */
  foodId: string;
  foodName: string;
  /** Prefill for the Add food search. */
  searchTerm: string;
  reason: CoachSuggestionReason;
}

/** What the suggestion function reads. Targets come from estimateNutritionTargets (with the Coach
 *  protein floor); nothing here is a second target path. Grams and kcal are internal only. */
export interface CoachMealInput {
  forDate: string;
  nutrition: CoachNutritionInput;
  targets: { kcal: number; proteinG: number; carbsG: number; fatG: number };
  eaten: { kcal: number; proteinG: number; carbsG: number; fatG: number };
  /** Meals with at least one entry today. An empty diary gets no suggestions. */
  loggedMeals: CoachMealSlot[];
  /** Meal right after today's session, when one is planned or logged. */
  postSessionMeal: CoachMealSlot | null;
  /** Catalogue food ids logged in the last 14 days, for familiar picks. */
  recentFoodIds: string[];
  dismissed: CoachDismissal[];
}

export interface CoachDismissal {
  foodId: string;
  /** Local day key when it was dismissed. */
  date: string;
}

/* ── Storage envelope (on the device only) ─────────────────────────────── */

export const COACH_STORAGE_KEY = "mike:coach:v1";

export interface CoachStore {
  v: 1;
  settings: CoachSettings;
  enrollment: Enrollment | null;
  sessions: WorkoutSession[];
  records: PersonalRecord[];
  feedback: CoachFeedback[];
  /** exerciseId → number of stall resets already used, for plateau detection. */
  resets: Record<string, number>;
  /** Dismissed meal suggestions; pruned after MEAL_SUGGESTION_RULES.dismissDays. */
  dismissedSuggestions: CoachDismissal[];
}
