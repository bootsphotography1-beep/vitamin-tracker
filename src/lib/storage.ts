import type { ExclusionTag } from "../data/foodTypes";
import { sanitizeFoodOrders, type FoodOrder } from "./diaryFoodOrder";
import type { MealId } from "./diaryMeals";
import { sanitizeFirstMeal, type FirstMealState } from "./firstMeal";
import { isValidKey } from "./dates";
import { t } from "../i18n";
import { isAgentSnapshot } from "./agentSource";
import { migrateRowUnits } from "./loggedAmount";

export interface DiaryEntry {
  /** Unique entry id (uuid-ish). */
  id: string;
  /** Local date key YYYY-MM-DD the entry belongs to. */
  date: string;
  foodId: string;
  /** Nutrition basis only (amount × grams per unit, fixed at log time). Never shown as the food's amount. */
  grams: number;
  /** The amount as typed and its unit ("5.5" + "oz", "0.5" + "cup", "150" + "g"). Shown everywhere the food's
   *  amount appears; never converted. Optional on the way in: rows written before units were stored are
   *  migrated to `{ amount: grams, unit: "g" }` when loaded (see `migrateRowUnits`). */
  amount?: number;
  unit?: string;
  /** Display snapshot (food may be edited/removed later). */
  name: string;
  /** Optional title entered when reviewing a group of foods. */
  mealTitle?: string;
  qualifier?: string;
  /** A default meal id (breakfast, lunch, dinner, snacks) or the lowercase uuid of a meal the person added. Never reassigned
   *  when a meal is hidden or removed; a meal id this device does not know shows under "Other meal". */
  meal: MealId;
  addedAt: number;
  /** Set when a connected AI agent logged this entry. Carried from the synced servings snapshot
   *  (`agentMarkerFromSnapshot`); display only. Absent for everything the person logged in the app. */
  agent?: { client: string; grantId: string };
}

export interface CustomFood {
  id: string;
  name: string;
  brand?: string;
  gtinUpc?: string;
  sourceLabelPhotoScanned?: boolean;
  labelRegion?: "US" | "CA" | "EU" | "AU";
  supplement?: boolean;
  /** The shelf a scanned package belongs on ("Breakfast cereal"), from the label scan; editable, may be absent. */
  category?: string;
  /** Grams per label serving. */
  servingGrams: number;
  servingLabel: string;
  /** The serving amount as originally typed (e.g. 1 for "1 tbsp"). Preserved so the food's own unit survives logging, edit and re-log. */
  servingAmount?: number;
  /** The unit id the serving was entered in (e.g. "tbsp", "oz", "g"). Preserved so the portion screen opens in the food's own unit. */
  servingUnitId?: string;
  /** Present when a cooked weight was given: the serving as typed (e.g. 400 g raw). The serving fields above then hold
   *  the cooked weight the typed amounts now weigh (lib/cookedWeight.ts). Local detail: a device without it still
   *  scales the food correctly. */
  uncookedServing?: { amount: number; unitId: string; grams: number };
  /** True for fast macro-only quick logs so Search & My foods don't clutter. */
  quickMacro?: boolean;
  /** Per-food opt-out from shared custom-food verification (typed foods; default false/absent). */
  shareOptOut?: boolean;
  /** The food came from the account without a recorded sharing choice, so this device never submits it. */
  shareUnknown?: boolean;
  /** Deleted by the person while diary entries still use it: kept so those entries keep their nutrients, but hidden
   *  from My foods, Custom meals, search and barcode lookup. */
  archived?: boolean;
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
    /** v9.1: every other tracked nutrient. Keys are `NutrientId`s; amounts per serving in the nutrient's own unit. */
    saturatedFat?: number | null;
    monounsaturatedFat?: number | null;
    polyunsaturatedFat?: number | null;
    transFat?: number | null;
    sugar?: number | null;
    /** Carbohydrates minus fiber, stored at save time when carbohydrates is known. */
    netCarbs?: number | null;
    cholesterol?: number | null;
    vitaminE?: number | null;
    vitaminK?: number | null;
    thiamin?: number | null;
    riboflavin?: number | null;
    niacin?: number | null;
    vitaminB6?: number | null;
    pantothenicAcid?: number | null;
    biotin?: number | null;
    phosphorus?: number | null;
    zinc?: number | null;
    copper?: number | null;
    manganese?: number | null;
    selenium?: number | null;
    iodine?: number | null;
    fluoride?: number | null;
    chloride?: number | null;
    molybdenum?: number | null;
    chromium?: number | null;
    choline?: number | null;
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
  /** The saved amount in its own unit (see DiaryEntry.amount / unit). */
  amount?: number;
  unit?: string;
  /** Display snapshot (the food may be edited/removed later). */
  name: string;
  qualifier?: string;
  savedAt: number;
}

export interface CustomRecipeIngredient {
  foodId: string;
  grams: number;
  /** The ingredient amount in its own unit (see DiaryEntry.amount / unit). */
  amount?: number;
  unit?: string;
  name: string;
}

export interface CustomRecipe {
  id: string;
  name: string;
  servings: number;
  ingredients: CustomRecipeIngredient[];
  /** Optional total weight of the finished meal, so portions can be logged by cooked weight. */
  cookedGrams?: number;
  /** The unit that weight was typed in. */
  cookedUnit?: "g" | "oz";
  createdAt: number;
}

export interface PersistedState {
  version: 1;
  diary: DiaryEntry[];
  foodOrders?: FoodOrder[];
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
  /** Legacy only. Older builds saved unfinished food logs here. Mike no longer keeps drafts, so these
   *  are read tolerantly (any shape, never rendered) and dropped on the next write. */
  foodLogDraft?: unknown;
  foodLogDrafts?: unknown;
  /** W-02 · revision number. Every write moves it forward, so a tab can tell
   *  that the blob changed since it last read it. Optional on the way in: a
   *  payload written before W-02 has none. Never part of the sanitized state a
   *  screen sees. */
  rev?: number;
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
  const { stamp: _stamp, ...loaded } = loadStateWithStamp();
  return loaded;
}

/** loadState plus the stamp of the very string it parsed, so a tab starts out
 *  knowing exactly which revision its memory came from. */
export function loadStateWithStamp(): LoadResult & { stamp: string } {
  const unreadable = t("Saved data was unreadable. Your entries here are kept for this session.");
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: defaultState(), error: null, stamp: "" };
    const parsed = JSON.parse(raw) as PersistedState;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1 || !Array.isArray(parsed.diary)) {
      return { state: defaultState(), error: unreadable, stamp: stampOf(raw) };
    }
    return { state: sanitize(parsed), error: null, stamp: stampOf(raw) };
  } catch {
    return { state: defaultState(), error: unreadable, stamp: "" };
  }
}

/** Small, stable checksum (FNV-1a, 32 bit) of a serialized blob. */
function checksum(raw: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + ":" + raw.length.toString(36);
}

/** W-02 · the stamp of one raw bloom:v1 string: `r<rev>:<checksum of the
 *  bytes>`, or `legacy:<checksum>` for a payload with no revision (from before
 *  W-02). The checksum is in EVERY stamp, so a writer that rewrites the blob
 *  but keeps the revision it read (an older build spreading the payload back)
 *  still changes the stamp and is seen as "changed". The revision is always the
 *  LAST field written, so it is read from the tail without parsing. Computed
 *  from the string it is given, never from a second read. */
export function stampOf(raw: string): string {
  const rev = revOfRaw(raw);
  return rev > 0 ? `r${rev}:${checksum(raw)}` : `legacy:${checksum(raw)}`;
}

function revOfRaw(raw: string): number {
  const match = /,"rev":(\d{1,15})\}$/.exec(raw);
  const rev = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(rev) ? rev : 0;
}

/** The revision number inside a stamp (0 for a legacy or empty stamp). */
export function revOfStamp(stamp: string | undefined): number {
  const match = /^r(\d+):/.exec(stamp ?? "");
  return match ? Number(match[1]) : 0;
}

/** The blob on disk together with its stamp, from ONE read, so the payload and
 *  the stamp always describe the same bytes. Null when absent or unreadable. */
export function readSnapshot(): { raw: PersistedState; stamp: string } | null {
  try {
    const text = window.localStorage.getItem(STORAGE_KEY);
    if (!text) return null;
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || (parsed as PersistedState).version !== 1 || !Array.isArray((parsed as PersistedState).diary)) {
      return null;
    }
    return { raw: parsed as PersistedState, stamp: stampOf(text) };
  } catch {
    return null;
  }
}

/** The stamp of what bloom:v1 holds right now ("" when nothing is stored). */
export function readStamp(): string {
  try {
    const text = window.localStorage.getItem(STORAGE_KEY);
    return text === null ? "" : stampOf(text);
  } catch {
    return "";
  }
}

/** Three-way merge of two id-keyed lists against the list both were derived
 *  from. Nothing is dropped unless one side deleted it and the other side did
 *  not touch it: a local add, a remote add, a local edit and a remote edit all
 *  survive, and an edit that meets a delete keeps the food. Rows keep the local
 *  order; rows only the remote side has follow. */
export function mergeById<T extends { id: string }>(
  base: readonly T[],
  local: readonly T[],
  remote: readonly T[],
  keep: (id: string) => boolean = () => false,
): T[] {
  const same = (a: T | undefined, b: T | undefined) => JSON.stringify(a) === JSON.stringify(b);
  const byId = (list: readonly T[]) => new Map(list.map((row) => [row.id, row] as const));
  const b = byId(base);
  const r = byId(remote);
  const out: T[] = [];
  const seen = new Set<string>();
  for (const row of local) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const theirs = r.get(row.id);
    const ours = b.get(row.id);
    if (theirs) out.push(!b.has(row.id) || !same(row, ours) ? row : theirs);
    else if (!b.has(row.id) || !same(row, ours) || keep(row.id)) out.push(row);
    // else the other tab removed a row this tab never changed → it stays removed
  }
  for (const row of remote) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const ours = b.get(row.id);
    // Gone locally: a delete unless the other tab edited it since.
    if (!b.has(row.id) || !same(row, ours)) out.push(row);
  }
  return out;
}

export function sanitizePersistedState(raw: unknown): PersistedState | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as PersistedState;
  if (parsed.version !== 1 || !Array.isArray(parsed.diary)) return null;
  return sanitize(parsed);
}

function sanitize(s: PersistedState): PersistedState {
  // Logged units (Dec 2026): every row carries the amount and unit it was logged in. Rows from before have only
  // grams and are migrated to `{ amount: grams, unit: "g" }`, which is what they always showed. Lossless.
  const diary = (Array.isArray(s.diary) ? s.diary : []).filter(
    (e) => e && typeof e.id === "string" && typeof e.date === "string" &&
      typeof e.foodId === "string" && Number.isFinite(e.grams) && e.grams > 0,
  ).map(migrateRowUnits);
  const customFoods = (Array.isArray(s.customFoods) ? s.customFoods : []).filter(
    (c) => c && typeof c.id === "string" && typeof c.name === "string" && Number.isFinite(c.servingGrams) && c.servingGrams > 0,
  ).map((food) => isAgentSnapshot(food.id) && !food.archived ? { ...food, archived: true } : food);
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
  ).map(migrateRowUnits);
  // M1 onboarding state degrades on its own: a broken part is dropped, a
  // wholly unusable value reads as "never started", and the diary — the
  // user's real data — is never put at risk by it.
  const firstMeal = sanitizeFirstMeal(s.firstMeal);
  const completedDays = readCompletedDays(s.completedDays, diary);
  const customRecipes = sanitizeCustomRecipes(s.customRecipes);
  const foodOrders = sanitizeFoodOrders(s.foodOrders);
  return {
    version: 1,
    diary,
    ...(foodOrders.length ? { foodOrders } : {}),
    customFoods,
    ...(customRecipes.length ? { customRecipes } : {}),
    preferences,
    demo: Boolean(s.demo),
    savedPortions,
    ...(completedDays.length ? { completedDays } : {}),
    ...(firstMeal ? { firstMeal } : {}),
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
    ).map(migrateRowUnits);
    if (ingredients.length === 0) continue;
    out.push({
      id: item.id,
      name: item.name.trim(),
      servings,
      ingredients,
      ...(typeof item.cookedGrams === "number" && Number.isFinite(item.cookedGrams) && item.cookedGrams > 0
        ? { cookedGrams: item.cookedGrams, cookedUnit: item.cookedUnit === "oz" ? ("oz" as const) : ("g" as const) }
        : {}),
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
  return commitState(state).error;
}

/** Writes the payload as ONE write, stamped with the next revision: one past
 *  the blob on disk and one past `state.rev` (the revision the writer worked
 *  from), so the number only ever moves forward. Returns the stamp the blob now
 *  has (`readStamp()` returns the same), or null when nothing was written. */
export function commitState(state: PersistedState): { error: string | null; stamp: string | null } {
  try {
    const { completedDays: candidates, rev: known, ...base } = state;
    const completedDays = readCompletedDays(candidates, state.diary);
    const onDisk = window.localStorage.getItem(STORAGE_KEY);
    const rev = Math.max(onDisk ? revOfRaw(onDisk) : 0, typeof known === "number" && Number.isSafeInteger(known) ? known : 0) + 1;
    const raw = JSON.stringify({ ...base, ...(completedDays.length ? { completedDays } : {}), rev });
    window.localStorage.setItem(STORAGE_KEY, raw);
    return { error: null, stamp: stampOf(raw) };
  } catch {
    return { error: t("Your entry couldn't be saved. Your draft is still here."), stamp: null };
  }
}
