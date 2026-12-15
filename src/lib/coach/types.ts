/** Coach mode · data model (SCAFFOLD ONLY, not wired into the app).
 *
 *  Spec: docs/coach-mode/SPEC.md (vault copy: projects/native-apps/vitamin-tracker/coach-mode/).
 *  Nothing imports this module yet; tests/coach-scaffold.test.ts keeps it that way until the
 *  Figma pass is approved and the build starts.
 *
 *  Privacy rules this model is shaped around:
 *   - Workout logs are health data. They stay on the device only (Fin, 2026-12-15: no sync and no
 *     new table for now) and never reach analytics, Superwall or any AI service. Export is the
 *     person's own copy.
 *   - Coach never reads the appetite-support answers directly. The nutrition bridge receives one
 *     neutral boolean (`proteinPriority`) computed by the on-device profile module, so this folder
 *     stays out of the on-device allowlist in the appetite-support privacy test.
 *
 *  Units: amounts are stored as typed (amount + unit) and never converted for display, matching
 *  the diary's rule. `kg` is a derived basis for maths only. */

/* ── Exercise catalogue (static, bundled) ─────────────────────────────── */

export type MuscleGroup =
  | "chest"
  | "upper-back"
  | "lats"
  | "shoulders"
  | "rear-delts"
  | "biceps"
  | "triceps"
  | "forearms"
  | "quads"
  | "hamstrings"
  | "glutes"
  | "calves"
  | "adductors"
  | "core";

/** Movement pattern: the main key Coach uses to find a fair swap. */
export type MovementPattern =
  | "squat"
  | "hinge"
  | "lunge"
  | "horizontal-push"
  | "vertical-push"
  | "horizontal-pull"
  | "vertical-pull"
  | "elbow-flexion"
  | "elbow-extension"
  | "knee-flexion"
  | "knee-extension"
  | "hip-extension"
  | "calf-raise"
  | "carry"
  | "core-anti-extension"
  | "core-rotation"
  | "lateral-raise"
  | "fly";

export type Equipment =
  | "barbell"
  | "dumbbell"
  | "kettlebell"
  | "cable"
  | "machine"
  | "smith-machine"
  | "ez-bar"
  | "trap-bar"
  | "bench"
  | "pull-up-bar"
  | "band"
  | "bodyweight";

/** How a load can grow. Picks the default increment and the progression copy. */
export type LoadKind = "barbell" | "dumbbell-pair" | "dumbbell-single" | "machine-stack" | "bodyweight" | "bodyweight-plus";

export type Difficulty = "beginner" | "intermediate" | "advanced";

export interface Exercise {
  /** Stable id, e.g. "barbell-back-squat". Never reused. */
  id: string;
  name: string;
  pattern: MovementPattern;
  primary: MuscleGroup[];
  secondary: MuscleGroup[];
  equipment: Equipment[];
  loadKind: LoadKind;
  difficulty: Difficulty;
  /** Compound lifts anchor a session and get the heavier rep ranges. */
  compound: boolean;
  /** Short form cues shown under the demo. Plain sentences, sentence case. */
  cues: string[];
  /** Licensed demo media, bundled on the device. Null until a licensed clip exists. */
  media: ExerciseMedia | null;
}

export interface ExerciseMedia {
  /** Bundled path, e.g. "coach/media/barbell-back-squat.mp4". */
  clip: string;
  poster: string;
  /** Licence record, e.g. "movekit-gym-pack-2026-12". Shown on the credits screen when a licence needs it. */
  licence: string;
  /** The vendor's own id for audits and re-downloads. */
  vendorId: string;
}

/* ── Programs (preloaded templates) ───────────────────────────────────── */

export type ProgressionScheme =
  /** Work up through a rep range at a fixed load, then add load and drop back to the bottom. */
  | "double"
  /** Add load every successful session (novice main lifts). */
  | "linear"
  /** One heavy top set, then back-off sets at a fixed percentage. */
  | "top-set-backoff";

export type SlotRole = "main" | "secondary" | "accessory";

export interface RepRange {
  min: number;
  max: number;
}

export interface ExerciseSlot {
  id: string;
  exerciseId: string;
  role: SlotRole;
  sets: number;
  reps: RepRange;
  /** Reps in reserve Coach aims for on working sets (1 = one more rep was possible). */
  targetRir: number;
  restSeconds: number;
  progression: ProgressionScheme;
}

export interface ProgramDay {
  id: string;
  /** e.g. "Upper A". */
  name: string;
  slots: ExerciseSlot[];
}

export type ProgramGoal = "strength" | "muscle" | "foundation";

export interface Program {
  id: string;
  name: string;
  summary: string;
  goal: ProgramGoal;
  level: Difficulty;
  daysPerWeek: number;
  /** Rough session length in minutes, for the picker. */
  sessionMinutes: number;
  equipment: Equipment[];
  days: ProgramDay[];
}

/** The person's copy of a program: where they are and what they changed. */
export interface Enrollment {
  programId: string;
  startedAt: string;
  /** Index into Program.days for the next session. */
  nextDayIndex: number;
  /** slot id → replacement exercise id, from accepted swaps. */
  swaps: Record<string, string>;
  /** Slots the person skipped for good. */
  removedSlots: string[];
}

/* ── Sessions (what the person actually did) ──────────────────────────── */

export type WeightUnit = "kg" | "lb";

/** A load as typed. Never converted for display. */
export interface TypedLoad {
  amount: number;
  unit: WeightUnit;
}

export type SetKind = "warmup" | "working" | "drop" | "failure";

export interface LoggedSet {
  id: string;
  kind: SetKind;
  /** Null for pure bodyweight sets. `bodyweight-plus` stores the added load only. */
  load: TypedLoad | null;
  reps: number;
  /** Optional: reps the person felt they had left. */
  rir?: number;
  completedAt: string;
  /** "This hurt": Coach never pushes load on this exercise next time and offers a swap. */
  pain?: boolean;
}

export interface SessionExercise {
  exerciseId: string;
  /** The program slot this fills, when the session came from a program. */
  slotId?: string;
  /** Set when a swap replaced the slot's exercise for this session only. */
  swappedFrom?: string;
  sets: LoggedSet[];
  note?: string;
}

export interface WorkoutSession {
  /** Idempotency key for sync, like the diary's clientEntryId. */
  id: string;
  startedAt: string;
  endedAt: string | null;
  /** Local date key YYYY-MM-DD the session counts toward (day cut-off honoured). */
  date: string;
  programId?: string;
  dayId?: string;
  exercises: SessionExercise[];
  /** True when Coach planned this as a lighter week. Deload sessions never count toward a stall. */
  deload: boolean;
  note?: string;
  updatedAt: string;
  editVersion: number;
  /** Soft delete with undo, never a confirmation dialog. */
  deletedAt: string | null;
}

/* ── Progress, records and Coach's calls ──────────────────────────────── */

export type RecordKind = "heaviest" | "best-e1rm" | "reps-at-load" | "best-set-volume";

export interface PersonalRecord {
  exerciseId: string;
  kind: RecordKind;
  /** kg basis for heaviest / e1rm / volume; reps for reps-at-load. */
  value: number;
  /** For reps-at-load: the load the reps were done at. */
  atLoad?: TypedLoad;
  sessionId: string;
  setId: string;
  achievedAt: string;
}

/** One exposure = one session's working sets for one exercise. Built from WorkoutSession. */
export interface Exposure {
  sessionId: string;
  date: string;
  exerciseId: string;
  topSetE1rmKg: number;
  bestLoadKg: number;
  totalWorkingReps: number;
  hitTopOfRange: boolean;
  deload: boolean;
  pain: boolean;
  /** Share of the planned working sets that were completed (0–1). */
  completion: number;
}

export type ProgressState =
  | "building" // fewer exposures than Coach needs to judge
  | "progressing"
  | "stalled" // 3 exposures with no progress of any kind
  | "plateau" // stalled again after a reset, or 6 flat exposures
  | "regressing"; // top-set e1RM down 5% or more over 2 exposures

/** Next-session target Coach shows on the set rows ("Mike's call"). */
export interface NextTarget {
  exerciseId: string;
  slotId?: string;
  load: TypedLoad | null;
  reps: RepRange;
  sets: number;
  reason: TargetReason;
}

export type TargetReason =
  | "first-time" // work up to a set at RIR 2, Coach learns from it
  | "add-load" // every working set hit the top of the range
  | "add-reps" // hold the load, beat last time by a rep
  | "reset" // stall → drop about 10% and rebuild
  | "hold-after-pain" // no load increase after a pain flag
  | "deload";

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
