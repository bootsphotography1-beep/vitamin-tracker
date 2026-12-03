import type { ExclusionTag } from "../data/foodTypes";
import type { MealSlot } from "./nutrition";
import { sanitizeFirstMeal, type FirstMealState } from "./firstMeal";
import { sanitizeFoodLogDraft, upsertFoodLogDraft, type FoodLogDraft } from "./foodLogDraft";
import { isValidKey } from "./dates";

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
  brand?: string;
  gtinUpc?: string;
  sourceLabelPhotoScanned?: boolean;
  /** Grams per label serving. */
  servingGrams: number;
  servingLabel: string;
  /** True for fast macro-only quick logs so Search & My foods don't clutter. */
  quickMacro?: boolean;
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
    potassium?: number | null;
    sodium?: number | null;
    vitaminA?: number | null;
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

export interface CustomRecipeIngredient {
  foodId: string;
  grams: number;
  name: string;
}

export interface CustomRecipe {
  id: string;
  name: string;
  servings: number;
  ingredients: CustomRecipeIngredient[];
  createdAt: number;
}

export interface PersistedState {
  version: 1;
  diary: DiaryEntry[];
  customFoods: CustomFood[];
  customRecipes?: CustomRecipe[];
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

export function sanitizePersistedState(raw: unknown): PersistedState | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as PersistedState;
  if (parsed.version !== 1 || !Array.isArray(parsed.diary)) return null;
  return sanitize(parsed);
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
  const customRecipes = sanitizeCustomRecipes(s.customRecipes);
  return {
    version: 1,
    diary,
    customFoods,
    ...(customRecipes.length ? { customRecipes } : {}),
    preferences,
    demo: Boolean(s.demo),
    savedPortions,
    ...(completedDays.length ? { completedDays } : {}),
    ...(firstMeal ? { firstMeal } : {}),
    ...(foodLogDrafts.length ? { foodLogDrafts, foodLogDraft: foodLogDrafts[0] } : {}),
  };
}

export function sanitizeCustomRecipes(raw: unknown): CustomRecipe[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomRecipe[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const item = r as Partial<CustomRecipe>;
    if (typeof item.id !== "string" || !item.id || typeof item.name !== "string" || !item.name.trim()) continue;
    const servings = typeof item.servings === "number" && Number.isFinite(item.servings) && item.servings > 0 ? item.servings : 1;
    const ingredients = (Array.isArray(item.ingredients) ? item.ingredients : []).filter(
      (ing): ing is CustomRecipeIngredient =>
        !!ing &&
        typeof ing.foodId === "string" &&
        ing.foodId.length > 0 &&
        typeof ing.name === "string" &&
        typeof ing.grams === "number" &&
        Number.isFinite(ing.grams) &&
        ing.grams > 0,
    );
    if (ingredients.length === 0) continue;
    out.push({
      id: item.id,
      name: item.name.trim(),
      servings,
      ingredients,
      createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : 0,
    });
  }
  return out;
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

/* ------------------------------------------------------------------ */
/* deferred durable writes (optimistic restore)                         */
/* ------------------------------------------------------------------ */

/** A durable write that was deliberately moved AFTER the next paint, so an
 *  explicit restore answers the tap immediately instead of waiting for a
 *  full-payload parse + stringify + setItem.
 *
 *  Safety rules: tasks run FIFO and exactly once; any other durable writer
 *  calls `flushDurableWrites()` first (so it never reads a disk that is
 *  missing a restore the user already sees); and the page flushes everything
 *  when it is hidden or unloaded, so the window in which the data is only in
 *  memory is a single frame, never a lifetime. A task reports its own
 *  failure (the caller rolls the UI back) — the queue never swallows it. */
const durableQueue: Array<() => void> = [];
let durableListenersInstalled = false;

function installDurableListeners(): void {
  if (durableListenersInstalled || typeof window === "undefined") return;
  durableListenersInstalled = true;
  window.addEventListener("pagehide", flushDurableWrites);
  window.addEventListener("beforeunload", flushDurableWrites);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDurableWrites();
  });
}

export function flushDurableWrites(): void {
  // A task may enqueue nothing, but guard against re-entrancy anyway.
  while (durableQueue.length > 0) {
    const task = durableQueue.shift();
    try {
      task?.();
    } catch {
      // The task reports its own outcome; one failure must not strand the rest.
    }
  }
}

export function scheduleDurableWrite(task: () => void): void {
  installDurableListeners();
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    const at = durableQueue.indexOf(once);
    if (at >= 0) durableQueue.splice(at, 1);
    task();
  };
  durableQueue.push(once);
  // After the next paint; the timer is the fallback for a hidden tab where
  // animation frames do not fire.
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => window.setTimeout(flushDurableWrites, 0));
  }
  window.setTimeout(flushDurableWrites, 150);
}
