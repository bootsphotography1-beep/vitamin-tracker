import type { Food } from "../data/foodTypes";
import { isAgentSnapshot } from "./agentSource";
import { scaleFood } from "./nutrition";
import { getMealConfig, isMealId, mealName, type MealId } from "./diaryMeals";
import type { DiaryEntry, SavedPortion } from "./storage";
import { loggedAmountOf } from "./loggedAmount";
import { lowerInSentence, t } from "../i18n";
import { displayMealName } from "./mealDisplay";

/** Quick Log is a *view over real data*. Nothing here fabricates an example,
 *  a favourite or a history row: every shortcut is derived from an actual
 *  diary entry or from a portion the user explicitly pinned. */

export type QuickLogTab = "recent" | "saved" | "meals";

/** The meal's name as the person sees it (their own name for a renamed or added meal). Reads the meal config directly so this
 *  module stays free of a state import cycle. AppStateContext exports the same label. */
export function mealLabel(meal: MealId): string {
  return mealName(getMealConfig(), meal);
}

export interface RecentShortcut {
  /** food + grams is the dedupe key. */
  key: string;
  foodId: string;
  grams: number;
  /** The logged amount and unit of the source row (never converted). */
  amount?: number;
  unit?: string;
  name: string;
  qualifier?: string;
  /** The real diary entry this shortcut was derived from (newest match). */
  sourceEntryId: string;
  sourceDate: string;
  sourceMeal: MealId;
  addedAt: number;
  /** undefined means the food no longer resolves: unavailable, never invented. */
  food: Food | undefined;
}

export interface SavedShortcut {
  portion: SavedPortion;
  food: Food | undefined;
}

export interface MealShortcutItem {
  entryId: string;
  foodId: string;
  grams: number;
  /** The logged amount and unit of the source row (never converted). */
  amount?: number;
  unit?: string;
  name: string;
  qualifier?: string;
}

export interface MealShortcut {
  key: string;
  date: string;
  meal: MealId;
  items: MealShortcutItem[];
  /** False when any item's food no longer resolves: the batch must not be
   *  silently logged in part. */
  available: boolean;
  addedAt: number;
}

/** One thing the user added to the batch, stored by reference, not by
 *  snapshot, so a re-render or a reload can never resurrect a food that has
 *  since been removed. */
export type QuickLogPick =
  | { kind: "recent"; foodId: string; grams: number }
  | { kind: "saved"; savedId: string }
  | { kind: "meal"; date: string; meal: MealId };

/** The batch the footer counts and the commit logs. It is explicit: it starts
 *  empty and only grows when the user taps a row's + button, in any tab. */
export type QuickLogSelection = readonly QuickLogPick[];

export const NO_SELECTION: QuickLogSelection = Object.freeze([]) as QuickLogSelection;

/** A stable identity for a pick, so a second tap removes instead of doubling. */
export function pickKey(pick: QuickLogPick): string {
  if (pick.kind === "recent") return `recent|${pick.foodId}|${pick.grams}`;
  if (pick.kind === "saved") return `saved|${pick.savedId}`;
  return `meal|${pick.date}|${pick.meal}`;
}

/** The food + amount identity shared by Recent, Saved and Meal rows. */
export function portionKey(foodId: string, grams: number): string {
  return `${foodId}|${grams}`;
}

export function hasPick(selection: QuickLogSelection, pick: QuickLogPick): boolean {
  const key = pickKey(pick);
  return selection.some((existing) => pickKey(existing) === key);
}

/** Add the pick, or take it back out when it is already there. Never adds the
 *  same row twice. */
export function togglePick(selection: QuickLogSelection, pick: QuickLogPick): QuickLogSelection {
  const key = pickKey(pick);
  return selection.some((existing) => pickKey(existing) === key)
    ? selection.filter((existing) => pickKey(existing) !== key)
    : [...selection, pick];
}

/** A repeated meal never lands on the day and meal it came from. */
export function dropDestinationMealPicks(
  selection: QuickLogSelection,
  date: string,
  meal: MealId,
): QuickLogSelection {
  const next = selection.filter((pick) => !(pick.kind === "meal" && pick.date === date && pick.meal === meal));
  return next.length === selection.length ? selection : next;
}

/** Repeating a meal into a LATER day needs its destination confirmed. */
export function selectionNeedsDayReview(selection: QuickLogSelection, date: string): boolean {
  return selection.some((pick) => pick.kind === "meal" && date > pick.date);
}

/** Newest first, deduped by food+grams, always keeping a real source entry. */
export function recentShortcuts(
  diary: DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  limit = 12,
): RecentShortcut[] {
  const sorted = [...diary].sort((a, b) => b.addedAt - a.addedAt);
  const seen = new Set<string>();
  const out: RecentShortcut[] = [];
  for (const entry of sorted) {
    if (isAgentSnapshot(entry.foodId) || !Number.isFinite(entry.grams) || entry.grams <= 0) continue;
    const key = `${entry.foodId}|${entry.grams}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      foodId: entry.foodId,
      grams: entry.grams,
      ...loggedAmountOf(entry),
      name: entry.name,
      qualifier: entry.qualifier,
      sourceEntryId: entry.id,
      sourceDate: entry.date,
      sourceMeal: entry.meal,
      addedAt: entry.addedAt,
      food: getFood(entry.foodId),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Non-empty past meal groups, newest first. The destination group (the day
 *  and meal being logged to) is not offered as something to repeat. */
export function mealShortcuts(
  diary: DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  opts: { excludeDate?: string; excludeMeal?: MealId; limit?: number } = {},
): MealShortcut[] {
  const groups = new Map<string, MealShortcut>();
  for (const entry of diary) {
    if (isAgentSnapshot(entry.foodId) || !Number.isFinite(entry.grams) || entry.grams <= 0) continue;
    if (opts.excludeDate === entry.date && opts.excludeMeal === entry.meal) continue;
    const key = `${entry.date}|${entry.meal}`;
    const existing = groups.get(key);
    if (existing) {
      existing.items.push({
        entryId: entry.id,
        foodId: entry.foodId,
        grams: entry.grams,
        ...loggedAmountOf(entry),
        name: entry.name,
        qualifier: entry.qualifier,
      });
      existing.addedAt = Math.max(existing.addedAt, entry.addedAt);
      existing.available = existing.available && getFood(entry.foodId) != null;
      continue;
    }
    groups.set(key, {
      key,
      date: entry.date,
      meal: entry.meal,
      items: [
        {
          entryId: entry.id,
          foodId: entry.foodId,
          grams: entry.grams,
          ...loggedAmountOf(entry),
          name: entry.name,
          qualifier: entry.qualifier,
        },
      ],
      available: getFood(entry.foodId) != null,
      addedAt: entry.addedAt,
    });
  }
  return [...groups.values()]
    .sort((a, b) => (a.date === b.date ? b.addedAt - a.addedAt : a.date < b.date ? 1 : -1))
    .slice(0, opts.limit ?? 8);
}

export function savedShortcuts(
  savedPortions: SavedPortion[],
  getFood: (id: string) => Food | undefined,
): SavedShortcut[] {
  return savedPortions.filter((portion) => !isAgentSnapshot(portion.foodId))
    .sort((a, b) => b.savedAt - a.savedAt)
    .map((portion) => ({ portion, food: getFood(portion.foodId) }));
}

export interface ResolvedItem {
  foodId: string;
  grams: number;
  /** The logged amount and unit of the source row (never converted). */
  amount?: number;
  unit?: string;
  name: string;
  qualifier?: string;
  food: Food | undefined;
}

export interface ResolvedSelection {
  selection: QuickLogSelection;
  /** Rows that would be logged, resolved against the live catalogue. The same
   *  food + amount reached through two different picks appears once. */
  items: ResolvedItem[];
  /** Picks that no longer point at a real row (removed saved portion, a meal
   *  that left the diary). Any of these stops the whole batch. */
  unresolved: number;
  /** True when at least one row is selected and every row resolves. */
  available: boolean;
  /** The line directly above the main action: "2 selected". It counts the
   *  rows that will actually be logged. */
  summary: string | null;
}

interface ResolveContext {
  diary: DiaryEntry[];
  savedPortions: SavedPortion[];
  getFood: (id: string) => Food | undefined;
  meal: MealId;
}

/** The rows ONE pick stands for, or null when it points at nothing real. */
function resolvePick(pick: QuickLogPick, ctx: ResolveContext): ResolvedItem[] | null {
  const { diary, savedPortions, getFood } = ctx;

  if (pick.kind === "recent") {
    const entry = [...diary]
      .sort((a, b) => b.addedAt - a.addedAt)
      .find((e) => e.foodId === pick.foodId && e.grams === pick.grams);
    if (!entry || isAgentSnapshot(entry.foodId)) return null;
    return [
      { foodId: entry.foodId, grams: entry.grams, ...loggedAmountOf(entry), name: entry.name, qualifier: entry.qualifier, food: getFood(entry.foodId) },
    ];
  }

  if (pick.kind === "saved") {
    const portion = savedPortions.find((p) => p.id === pick.savedId);
    if (!portion || isAgentSnapshot(portion.foodId)) return null;
    return [
      { foodId: portion.foodId, grams: portion.grams, ...loggedAmountOf(portion), name: portion.name, qualifier: portion.qualifier, food: getFood(portion.foodId) },
    ];
  }

  const group = mealShortcuts(diary, getFood, { limit: Number.MAX_SAFE_INTEGER }).find(
    (g) => g.date === pick.date && g.meal === pick.meal,
  );
  if (!group) return null;
  return group.items.map((item) => ({
    foodId: item.foodId,
    grams: item.grams,
    amount: item.amount,
    unit: item.unit,
    name: item.name,
    qualifier: item.qualifier,
    food: getFood(item.foodId),
  }));
}

/** Resolve the whole batch. Picks are read in the order they were added, and a
 *  food + amount already supplied by an earlier pick is not logged a second
 *  time, so the count, the preview and the saved rows always agree. Two equal
 *  foods INSIDE one repeated meal are kept: that meal really had both. */
export function resolveSelection(selection: QuickLogSelection, ctx: ResolveContext): ResolvedSelection {
  const items: ResolvedItem[] = [];
  const claimed = new Set<string>();
  let unresolved = 0;

  for (const pick of selection) {
    const resolved = resolvePick(pick, ctx);
    if (!resolved) {
      unresolved += 1;
      continue;
    }
    const fresh = resolved.filter((item) => !claimed.has(portionKey(item.foodId, item.grams)));
    for (const item of resolved) claimed.add(portionKey(item.foodId, item.grams));
    items.push(...fresh);
  }

  const available =
    selection.length > 0 && unresolved === 0 && items.length > 0 && items.every((item) => item.food != null);
  return {
    selection,
    items,
    unresolved,
    available,
    summary: items.length > 0 && unresolved === 0 ? t("{count} selected", { count: items.length }) : null,
  };
}

/** The food + amount keys the current batch already covers, so another row for
 *  the same portion can show as included instead of adding a duplicate. */
export function coveredPortionKeys(resolved: ResolvedSelection): Set<string> {
  return new Set(resolved.items.map((item) => portionKey(item.foodId, item.grams)));
}

export interface BuildLogOptions {
  selection: QuickLogSelection;
  date: string;
  meal: MealId;
  /** Injected clock and id factory keep this pure and testable. */
  now: number;
  makeId: (index: number) => string;
  diary: DiaryEntry[];
  savedPortions: SavedPortion[];
  getFood: (id: string) => Food | undefined;
}

export type BuildLogResult =
  | { ok: true; entries: DiaryEntry[] }
  | { ok: false; error: string };

/** Turn a selection into fresh diary entries for the chosen date and meal.
 *  Never mutates the source: a repeated meal keeps its own entries and ids. */
export function buildLogEntries(opts: BuildLogOptions): BuildLogResult {
  const { selection, date, meal, now, makeId, getFood } = opts;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: t("Choose a day to log to.") };
  }
  // A default meal id or the uuid of a meal the person added (the Log sheet only offers visible meals).
  if (!isMealId(meal)) {
    return { ok: false, error: t("Choose a meal to log to.") };
  }
  if (selection.length === 0) {
    return { ok: false, error: t("Choose a food or a meal first.") };
  }

  const resolved = resolveSelection(selection, {
    diary: opts.diary,
    savedPortions: opts.savedPortions,
    getFood,
    meal,
  });

  if (resolved.unresolved > 0 || resolved.items.length === 0) {
    return { ok: false, error: t("That shortcut is no longer in your diary.") };
  }

  const missing = resolved.items.filter((item) => !item.food);
  if (missing.length > 0) {
    return {
      ok: false,
      error:
        missing.length === 1
          ? t("{name} is no longer available, so nothing was logged.", { name: missing[0].name })
          : t("Some foods in this meal are no longer available, so nothing was logged."),
    };
  }

  const entries: DiaryEntry[] = [];
  for (let i = 0; i < resolved.items.length; i++) {
    const item = resolved.items[i];
    if (!Number.isFinite(item.grams) || item.grams <= 0) {
      return { ok: false, error: t("Enter an amount greater than 0.") };
    }
    const food = item.food as Food;
    entries.push({
      id: makeId(i),
      date,
      foodId: food.id,
      grams: item.grams,
      // The unit the source row was logged in travels with it; grams stay the nutrition basis.
      ...loggedAmountOf({ grams: item.grams, amount: item.amount, unit: item.unit }),
      // A canonical snapshot from the resolved food, never a stale label.
      name: food.name,
      qualifier: food.qualifier,
      meal,
      addedAt: now + i,
    });
  }
  return { ok: true, entries };
}

/** A one-shot gate that blocks a second activation while a commit is in
 *  flight, so a rapid double tap cannot log the same food twice. */
export class CommitGate {
  private active = false;

  /** Returns true when this caller may proceed. */
  enter(): boolean {
    if (this.active) return false;
    this.active = true;
    return true;
  }

  release(): void {
    this.active = false;
  }

  get busy(): boolean {
    return this.active;
  }
}

/** "40 g", "39.5 g" — a portion label, never a fabricated serving name. */
export function formatGrams(grams: number): string {
  return String(Math.round(grams * 10) / 10);
}

/** "Rolled oats, dry · 40 g" — used in the meal preview and Saved rows. */
export function formatShortcutLine(name: string, grams: number): string {
  return `${name} · ${formatGrams(grams)} g`;
}

export function shortcutKcal(food: Food | undefined, grams: number): number | null {
  if (!food) return null;
  const scaled = scaleFood(food, grams);
  return scaled.energy;
}

/** True when the visible tab has nothing to offer, so the dominant action
 *  becomes the large "Search foods" route instead of a dead end. */
export function quickLogTabIsEmpty(ctx: {
  tab: QuickLogTab;
  diary: DiaryEntry[];
  savedPortions: SavedPortion[];
  getFood: (id: string) => Food | undefined;
  excludeDate: string;
  excludeMeal: MealId;
}): boolean {
  if (ctx.tab === "recent") return recentShortcuts(ctx.diary, ctx.getFood).length === 0;
  if (ctx.tab === "saved") return savedShortcuts(ctx.savedPortions, ctx.getFood).length === 0;
  return (
    mealShortcuts(ctx.diary, ctx.getFood, {
      excludeDate: ctx.excludeDate,
      excludeMeal: ctx.excludeMeal,
    }).length === 0
  );
}

/** Rank shortcuts so the ones that match the current meal come first.
 *
 *  Ranking never hides anything: every real row stays reachable, and the
 *  original recency order is preserved inside each group. Nothing is
 *  fabricated — a row only matches when its REAL source meal matches. */
export function rankByMeal<T>(
  items: T[],
  meal: MealId | null,
  match: (item: T) => MealId | null | undefined,
): T[] {
  if (!meal) return items;
  const rank = (item: T) => (match(item) === meal ? 0 : 1);
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
    .map((entry) => entry.item);
}

/** Recent shortcuts, ranked so the ones last logged in this meal lead. */
export function rankRecentByMeal(items: RecentShortcut[], meal: MealId | null): RecentShortcut[] {
  return rankByMeal(items, meal, (item) => item.sourceMeal);
}

/** Past meal groups, ranked so the ones of this meal lead. */
export function rankMealsByMeal(items: MealShortcut[], meal: MealId | null): MealShortcut[] {
  return rankByMeal(items, meal, (item) => item.meal);
}

export interface QuickLogActionLabel {
  label: string;
  /** The action opens search rather than committing a selection. */
  opensSearch: boolean;
  disabled: boolean;
  error: string | null;
}

export function quickLogActionLabel(
  selection: QuickLogSelection,
  resolved: ResolvedSelection,
  meal: MealId,
): QuickLogActionLabel {
  if (selection.length === 0) {
    return {
      label: t("Choose a food or meal"),
      opensSearch: false,
      disabled: true,
      error: null,
    };
  }
  const mealWord = lowerInSentence(displayMealName(mealLabel(meal)));
  const onlyMeals = selection.every((pick) => pick.kind === "meal");
  const label = onlyMeals ? t("Log meal to {meal}", { meal: mealWord }) : t("Log to {meal}", { meal: mealWord });
  if (!resolved.available) {
    return {
      label,
      opensSearch: false,
      disabled: true,
      error:
        resolved.items.length === 0 || resolved.unresolved > 0
          ? t("That shortcut is no longer in your diary.")
          : t("No longer available, so nothing can be logged."),
    };
  }
  return { label, opensSearch: false, disabled: false, error: null };
}

/** Saved-portion dedupe: the same food AND amount is one shortcut. */
export function findSavedPortion(
  savedPortions: SavedPortion[],
  foodId: string,
  grams: number,
): SavedPortion | undefined {
  return savedPortions.find((p) => p.foodId === foodId && p.grams === grams);
}
