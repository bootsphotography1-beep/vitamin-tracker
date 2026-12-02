import type { Food } from "../data/foodTypes";
import { scaleFood, type MealSlot } from "./nutrition";
import type { DiaryEntry, SavedPortion } from "./storage";

/** Quick Log is a *view over real data*. Nothing here fabricates an example,
 *  a favourite or a history row: every shortcut is derived from an actual
 *  diary entry or from a portion the user explicitly pinned. */

export type QuickLogTab = "recent" | "saved" | "meals";

/** Local copy of the meal wording so this module stays free of a state
 *  import cycle. AppStateContext exports the same label. */
export function mealLabel(meal: MealSlot): string {
  return { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" }[meal];
}

export interface RecentShortcut {
  /** food + grams is the dedupe key. */
  key: string;
  foodId: string;
  grams: number;
  name: string;
  qualifier?: string;
  /** The real diary entry this shortcut was derived from (newest match). */
  sourceEntryId: string;
  sourceDate: string;
  sourceMeal: MealSlot;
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
  name: string;
  qualifier?: string;
}

export interface MealShortcut {
  key: string;
  date: string;
  meal: MealSlot;
  items: MealShortcutItem[];
  /** False when any item's food no longer resolves: the batch must not be
   *  silently logged in part. */
  available: boolean;
  addedAt: number;
}

/** A selection is stored by reference, not by snapshot, so a re-render or a
 *  reload can never resurrect a food that has since been removed. */
export type QuickLogSelection =
  | { kind: "none" }
  | { kind: "recent"; foodId: string; grams: number }
  | { kind: "saved"; savedId: string }
  | { kind: "meal"; date: string; meal: MealSlot };

export const NO_SELECTION: QuickLogSelection = { kind: "none" };

/** Same-day repeats stay visible and require a deliberate selection. */
export function quickLogPreselection(
  selection: QuickLogSelection,
  diary: DiaryEntry[],
  date: string,
): QuickLogSelection {
  if (selection.kind === "meal" && selection.date === date) return NO_SELECTION;
  if (selection.kind !== "recent") return selection;
  return diary.some((entry) =>
    entry.date === date && entry.foodId === selection.foodId,
  ) ? NO_SELECTION : selection;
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
    if (!Number.isFinite(entry.grams) || entry.grams <= 0) continue;
    const key = `${entry.foodId}|${entry.grams}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      foodId: entry.foodId,
      grams: entry.grams,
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
  opts: { excludeDate?: string; excludeMeal?: MealSlot; limit?: number } = {},
): MealShortcut[] {
  const groups = new Map<string, MealShortcut>();
  for (const entry of diary) {
    if (!Number.isFinite(entry.grams) || entry.grams <= 0) continue;
    if (opts.excludeDate === entry.date && opts.excludeMeal === entry.meal) continue;
    const key = `${entry.date}|${entry.meal}`;
    const existing = groups.get(key);
    if (existing) {
      existing.items.push({
        entryId: entry.id,
        foodId: entry.foodId,
        grams: entry.grams,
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
  return [...savedPortions]
    .sort((a, b) => b.savedAt - a.savedAt)
    .map((portion) => ({ portion, food: getFood(portion.foodId) }));
}

export interface ResolvedSelection {
  selection: QuickLogSelection;
  /** Rows that would be logged, resolved against the live catalogue. */
  items: { foodId: string; grams: number; name: string; qualifier?: string; food: Food | undefined }[];
  /** True when at least one row is selected and every row resolves. */
  available: boolean;
  /** Human summary for the line directly above the main action. */
  summary: string | null;
}

export function resolveSelection(
  selection: QuickLogSelection,
  ctx: {
    diary: DiaryEntry[];
    savedPortions: SavedPortion[];
    getFood: (id: string) => Food | undefined;
    meal: MealSlot;
  },
): ResolvedSelection {
  const { diary, savedPortions, getFood, meal } = ctx;

  if (selection.kind === "recent") {
    const entry = [...diary]
      .sort((a, b) => b.addedAt - a.addedAt)
      .find((e) => e.foodId === selection.foodId && e.grams === selection.grams);
    if (!entry) return { selection, items: [], available: false, summary: null };
    const food = getFood(entry.foodId);
    return {
      selection,
      items: [
        { foodId: entry.foodId, grams: entry.grams, name: entry.name, qualifier: entry.qualifier, food },
      ],
      available: food != null,
      summary: `${food?.name ?? entry.name} · ${formatGrams(entry.grams)} g · ${mealLabel(meal)}`,
    };
  }

  if (selection.kind === "saved") {
    const portion = savedPortions.find((p) => p.id === selection.savedId);
    if (!portion) return { selection, items: [], available: false, summary: null };
    const food = getFood(portion.foodId);
    return {
      selection,
      items: [
        { foodId: portion.foodId, grams: portion.grams, name: portion.name, qualifier: portion.qualifier, food },
      ],
      available: food != null,
      summary: `${food?.name ?? portion.name} · ${formatGrams(portion.grams)} g · ${mealLabel(meal)}`,
    };
  }

  if (selection.kind === "meal") {
    const group = mealShortcuts(diary, getFood, { limit: Number.MAX_SAFE_INTEGER }).find(
      (g) => g.date === selection.date && g.meal === selection.meal,
    );
    if (!group) return { selection, items: [], available: false, summary: null };
    return {
      selection,
      items: group.items.map((item) => ({
        foodId: item.foodId,
        grams: item.grams,
        name: item.name,
        qualifier: item.qualifier,
        food: getFood(item.foodId),
      })),
      available: group.available,
      summary: `${group.items.length} food${group.items.length === 1 ? "" : "s"} · ${mealLabel(meal)}`,
    };
  }

  return { selection: NO_SELECTION, items: [], available: false, summary: null };
}

/** The default selection: the first VISIBLE recent shortcut, used visibly but
 *  never recorded. It follows the same meal ranking the list uses, so the
 *  preselected row is always a row the user can see. An empty account selects
 *  nothing rather than inventing a row. */
export function defaultSelection(
  diary: DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  meal: MealSlot | null = null,
): QuickLogSelection {
  const [first] = rankRecentByMeal(recentShortcuts(diary, getFood), meal);
  if (first && first.food) return { kind: "recent", foodId: first.foodId, grams: first.grams };
  return NO_SELECTION;
}

export interface BuildLogOptions {
  selection: QuickLogSelection;
  date: string;
  meal: MealSlot;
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
    return { ok: false, error: "Choose a day to log to." };
  }
  if (!["breakfast", "lunch", "dinner", "snacks"].includes(meal)) {
    return { ok: false, error: "Choose a meal to log to." };
  }
  if (selection.kind === "none") {
    return { ok: false, error: "Choose a food or a meal first." };
  }

  const resolved = resolveSelection(selection, {
    diary: opts.diary,
    savedPortions: opts.savedPortions,
    getFood,
    meal,
  });

  if (resolved.items.length === 0) {
    return { ok: false, error: "That shortcut is no longer in your diary." };
  }

  const missing = resolved.items.filter((item) => !item.food);
  if (missing.length > 0) {
    return {
      ok: false,
      error:
        missing.length === 1
          ? `${missing[0].name} is no longer available, so nothing was logged.`
          : "Some foods in this meal are no longer available, so nothing was logged.",
    };
  }

  const entries: DiaryEntry[] = [];
  for (let i = 0; i < resolved.items.length; i++) {
    const item = resolved.items[i];
    if (!Number.isFinite(item.grams) || item.grams <= 0) {
      return { ok: false, error: "Enter an amount greater than 0." };
    }
    const food = item.food as Food;
    entries.push({
      id: makeId(i),
      date,
      foodId: food.id,
      grams: item.grams,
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
  excludeMeal: MealSlot;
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
  meal: MealSlot | null,
  match: (item: T) => MealSlot | null | undefined,
): T[] {
  if (!meal) return items;
  const rank = (item: T) => (match(item) === meal ? 0 : 1);
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
    .map((entry) => entry.item);
}

/** Recent shortcuts, ranked so the ones last logged in this meal lead. */
export function rankRecentByMeal(items: RecentShortcut[], meal: MealSlot | null): RecentShortcut[] {
  return rankByMeal(items, meal, (item) => item.sourceMeal);
}

/** Past meal groups, ranked so the ones of this meal lead. */
export function rankMealsByMeal(items: MealShortcut[], meal: MealSlot | null): MealShortcut[] {
  return rankByMeal(items, meal, (item) => item.meal);
}

/** The selection a tab switch lands on.
 *
 *  The visible list and the commit must always agree: a tab never keeps a
 *  selection that belongs to another tab. The first REAL, available shortcut
 *  on the new tab is selected; when the tab has no usable shortcut the
 *  selection is cleared, and the commit becomes an explicit "choose one"
 *  step instead of logging a row the user cannot see. */
export function selectionForTab(
  tab: QuickLogTab,
  ctx: {
    diary: DiaryEntry[];
    savedPortions: SavedPortion[];
    getFood: (id: string) => Food | undefined;
    excludeDate?: string;
    excludeMeal?: MealSlot;
  },
): QuickLogSelection {
  if (tab === "recent") {
    const first = recentShortcuts(ctx.diary, ctx.getFood, 1)[0];
    return first && first.food ? { kind: "recent", foodId: first.foodId, grams: first.grams } : NO_SELECTION;
  }
  if (tab === "saved") {
    const first = savedShortcuts(ctx.savedPortions, ctx.getFood)[0];
    return first && first.food ? { kind: "saved", savedId: first.portion.id } : NO_SELECTION;
  }
  const first = mealShortcuts(ctx.diary, ctx.getFood, {
    excludeDate: ctx.excludeDate,
    excludeMeal: ctx.excludeMeal,
  })[0];
  return first && first.available ? { kind: "meal", date: first.date, meal: first.meal } : NO_SELECTION;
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
  meal: MealSlot,
): QuickLogActionLabel {
  if (selection.kind === "none") {
    return {
      label: "Choose a food or meal",
      opensSearch: false,
      disabled: true,
      error: null,
    };
  }
  const mealWord = mealLabel(meal).toLowerCase();
  const label = selection.kind === "meal" ? `Log meal to ${mealWord}` : `Log to ${mealWord}`;
  if (!resolved.available) {
    return {
      label,
      opensSearch: false,
      disabled: true,
      error:
        resolved.items.length === 0
          ? "That shortcut is no longer in your diary."
          : "No longer available, so nothing can be logged.",
    };
  }
  return { label, opensSearch: false, disabled: false, error: null };
}

export * from "./mealContext";

/** Saved-portion dedupe: the same food AND amount is one shortcut. */
export function findSavedPortion(
  savedPortions: SavedPortion[],
  foodId: string,
  grams: number,
): SavedPortion | undefined {
  return savedPortions.find((p) => p.foodId === foodId && p.grams === grams);
}
