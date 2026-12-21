/** The person's own meals ("Meals" in More): rename, reorder, add, hide or remove. Pure model + local store.
 *
 *  Rules (owner decisions, Dec 12 2026):
 *  - The four defaults keep their fixed ids forever (breakfast, lunch, dinner, snacks), even renamed or hidden. They can
 *    be renamed, reordered and hidden, never deleted. Extra meals get a lowercase uuid.
 *  - Hiding a default or removing an extra meal is an ARCHIVE (`archivedAt`): never a delete, never a reassignment of
 *    entries. Archived meals still show on Today on days that have entries in them, editable, but are not log targets.
 *  - At most 10 visible meals (archived ones do not count) and at least one stays visible.
 *  - Names are 1 to 24 characters after trimming, unique among VISIBLE meals, case-insensitive.
 *  - A new meal is called "Meal N": the lowest N from 5 up that no visible meal uses.
 *  - Restore puts a default back in its old spot and an extra meal at the end; blocked at 10 visible; an extra meal whose
 *    name now clashes is renamed to the next "Meal N".
 *  - Missing config = the four defaults (no local migration). An entry whose meal id this device does not know (it came
 *    from sync) is shown in an "Other meal" group at the end and is never hidden or dropped.
 *
 *  Config lives at `mike:diary-meals:v1` as { v: 1, meals: [{ id, name | null, order, archivedAt | null, updatedAt }] }
 *  and syncs as the account document `diary_meals` (merged per meal id: newer `updatedAt` wins, then order is normalised). */

import { mealMoment, mikeNow } from "./mikeMealMoment";
import { msg, t } from "../i18n";

export const DEFAULT_MEAL_IDS = ["breakfast", "lunch", "dinner", "snacks"] as const;
export type DefaultMealId = (typeof DEFAULT_MEAL_IDS)[number];
/** A default id or a lowercase uuid. Entries store this in `meal`. */
export type MealId = string;

export interface MealRecord {
  id: MealId;
  /** null = the default name for a default meal. Extra meals always have a name. */
  name: string | null;
  order: number;
  archivedAt: string | null;
  updatedAt: string;
}

export interface MealConfig {
  v: 1;
  meals: MealRecord[];
}

export const MEAL_CONFIG_KEY = "mike:diary-meals:v1";
export const MEAL_CONFIG_EVENT = "mike:diary-meals-changed";
export const MAX_VISIBLE_MEALS = 10;
export const MAX_MEAL_NAME_LENGTH = 24;
/** The "Other meal" group for entries whose meal id this device does not know. */
export const OTHER_MEAL_ID = "other";

export const DEFAULT_MEAL_NAMES: Readonly<Record<DefaultMealId, string>> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snacks: "Snacks",
};

/* Meal names (DEFAULT_MEAL_NAMES, mealName, nextMealName, mealTag, "Other meal") are STORED in
 * user data and COMPARED in logic, so they deliberately stay English here; screens translate the
 * default names at display. Only the helper/validation messages below are translated. */
export const MEAL_NAME_ERRORS = {
  get empty() { return t("Give this meal a name."); },
  get tooLong() { return t("Keep the name under 24 characters."); },
  get duplicate() { return t("You already have a meal with this name."); },
};
export type MealNameError = keyof typeof MEAL_NAME_ERRORS;

export const MEAL_LIMIT_HELPER = msg("You can have up to 10 meals.");
export const LAST_VISIBLE_HELPER = msg("At least one meal has to stay visible.");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EPOCH = "1970-01-01T00:00:00.000Z";

export function isDefaultMealId(id: string): id is DefaultMealId {
  return (DEFAULT_MEAL_IDS as readonly string[]).includes(id);
}

export function isMealId(id: unknown): id is MealId {
  return typeof id === "string" && (isDefaultMealId(id) || UUID_RE.test(id));
}

export function newMealId(): MealId {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID().toLowerCase();
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

export function defaultMealConfig(): MealConfig {
  return {
    v: 1,
    meals: DEFAULT_MEAL_IDS.map((id, order) => ({ id, name: null, order, archivedAt: null, updatedAt: EPOCH })),
  };
}

/* ------------------------------------------------------------------ normalise */

function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, MAX_MEAL_NAME_LENGTH);
  return trimmed === "" ? null : trimmed;
}

function cleanTime(value: unknown, fallback: string | null): string | null {
  if (typeof value !== "string") return fallback;
  return Number.isFinite(Date.parse(value)) ? value : fallback;
}

/** Any stored or synced value becomes a complete, valid config: all four defaults present, orders 0..n-1 without gaps
 *  or ties (sorted by order, then by position), names trimmed, unknown ids dropped. Never throws. */
export function normalizeMealConfig(raw: unknown): MealConfig {
  const input = raw && typeof raw === "object" ? (raw as { meals?: unknown }).meals : null;
  const byId = new Map<string, MealRecord>();
  if (Array.isArray(input)) {
    input.forEach((item, index) => {
      if (!item || typeof item !== "object") return;
      const r = item as Record<string, unknown>;
      if (!isMealId(r.id) || byId.has(r.id)) return;
      const isDefault = isDefaultMealId(r.id);
      const name = cleanName(r.name);
      byId.set(r.id, {
        id: r.id,
        // An extra meal with no usable name keeps a placeholder so it never renders blank.
        name: isDefault ? (name === DEFAULT_MEAL_NAMES[r.id as DefaultMealId] ? null : name) : name ?? "Meal",
        order: typeof r.order === "number" && Number.isFinite(r.order) ? r.order : 1000 + index,
        archivedAt: cleanTime(r.archivedAt, null),
        updatedAt: cleanTime(r.updatedAt, EPOCH) as string,
      });
    });
  }
  DEFAULT_MEAL_IDS.forEach((id, order) => {
    if (!byId.has(id)) byId.set(id, { id, name: null, order, archivedAt: null, updatedAt: EPOCH });
  });
  const sorted = [...byId.values()].sort((a, b) => a.order - b.order);
  // A config can never have every meal archived: the first default stays visible.
  if (sorted.every((meal) => meal.archivedAt != null)) {
    const first = sorted.find((meal) => isDefaultMealId(meal.id)) ?? sorted[0];
    first.archivedAt = null;
  }
  return { v: 1, meals: sorted.map((meal, order) => ({ ...meal, order })) };
}

/* ------------------------------------------------------------------ selectors */

export function allMeals(config: MealConfig): MealRecord[] {
  return [...config.meals].sort((a, b) => a.order - b.order);
}

export function visibleMeals(config: MealConfig): MealRecord[] {
  return allMeals(config).filter((meal) => meal.archivedAt == null);
}

export function archivedMeals(config: MealConfig): MealRecord[] {
  return allMeals(config).filter((meal) => meal.archivedAt != null);
}

export function findMeal(config: MealConfig, id: MealId): MealRecord | undefined {
  return config.meals.find((meal) => meal.id === id);
}

export function mealName(config: MealConfig, id: MealId): string {
  const meal = findMeal(config, id);
  if (meal?.name) return meal.name;
  if (isDefaultMealId(id)) return DEFAULT_MEAL_NAMES[id];
  return meal ? "Meal" : "Other meal";
}

export type MealStatus = "visible" | "hidden" | "removed" | "unknown";

export function mealStatus(config: MealConfig, id: MealId): MealStatus {
  const meal = findMeal(config, id);
  if (!meal) return "unknown";
  if (meal.archivedAt == null) return "visible";
  return isDefaultMealId(id) ? "hidden" : "removed";
}

/** The tag a hidden or removed meal carries where it still shows ("Hidden" for a default, "Removed" for an extra meal). */
export function mealTag(status: MealStatus): string | null {
  return status === "hidden" ? "Hidden" : status === "removed" ? "Removed" : null;
}

/** A visible meal is a log target; an archived or unknown one is not. */
export function isLogTarget(config: MealConfig, id: MealId): boolean {
  return mealStatus(config, id) === "visible";
}

export function firstVisibleMealId(config: MealConfig): MealId {
  return visibleMeals(config)[0]?.id ?? "breakfast";
}

/** The meal to log into: `id` when it is visible, else the first visible meal (voice and chat inference, the MCP log_meal
 *  tool, check-ins, the day-completion dinner and the rail add button all fall back this way when their target is hidden). */
export function resolveLogMeal(config: MealConfig, id: MealId | null | undefined): MealId {
  return id && isLogTarget(config, id) ? id : firstVisibleMealId(config);
}

export interface DayMealGroup {
  /** The meal id, or OTHER_MEAL_ID for the group of entries whose meal this device does not know. */
  id: MealId;
  name: string;
  status: MealStatus | "other";
  /** Tag for archived meals ("Hidden" / "Removed"); null otherwise. */
  tag: string | null;
  /** Only visible meals are log targets ("+"); an archived meal with entries is expandable but not addable. */
  isLogTarget: boolean;
  entryIds: string[];
}

/** The groups Today shows for a day: every visible meal in order (even when empty), then archived meals that have entries
 *  (in their order), then one "Other meal" group for entries with an unknown meal id. `entries` are the day's entries. */
export function mealGroupsForDay(config: MealConfig, entries: ReadonlyArray<{ id: string; meal: MealId }>): DayMealGroup[] {
  const known = new Set(config.meals.map((meal) => meal.id));
  const idsFor = (mealId: MealId) => entries.filter((entry) => entry.meal === mealId).map((entry) => entry.id);
  const groups: DayMealGroup[] = visibleMeals(config).map((meal) => ({
    id: meal.id,
    name: mealName(config, meal.id),
    status: "visible",
    tag: null,
    isLogTarget: true,
    entryIds: idsFor(meal.id),
  }));
  for (const meal of archivedMeals(config)) {
    const ids = idsFor(meal.id);
    if (ids.length === 0) continue;
    const status = mealStatus(config, meal.id);
    groups.push({ id: meal.id, name: mealName(config, meal.id), status, tag: mealTag(status), isLogTarget: false, entryIds: ids });
  }
  const orphans = entries.filter((entry) => !known.has(entry.meal)).map((entry) => entry.id);
  if (orphans.length > 0) {
    groups.push({ id: OTHER_MEAL_ID, name: "Other meal", status: "other", tag: null, isLogTarget: false, entryIds: orphans });
  }
  return groups;
}

/** What a meal's tile shows: a default meal keeps its own icon and colour; every added meal shares one generic plate icon.
 *  `slot` goes in `data-slot` on `.meal-icon`; `icon` is the Icon name. Analytics also reports `slot` ("extra" for added meals). */
export function mealIconSpec(id: MealId): { slot: DefaultMealId | "extra"; icon: DefaultMealId | "mealGeneric" } {
  return isDefaultMealId(id) ? { slot: id, icon: id } : { slot: "extra", icon: "mealGeneric" };
}

/* ------------------------------------------------------------------ edits */

export type EditResult<E extends string = string> = { ok: true; config: MealConfig; id?: MealId } | { ok: false; reason: E };

const norm = (name: string) => name.trim().toLowerCase();

function stamp(meal: MealRecord, patch: Partial<MealRecord>, now: string): MealRecord {
  return { ...meal, ...patch, updatedAt: now };
}

/** The default name of the next added meal: "Meal N", the lowest N from 5 up that no VISIBLE meal uses. */
export function nextMealName(config: MealConfig): string {
  const used = new Set(visibleMeals(config).map((meal) => norm(mealName(config, meal.id))));
  let n = 5;
  while (used.has(`meal ${n}`)) n += 1;
  return `Meal ${n}`;
}

/** Validates a typed name for `id` (or a new meal when `id` is null). Returns the clean name or the error. */
export function validateMealName(config: MealConfig, id: MealId | null, raw: string): { ok: true; name: string } | { ok: false; error: MealNameError } {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "empty" };
  if (name.length > MAX_MEAL_NAME_LENGTH) return { ok: false, error: "tooLong" };
  const clash = visibleMeals(config).some((meal) => meal.id !== id && norm(mealName(config, meal.id)) === norm(name));
  if (clash) return { ok: false, error: "duplicate" };
  return { ok: true, name };
}

export function addMeal(config: MealConfig, now: string, id: MealId = newMealId()): EditResult<"limit"> {
  if (visibleMeals(config).length >= MAX_VISIBLE_MEALS) return { ok: false, reason: "limit" };
  const order = Math.max(-1, ...config.meals.map((meal) => meal.order)) + 1;
  const meal: MealRecord = { id, name: nextMealName(config), order, archivedAt: null, updatedAt: now };
  return { ok: true, config: normalizeMealConfig({ v: 1, meals: [...config.meals, meal] }), id };
}

export function renameMeal(config: MealConfig, id: MealId, raw: string, now: string): EditResult<MealNameError | "missing" | "archived"> {
  const meal = findMeal(config, id);
  if (!meal) return { ok: false, reason: "missing" };
  if (meal.archivedAt != null) return { ok: false, reason: "archived" };
  const checked = validateMealName(config, id, raw);
  if (!checked.ok) return { ok: false, reason: checked.error };
  const name = isDefaultMealId(id) && checked.name === DEFAULT_MEAL_NAMES[id] ? null : checked.name;
  return { ok: true, config: { ...config, meals: config.meals.map((m) => (m.id === id ? stamp(m, { name }, now) : m)) }, id };
}

/** Moves a visible meal to `toIndex` among the visible meals. Archived meals keep their place relative to the others. */
export function moveMeal(config: MealConfig, id: MealId, toIndex: number, now: string): EditResult<"missing" | "archived" | "same"> {
  const meal = findMeal(config, id);
  if (!meal) return { ok: false, reason: "missing" };
  if (meal.archivedAt != null) return { ok: false, reason: "archived" };
  const sorted = allMeals(config);
  const visible = sorted.filter((m) => m.archivedAt == null);
  const from = visible.findIndex((m) => m.id === id);
  const to = Math.max(0, Math.min(visible.length - 1, toIndex));
  if (from === to) return { ok: false, reason: "same" };
  const reordered = [...visible];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);
  // Rebuild the full order: archived meals keep their slot among the others, visible ones take the new sequence.
  let v = 0;
  const merged = sorted.map((m) => (m.archivedAt == null ? reordered[v++] : m));
  // Only the meals whose position changed are stamped, so a concurrent edit to another meal on another device still wins.
  const meals = merged.map((m, order) => (sorted[order].id !== m.id ? { ...m, order, updatedAt: now } : { ...m, order }));
  return { ok: true, config: { v: 1, meals }, id };
}

export function moveMealBy(config: MealConfig, id: MealId, delta: -1 | 1, now: string): EditResult<"missing" | "archived" | "same"> {
  const visible = visibleMeals(config);
  const from = visible.findIndex((m) => m.id === id);
  if (from < 0) return moveMeal(config, id, 0, now);
  return moveMeal(config, id, from + delta, now);
}

/** Hide a default or remove an extra meal: an archive, never a delete. The last visible meal cannot go. */
export function archiveMeal(config: MealConfig, id: MealId, now: string): EditResult<"last-visible" | "missing" | "archived"> {
  const meal = findMeal(config, id);
  if (!meal) return { ok: false, reason: "missing" };
  if (meal.archivedAt != null) return { ok: false, reason: "archived" };
  if (visibleMeals(config).length <= 1) return { ok: false, reason: "last-visible" };
  return { ok: true, config: { ...config, meals: config.meals.map((m) => (m.id === id ? stamp(m, { archivedAt: now }, now) : m)) }, id };
}

/** Bring an archived meal back. A default returns to its old spot (its `order` was kept); an extra meal goes to the end,
 *  unless `inPlace` (an Undo right after removing it puts it back where it was). Blocked at 10 visible. An extra meal
 *  whose name now clashes with a visible one is renamed to the next "Meal N". */
export function restoreMeal(config: MealConfig, id: MealId, now: string, options: { inPlace?: boolean } = {}): EditResult<"limit" | "missing" | "visible"> {
  const meal = findMeal(config, id);
  if (!meal) return { ok: false, reason: "missing" };
  if (meal.archivedAt == null) return { ok: false, reason: "visible" };
  if (visibleMeals(config).length >= MAX_VISIBLE_MEALS) return { ok: false, reason: "limit" };
  const inPlace = isDefaultMealId(id) || options.inPlace === true;
  const clash = visibleMeals(config).some((m) => norm(mealName(config, m.id)) === norm(mealName(config, id)));
  const patch: Partial<MealRecord> = { archivedAt: null };
  if (!inPlace) patch.order = Math.max(...config.meals.map((m) => m.order)) + 1;
  if (clash) patch.name = nextMealName(config);
  const meals = config.meals.map((m) => (m.id === id ? stamp(m, patch, now) : m));
  return { ok: true, config: normalizeMealConfig({ v: 1, meals }), id };
}

/* ------------------------------------------------------------------ sync merge */

/** Merge two configs per meal id: the newer `updatedAt` wins the whole meal record (name, order, archived), ties keep the
 *  local one, a meal only one side knows is kept; then the orders are normalised. Never loses a meal. */
export function mergeMealConfigs(local: MealConfig, remote: MealConfig): MealConfig {
  const byId = new Map<string, MealRecord>(local.meals.map((m) => [m.id, m]));
  for (const theirs of remote.meals) {
    const mine = byId.get(theirs.id);
    if (!mine || Date.parse(theirs.updatedAt) > Date.parse(mine.updatedAt)) byId.set(theirs.id, theirs);
  }
  return normalizeMealConfig({ v: 1, meals: [...byId.values()] });
}

/** The meal a log goes into by the clock (the tab +, the Log sheet, quick log): mealMoment()'s slot, or the first visible
 *  meal when that default meal is hidden. */
export function defaultLogMeal(now: Date = mikeNow(), config: MealConfig = getMealConfig()): MealId {
  return resolveLogMeal(config, mealMoment(now).slot);
}

/* ------------------------------------------------------------------ local store */

type Listener = () => void;
const listeners = new Set<Listener>();
let cache: MealConfig | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadMealConfig(): MealConfig {
  const store = storage();
  if (!store) return cache ?? defaultMealConfig();
  try {
    const raw = store.getItem(MEAL_CONFIG_KEY);
    return raw ? normalizeMealConfig(JSON.parse(raw)) : defaultMealConfig();
  } catch {
    return defaultMealConfig();
  }
}

export function getMealConfig(): MealConfig {
  if (!cache) cache = loadMealConfig();
  return cache;
}

export function saveMealConfig(next: MealConfig): MealConfig {
  const clean = normalizeMealConfig(next);
  cache = clean;
  try {
    storage()?.setItem(MEAL_CONFIG_KEY, JSON.stringify(clean));
  } catch {
    /* Private mode or full storage: the change still holds for this session. */
  }
  listeners.forEach((listener) => listener());
  try {
    window.dispatchEvent(new Event(MEAL_CONFIG_EVENT));
  } catch {
    /* no window */
  }
  return clean;
}

export function subscribeMealConfig(listener: Listener): () => void {
  listeners.add(listener);
  const onStorage = (event: { key: string | null }) => {
    if (event.key === null || event.key === MEAL_CONFIG_KEY) {
      cache = null;
      listener();
    }
  };
  try {
    window.addEventListener("storage", onStorage);
  } catch {
    /* no window */
  }
  return () => {
    listeners.delete(listener);
    try {
      window.removeEventListener("storage", onStorage);
    } catch {
      /* no window */
    }
  };
}

/** Tests only: forget the cached config so the next read hits storage again. */
export function resetMealConfigForTests(): void {
  cache = null;
  listeners.clear();
}
