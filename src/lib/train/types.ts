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
  | "hip-adduction"
  | "hip-abduction"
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
  /** Slots with the same id move together, in their original relative order. */
  supersetId?: string;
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

export const SET_KINDS = ["working", "warmup", "drop", "failure", "myo-reps", "rest-pause"] as const;
export type SetKind = typeof SET_KINDS[number];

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
  supersetId?: string;
  /** The program slot this fills, when the session came from a program. */
  slotId?: string;
  /** Set when a swap replaced the slot's exercise for this session only. */
  swappedFrom?: string;
  sets: LoggedSet[];
  note?: string;
}

export interface WorkoutSession {
  /** Recorded moving time can exclude pauses between start and end. */
  durationSeconds?: number;
  /** A quick entry has no measured exercise duration. */
  untimed?: boolean;
  /** Stable local session id. */
  id: string;
  startedAt: string;
  endedAt: string | null;
  /** Local date key YYYY-MM-DD the session counts toward (day cut-off honoured). */
  date: string;
  programId?: string;
  dayId?: string;
  /** The workout's name as shown in the logger ("Upper push", "Full body A"). */
  name?: string;
  /** The custom plan this session was started from. */
  customPlanId?: string;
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

