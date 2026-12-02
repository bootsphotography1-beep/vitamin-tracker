import type { ExclusionTag } from "../data/foodTypes";
import type { MealSlot } from "./nutrition";
import { sanitizeFirstMeal, type FirstMealState } from "./firstMeal";
import { sanitizeFoodLogDraft, upsertFoodLogDraft, type FoodLogDraft } from "./foodLogDraft";
import { isValidKey } from "./dates";
import {
  DAILY_CHECKIN_CHANGED_EVENT,
  sanitizeDailyCheckIns,
  type DailyCheckInEntry,
} from "./dailyCheckIn";

export interface DiaryEntry {
  /** Unique entry id (uuid-ish). */
  id: string;
  /** Local date key YYYY-MM-DD the entry belongs to. */
  date: string;
  foodId: string;
  grams: number;
  /** Display snapshot (food may be edited/removed later). */
  name: string;
  qualifier?: string;
  meal: MealSlot;
  addedAt: number;
}

export interface CustomFood {
  id: string;
  name: string;
  /** Grams per label serving. */
  servingGrams: number;
  servingLabel: string;
  /** Amounts PER SERVING as entered (null = left blank = unknown). */
  perServing: {
    energy?: number | null;
    protein?: number | null;
    carbohydrates?: number | null;
    totalFat?: number | null;
    fiber?: number | null;
    calcium?: number | null;
    iron?: number | null;
    magnesium?: number | null;
    vitaminC?: number | null;
    vitaminD?: number | null;
    vitaminB12?: number | null;
    folateDfe?: number | null;
  };
  createdAt: number;
}

export interface Preferences {
  diet: "none" | "vegetarian" | "vegan";
  exclusions: ExclusionTag[];
}

/** A pinned food + portion. Saved independently of the diary: removing one
 *  never touches a diary entry, and it survives a reload/relaunch. No cloud
 *  or account sync is implied. */
export interface SavedPortion {
  id: string;
  foodId: string;
  grams: number;
  /** Display snapshot (the food may be edited/removed later). */
  name: string;
  qualifier?: string;
  savedAt: number;
}

export interface PersistedState {
  version: 1;
  diary: DiaryEntry[];
  customFoods: CustomFood[];
  preferences: Preferences;
  demo: boolean;
  /** Local dates explicitly marked complete, while they still have a dinner log. */
  completedDays?: string[];
  /** v6 addition. Optional on the way in so every earlier bloom:v1 payload
   *  (old diaries, custom foods, preferences) still loads unchanged. */
  savedPortions: SavedPortion[];
  /** M1 addition · first-run onboarding meal. Optional on the way in for
   *  the same reason: payloads written before onboarding load unchanged.
   *  Kept INSIDE bloom:v1 so a commit can write diary entries, the
   *  completed-save marker and onboarding progress in one durable write.
   *  undefined = never started (old shape preserved). */
  firstMeal?: FirstMealState | null;
  /** Round 7 · unfinished ORDINARY food-log checkpoint. Optional so every
   *  earlier bloom:v1 payload loads unchanged. Distinct from `firstMeal`: a
   *  walkthrough draft and an ordinary unfinished log never clear each other.
   *  Rides the same single durable write so a failed save keeps the input and
   *  a successful add clears it in the transaction that records the entry. */
  foodLogDraft?: FoodLogDraft | null;
  /** Round 7 · all independently started unfinished logs. Optional so every
   *  earlier bloom:v1 payload loads unchanged; `foodLogDraft` above is kept as
   *  a legacy mirror of the oldest entry for older readers. */
  foodLogDrafts?: FoodLogDraft[];
  /** Daily check-in · one entry per local day, editable the same day. Optional
   *  so every earlier bloom:v1 payload loads unchanged. Also included in the
   *  signed-in sync payload (see buildDailyCheckInSyncPayload). */
  dailyCheckIns?: DailyCheckInEntry[];
}

export const STORAGE_KEY = "bloom:v1";

export function defaultState(): PersistedState {
  return {
    version: 1,
    diary: [],
    customFoods: [],
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
  };
}

export interface LoadResult {
  state: PersistedState;
  /** Storage was readable but unusable → fall back to memory draft retention. */
  error: string | null;
}

export function loadState(): LoadResult {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: defaultState(), error: null };
    const parsed = JSON.parse(raw) as PersistedState;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1 || !Array.isArray(parsed.diary)) {
      return { state: defaultState(), error: "Saved data was unreadable. Your entries here are kept for this session." };
    }
    return { state: sanitize(parsed), error: null };
  } catch {
    return { state: defaultState(), error: "Saved data was unreadable. Your entries here are kept for this session." };
  }
}

function sanitize(s: PersistedState): PersistedState {
  const diary = (Array.isArray(s.diary) ? s.diary : []).filter(
    (e) => e && typeof e.id === "string" && typeof e.date === "string" &&
      typeof e.foodId === "string" && Number.isFinite(e.grams) && e.grams > 0,
  );
  const customFoods = (Array.isArray(s.customFoods) ? s.customFoods : []).filter(
    (c) => c && typeof c.id === "string" && typeof c.name === "string" && Number.isFinite(c.servingGrams) && c.servingGrams > 0,
  );
  const preferences = s.preferences ?? { diet: "none", exclusions: [] };
  // v6 saved portions are validated one by one. A payload written before v6
  // simply has no field; that is a valid empty list, not an error.
  const savedPortions = (Array.isArray(s.savedPortions) ? s.savedPortions : []).filter(
    (p) =>
      p &&
      typeof p.id === "string" &&
      typeof p.foodId === "string" &&
      typeof p.name === "string" &&
      Number.isFinite(p.grams) &&
      p.grams > 0,
  );
  // M1 onboarding state degrades on its own: a broken part is dropped, a
  // wholly unusable value reads as "never started", and the diary — the
  // user's real data — is never put at risk by it.
  const firstMeal = sanitizeFirstMeal(s.firstMeal);
  const foodLogDrafts = readFoodLogDrafts(s);
  const completedDays = readCompletedDays(s.completedDays, diary);
  // Daily check-ins: a missing field is simply an empty list (legacy payloads).
  const dailyCheckIns = sanitizeDailyCheckIns(s.dailyCheckIns);
  return {
    version: 1,
    diary,
    customFoods,
    preferences,
    demo: Boolean(s.demo),
    savedPortions,
    ...(completedDays.length ? { completedDays } : {}),
    ...(firstMeal ? { firstMeal } : {}),
    ...(foodLogDrafts.length ? { foodLogDrafts, foodLogDraft: foodLogDrafts[0] } : {}),
    ...(dailyCheckIns.length ? { dailyCheckIns } : {}),
  };
}

/** The saved daily check-ins, sanitized. Empty when absent or unreadable. */
export function readDailyCheckIns(): DailyCheckInEntry[] {
  return sanitizeDailyCheckIns(readRawState()?.dailyCheckIns);
}

/** Replace the saved daily check-in list inside bloom:v1, keeping every other
 *  field exactly as it is on disk. Returns null on success or an error message.
 *  Refuses to write when the stored payload exists but cannot be read, so a
 *  corrupt save is never overwritten by a check-in. */
export function writeDailyCheckIns(entries: DailyCheckInEntry[]): string | null {
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    const base = readRawState() ?? (existing ? null : defaultState());
    if (!base) return "Your check-in couldn't be saved. Your saved data is unreadable.";
    const next: PersistedState = { ...base, dailyCheckIns: sanitizeDailyCheckIns(entries) };
    if (!next.dailyCheckIns?.length) delete next.dailyCheckIns;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    try {
      window.dispatchEvent(new Event(DAILY_CHECKIN_CHANGED_EVENT));
    } catch {
      // Listeners are a convenience; the write has already landed.
    }
    return null;
  } catch {
    return "Your check-in couldn't be saved. Your draft is still here.";
  }
}

export function hasDinnerLog(diary: DiaryEntry[], date: string): boolean {
  return diary.some((entry) => entry.date === date && entry.meal === "dinner");
}

export function readCompletedDays(value: unknown, diary: DiaryEntry[]): string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const dinnerDates = new Set(diary.filter((entry) => entry?.meal === "dinner").map((entry) => entry.date));
  return [...new Set(value.filter((date): date is string =>
    typeof date === "string" && isValidKey(date) && dinnerDates.has(date),
  ))].sort();
}

/** Every unfinished log on disk, newest list first. The canonical `foodLogDrafts`
 *  array wins; a legacy single-slot `foodLogDraft` is promoted into it (never
 *  duplicated against an entry that already carries its id). */
export function readFoodLogDrafts(raw: PersistedState | null | undefined): FoodLogDraft[] {
  if (!raw) return [];
  let drafts: FoodLogDraft[] = [];
  if (Array.isArray(raw.foodLogDrafts)) {
    for (const candidate of raw.foodLogDrafts) {
      const draft = sanitizeFoodLogDraft(candidate);
      if (draft) drafts.push(draft);
    }
  }
  const legacy = sanitizeFoodLogDraft(raw.foodLogDraft);
  if (legacy) drafts = upsertFoodLogDraft(drafts, legacy);
  return drafts;
}

/** Write drafts as the canonical array, keeping the legacy single slot in sync
 *  for older readers. An empty list removes both fields entirely. */
export function withFoodLogDrafts(s: PersistedState, drafts: FoodLogDraft[]): PersistedState {
  const base: PersistedState = { ...s };
  delete base.foodLogDraft;
  delete base.foodLogDrafts;
  return drafts.length ? { ...base, foodLogDrafts: drafts, foodLogDraft: drafts[0] } : base;
}

/** Read the persisted payload currently on disk, WITHOUT sanitizing: this
 *  is the read side of a read-modify-write merge, so it must reflect the
 *  disk exactly. Null when absent or unreadable — callers fall back to
 *  their in-memory snapshot, which is today's plain-snapshot behavior. */
export function readRawState(): PersistedState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || (parsed as PersistedState).version !== 1 || !Array.isArray((parsed as PersistedState).diary)) {
      return null;
    }
    return parsed as PersistedState;
  } catch {
    return null;
  }
}

/** Returns null on success, or an error message. */
export function saveState(state: PersistedState): string | null {
  try {
    const { completedDays: candidates, ...base } = state;
    const completedDays = readCompletedDays(candidates, state.diary);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(completedDays.length ? { ...base, completedDays } : base));
    return null;
  } catch {
    return "Your entry couldn't be saved. Your draft is still here.";
  }
}
