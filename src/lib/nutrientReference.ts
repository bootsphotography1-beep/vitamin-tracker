import { NUTRIENT_MAP, NUTRIENTS, DV_SOURCE, DRI_SOURCE, type NutrientId, type Unit } from "../data/nutrients";
import {
  AGE_BANDS,
  DRI_ABSENT_NOTES,
  DRI_TABLE,
  type AgeBand,
  type DriKind,
  type DriNutrientTable,
  type ReferenceSex,
} from "../data/driTables";
import {
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  GOAL_DELTA_MAX_KG,
  GOAL_DELTA_MIN_KG,
  GOAL_PACE_MAX_KG,
  GOAL_PACE_MIN_KG,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  ageBandForAge,
  customMacroSplit,
  parseManualCalories,
  type ActivityLevel,
  type CalorieMode,
  type WeightGoal,
} from "./nutritionTargets";
import { round } from "./nutrition";

export type { AgeBand, ReferenceSex, DriKind };

/**
 * Reference API for the nutrition dashboard.
 *
 * Two INDEPENDENT reference kinds are always reported separately:
 *  1. `fdaDailyValue` — the FDA Daily Value (21 CFR 101.9), a general label
 *     reference for adults and children ≥ 4 years. Never a personalized
 *     target. Shown by default; no profile needed.
 *  2. `dri` — an RDA or AI for the adult
 *     band/sex in the user's opt-in local profile. REFERENCE ONLY — an RDA
 *     covers nearly all (97–98%) healthy individuals; an AI is not an RDA.
 *
 * Unknown is always null, never 0:
 *  - a nutrient with no fixed adult DRI (energy, protein, total fat) has
 *    `dri: null` plus an honest `note`;
 *  - a profile that has not set the needed band/sex yields `dri: null`;
 *  - percent functions return null (not 0) whenever the value or the
 *    reference is unknown, or the forms are not comparable.
 *
 * Form comparability is enforced, never assumed: USDA food values are the
 * chemical form recorded in the registry (e.g. preformed niacin mg), and
 * when a reference uses a different basis (niacin NE) both percent functions
 * refuse to compute (`driComparable` / `dvComparable` false).
 */

export interface NutritionProfile {
  /** Opt-in; absent = unset. Used only to pick DRI rows. */
  sex?: ReferenceSex;
  /** Opt-in first name, so Mike can greet the person by name. */
  firstName?: string;
  /** Opt-in adult age band; absent = unset. */
  ageBand?: AgeBand;
  /** Opt-in exact adult age in whole years (18–120). */
  age?: number;
  /** Opt-in height in centimetres (80–250). */
  heightCm?: number;
  /** Opt-in weight in kilograms (25–350). */
  weightKg?: number;
  /** Opt-in selected activity level for the maintenance estimate. */
  activity?: ActivityLevel;
  /** Opt-in weight goal. Absent = maintain, which is the published
   *  maintenance estimate and the 20/50/30 split. */
  goal?: WeightGoal;
  /** Opt-in signed target change in kilograms (a cut is negative, a gain
   *  positive), clamped to −90…90 kg. */
  goalDeltaKg?: number;
  /** Opt-in goal pace in kg per week for the Alma-style calorie orb. */
  goalPaceKgPerWeek?: number;
  /** Where the daily calories come from. Absent = "auto" (the activity-
   *  adjusted estimate), which is what every older profile means. */
  calorieMode?: CalorieMode;
  /** The person's own daily calories in whole kcal. Only kept while
   *  `calorieMode` is "manual"; it is their number, not a calculated one. */
  manualCalories?: number;
  /** Opt-in own macro split, as shares of the daily energy (0–1, adding up
   *  to 1). Absent = the goal's published split. Set from the first-run
   *  reveal; `estimateNutritionTargets` reads it for every macro target. */
  macroSplit?: { protein: number; carbohydrates: number; totalFat: number };
  /** Opt-in source of the activity level: "sync" when Apple Health derives
   *  it, "manual" when the person picked it themselves. */
  activitySource?: "sync" | "manual";
  /** "general" = the general FDA Daily Values stay in charge of the
   *  reference surface. It is independent of the energy profile: choosing
   *  it never touches age, height, weight or activity. */
  referenceMode?: "general";
}

export interface DriReferenceValue {
  kind: DriKind;
  /** In the reference unit. See `unit` when the food uses a different basis. */
  value: number;
  unit: Unit | "mg NE" | "g digestible";
  /** Where the value is published. */
  sourceUrl: string;
}

export interface NutrientReferenceInfo {
  id: NutrientId;
  label: string;
  unit: Unit;
  definition: string;
  /** FDA Daily Value (general label reference) or null when none exists. */
  fdaDailyValue: number | null;
  fdaDailyValueUnit: Unit | "mg NE";
  /** False when food values cannot be compared to the FDA DV (form mismatch). */
  dvComparable: boolean;
  /** Modeled adult DRI for the profile's band/sex, or null when unknown. */
  dri: DriReferenceValue | null;
  /** False when food values cannot be compared to the DRI (form mismatch). */
  driComparable: boolean;
  /** Why a reference is missing or not comparable; null when nothing to say. */
  note: string | null;
  /** Caveat carried by the DRI table entry itself (e.g. chromium 2001 AIs). */
  driCaveat: string | null;
}

const NO_PROFILE_NOTE =
  "Set your adult age band (and sex where the DRI differs) to show this RDA/AI reference.";

function resolveDri(
  id: NutrientId,
  profile?: NutritionProfile,
): { cell: DriNutrientTable; value: number; missing: "band" | "sex" | null } | null {
  const table = DRI_TABLE[id];
  if (!table) return null;
  if (!profile?.ageBand) {
    // Band-independent values still cannot be assumed: the DRI is
    // band-structured, so an unset band reads as unknown.
    return { cell: table, value: 0, missing: "band" };
  }
  const band = profile.ageBand;
  const base: { female: number; male: number } = { female: table.female, male: table.male };
  const override = table.byBand?.[band];
  const female = override?.female ?? base.female;
  const male = override?.male ?? base.male;
  if (!profile.sex) {
    if (female === male) return { cell: table, value: female, missing: null };
    return { cell: table, value: 0, missing: "sex" };
  }
  return { cell: table, value: profile.sex === "female" ? female : male, missing: null };
}

/** Full reference record for one nutrient, for an optional local profile. */
export function getNutrientReference(id: NutrientId, profile?: NutritionProfile): NutrientReferenceInfo {
  const def = NUTRIENT_MAP[id];
  const fdaDailyValueUnit = id === "niacin" ? "mg NE" : def.unit;
  const driUnit = id === "carbohydrates" ? "g digestible" : fdaDailyValueUnit;
  const formNote = def.referenceFormNote ?? def.driFormNote;
  const resolved = resolveDri(id, profile);
  const dri: DriReferenceValue | null = resolved && !resolved.missing
    ? { kind: resolved.cell.kind, value: resolved.value, unit: driUnit, sourceUrl: resolved.cell.sourceUrl }
    : null;
  const note = formNote ?? (resolved?.missing ? NO_PROFILE_NOTE : DRI_ABSENT_NOTES[id] ?? null);

  return {
    id,
    label: def.label,
    unit: def.unit,
    definition: def.definition,
    fdaDailyValue: def.dailyValue,
    fdaDailyValueUnit,
    dvComparable: !def.referenceFormNote && def.dailyValue != null,
    dri,
    driComparable: !formNote && dri != null,
    note,
    driCaveat: resolved?.cell.caveat ?? null,
  };
}

/** Reference records for the whole registry, in registry order. */
export function getAllNutrientReferences(profile?: NutritionProfile): NutrientReferenceInfo[] {
  return NUTRIENTS.map((n) => getNutrientReference(n.id, profile));
}

/** Percent of the FDA Daily Value, or null when unknown/not comparable. */
export function percentOfFdaDv(id: NutrientId, amount: number | null): number | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  const def = NUTRIENT_MAP[id];
  if (def.dailyValue == null) return null;
  if (def.referenceFormNote) return null; // form mismatch: refuse, never approximate
  return round((amount / def.dailyValue) * 100, 1);
}

/** Percent of the profile's DRI reference, or null when unknown/not comparable. */
export function percentOfDri(id: NutrientId, amount: number | null, profile?: NutritionProfile): number | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  const info = getNutrientReference(id, profile);
  if (info.dri == null || !info.driComparable) return null;
  return round((amount / info.dri.value) * 100, 1);
}

// ── Local opt-in profile persistence ───────────────────────────────────────
// One versioned key, fully independent of the diary/onboarding storage
// ("bloom:v1" in src/lib/storage.ts). Written only when the user opts in,
// never synced, and sanitized on read so a corrupted payload degrades to
// "unset" instead of poisoning the app.
//
// BACKWARDS COMPATIBILITY: the key and the payload version are unchanged,
// and the extension is additive — every field is optional. A payload
// written by an earlier build (version 1, sex and/or ageBand only) still
// loads unchanged, and a payload written now still loads in an earlier
// build (the extra keys are ignored there). A payload with a version this
// build does not know is unusable, exactly as before.

export const PROFILE_STORAGE_KEY = "bloom:nutrition-profile:v1";
const PROFILE_VERSION = 1;

const PROFILE_SAVE_ERROR = "Your nutrition profile couldn't be saved. Your saved profile hasn't changed.";
const PROFILE_READ_ERROR = "Your saved nutrition profile couldn't be read, so it was ignored.";

/** Safely narrow anything read from disk (or passed in) to a v1 profile.
 *  Unknown keys, wrong types and wrong versions are dropped, never throw. */
export function sanitizeProfile(raw: unknown): NutritionProfile | null {
  if (raw == null || typeof raw !== "object") return null;
  const v = raw as { version?: unknown };
  if (v.version !== PROFILE_VERSION) return null;
  return cleanProfile(raw);
}

const ACTIVITY_IDS = new Set(ACTIVITY_OPTIONS.map((option) => option.id));
const GOAL_IDS = new Set<string>(["cut", "maintain", "gain", "track-only"]);
const ACTIVITY_SOURCE_IDS = new Set<string>(["sync", "manual"]);

function parseStoredNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** The cleaned subset of a profile that is safe to persist.
 *
 *  Unknown keys are dropped, values outside their bounds are dropped, and
 *  the exact adult age derives its DRI band at this storage boundary — so
 *  an earlier ageBand-only setting keeps working, and an exact age always
 *  wins over a stale band.
 *
 *  The band stays in the profile even in the "general" reference mode: the
 *  FDA and DRI data stay independent, and the DISPLAY decides which one is
 *  in charge (see usesDriTable in components/reference/referenceState.ts).
 *  A person can therefore come back to their table without anything being
 *  read again at save time and without losing the choice. */
export function cleanProfile(raw: unknown): NutritionProfile {
  if (raw == null || typeof raw !== "object") return {};
  const v = raw as Record<string, unknown>;
  const profile: NutritionProfile = {};

  if (v.sex === "female" || v.sex === "male") profile.sex = v.sex;

  // The first name is a greeting, not a measurement: control characters are
  // stripped, the name is trimmed, capped at 40 characters, and an empty
  // name is dropped rather than stored.
  if (typeof v.firstName === "string") {
    const name = v.firstName
      .split("")
      .filter((character) => {
        const code = character.codePointAt(0) ?? 0;
        return code >= 32 && code !== 127;
      })
      .join("")
      .trim()
      .slice(0, 40)
      .trim();
    if (name) profile.firstName = name;
  }
  if (typeof v.activity === "string" && ACTIVITY_IDS.has(v.activity as ActivityLevel)) {
    profile.activity = v.activity as ActivityLevel;
  }
  if (v.referenceMode === "general") profile.referenceMode = "general";

  const age = parseStoredNumber(v.age);
  if (age != null && Number.isInteger(age) && age >= AGE_MIN && age <= AGE_MAX) profile.age = age;

  const heightCm = parseStoredNumber(v.heightCm);
  if (heightCm != null && heightCm >= HEIGHT_MIN_CM && heightCm <= HEIGHT_MAX_CM) profile.heightCm = heightCm;

  const weightKg = parseStoredNumber(v.weightKg);
  if (weightKg != null && weightKg >= WEIGHT_MIN_KG && weightKg <= WEIGHT_MAX_KG) profile.weightKg = weightKg;

  if (typeof v.goal === "string" && GOAL_IDS.has(v.goal)) profile.goal = v.goal as WeightGoal;

  // Track-only has no weight delta or pace target.
  if (profile.goal !== "track-only") {
    const goalDeltaKg = parseStoredNumber(v.goalDeltaKg);
    if (goalDeltaKg != null) {
      profile.goalDeltaKg = round(
        Math.min(GOAL_DELTA_MAX_KG, Math.max(GOAL_DELTA_MIN_KG, goalDeltaKg)),
        2,
      );
    }

    const goalPaceKgPerWeek = parseStoredNumber(v.goalPaceKgPerWeek);
    if (goalPaceKgPerWeek != null) {
      profile.goalPaceKgPerWeek = round(
        Math.min(GOAL_PACE_MAX_KG, Math.max(GOAL_PACE_MIN_KG, goalPaceKgPerWeek)),
        2,
      );
    }
  }

  // The calorie goal is "auto" unless a usable whole-number manual value
  // comes with it. A manual mode without a valid number falls back to auto
  // (never to a guessed number), a stray value in auto mode is dropped, and
  // track-only has no calorie goal at all, so a manual number is not kept.
  if (v.calorieMode === "manual" && profile.goal !== "track-only") {
    const manualCalories = parseManualCalories(v.manualCalories);
    if (manualCalories != null) {
      profile.calorieMode = "manual";
      profile.manualCalories = manualCalories;
    }
  }

  // A custom macro split is kept only when it is a complete, usable split
  // (each share 5–90%, adding up to 100%); otherwise the goal's own split
  // stays in charge. Track-only has no macro targets.
  if (profile.goal !== "track-only") {
    const split = customMacroSplit(v.macroSplit);
    if (split) {
      profile.macroSplit = {
        protein: round(split.protein, 4),
        carbohydrates: round(split.carbohydrates, 4),
        totalFat: round(split.totalFat, 4),
      };
    }
  }

  if (typeof v.activitySource === "string" && ACTIVITY_SOURCE_IDS.has(v.activitySource)) {
    profile.activitySource = v.activitySource as "sync" | "manual";
  }

  const derived = profile.age != null ? ageBandForAge(profile.age) : null;
  const stored = typeof v.ageBand === "string" && (AGE_BANDS as readonly string[]).includes(v.ageBand)
    ? (v.ageBand as AgeBand)
    : null;
  const band = derived ?? stored;
  if (band) profile.ageBand = band;

  return profile;
}

export interface ProfileLoadResult {
  /** Sanitized profile; {} when nothing usable is stored. */
  profile: NutritionProfile;
  /** UI-readable failure, or null. */
  error: string | null;
}

export function loadProfile(): ProfileLoadResult {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { profile: {}, error: null };
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    const profile = sanitizeProfile(parsed);
    if (profile == null) return { profile: {}, error: PROFILE_READ_ERROR };
    return { profile, error: null };
  } catch {
    return { profile: {}, error: PROFILE_READ_ERROR };
  }
}

/** Returns null on success, or a UI-readable error message.
 *
 *  Only the cleaned data is persisted: unknown keys, out-of-bounds values
 *  and a stale age band never reach storage, and the exact adult age
 *  derives the band that is written. */
export function saveProfile(profile: NutritionProfile): string | null {
  if (profile == null || typeof profile !== "object") return "That profile couldn't be saved.";
  const clean = cleanProfile(profile);
  try {
    window.localStorage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({ version: PROFILE_VERSION, ...clean }),
    );
    return null;
  } catch {
    return PROFILE_SAVE_ERROR;
  }
}

/** Remove the stored profile. Returns null on success, or an error message. */
export function clearProfile(): string | null {
  try {
    window.localStorage.removeItem(PROFILE_STORAGE_KEY);
    return null;
  } catch {
    return "Your nutrition profile couldn't be removed.";
  }
}

/** Source citations for UI display. */
export { DV_SOURCE, DRI_SOURCE };
