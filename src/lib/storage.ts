import type { ExclusionTag } from "../data/foodTypes";
import type { MealSlot } from "./nutrition";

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
  /** v6 addition. Optional on the way in so every earlier bloom:v1 payload
   *  (old diaries, custom foods, preferences) still loads unchanged. */
  savedPortions: SavedPortion[];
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
  return { version: 1, diary, customFoods, preferences, demo: Boolean(s.demo), savedPortions };
}

/** Returns null on success, or an error message. */
export function saveState(state: PersistedState): string | null {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return null;
  } catch {
    return "Your entry couldn't be saved. Your draft is still here.";
  }
}
