/** Today as a home of widgets the person chooses (Pass 2, 2026-12-16; replaces
 *  the section list in todayLayout.ts, owner 2026-12-08: "allow users to
 *  configure what's on their home page").
 *
 *  A layout is an order of widget ids, the ids the person has removed, and a
 *  size for the widgets that come in two sizes. It lives in localStorage, one
 *  layout per signed-in person (a guest's layout carries over the first time
 *  they sign in). Unknown ids are dropped, widgets added in a later build
 *  appear in their default place, and every widget — Meals included — can be
 *  removed and added back.
 *
 *  Removing a widget hides its module across the app (Fin, Pass 2: "Remove one
 *  and it's gone from the rest of the app"): `useAppModuleVisible` answers for
 *  Trends cards and the header streak. The Train tab stays whatever Today
 *  shows. Nothing the person logged is touched, so adding the widget back
 *  brings everything back.
 *
 *  Privacy: layout events name a widget and an action only, never a value. */

import { useEffect, useState } from "react";
import { t } from "../i18n";

export type WidgetId =
  | "week"
  | "summary"
  | "meals"
  | "hydration"
  | "calories"
  | "macros"
  | "micros"
  | "score"
  | "streak"
  | "workout"
  | "glucose"
  | "daySummary";

/** "small": a square, two to a row. "medium": the full width. */
export type WidgetSize = "small" | "medium";

export type WidgetCategory = "nutrition" | "training" | "progress" | "health";

/** Parts of the app a widget stands for. A module is shown anywhere in the app
 *  while at least one widget that carries it is on Today. */
export type AppModule = "micros" | "score" | "calories" | "glucose" | "streaks";

export interface WidgetDef {
  readonly id: WidgetId;
  readonly label: string;
  readonly detail: string;
  readonly category: WidgetCategory;
  /** The sizes it comes in, smallest first. */
  readonly sizes: readonly WidgetSize[];
  readonly defaultSize: WidgetSize;
  /** On Today on a fresh install. */
  readonly defaultOn: boolean;
  readonly modules: readonly AppModule[];
  /** Extra words the Add widget search matches. */
  readonly keywords: string;
}

export const WIDGET_CATEGORIES: readonly { id: WidgetCategory | "all"; label: string }[] = [
  { id: "all", get label() { return t("All"); } },
  { id: "nutrition", get label() { return t("Nutrition"); } },
  { id: "training", get label() { return t("Training"); } },
  { id: "progress", get label() { return t("Progress"); } },
  { id: "health", get label() { return t("Health"); } },
];

/** Default order, top to bottom. Food logging comes first (owner 2026-12-10):
 *  Meals sit right under the summary. */
export const TODAY_WIDGETS: readonly WidgetDef[] = [
  { id: "week", get label() { return t("Week"); }, get detail() { return t("The seven days to switch between"); }, category: "progress", sizes: ["medium"], defaultSize: "medium", defaultOn: true, modules: [], keywords: "days date calendar strip" },
  { id: "summary", get label() { return t("Today summary"); }, get detail() { return t("Calories, vitamins, minerals and electrolytes, and your score"); }, category: "nutrition", sizes: ["medium"], defaultSize: "medium", defaultOn: true, modules: ["calories", "micros", "score"], keywords: "kcal macros protein carbs fat score micronutrients" },
  { id: "meals", get label() { return t("Meals"); }, get detail() { return t("Your meals, in your order"); }, category: "nutrition", sizes: ["medium"], defaultSize: "medium", defaultOn: true, modules: [], keywords: "food log breakfast lunch dinner snacks diary" },
  { id: "hydration", get label() { return t("Water"); }, get detail() { return t("Log water and see today's goal"); }, category: "health", sizes: ["small", "medium"], defaultSize: "medium", defaultOn: true, modules: [], keywords: "hydration water drink oz ml fluid" },
  { id: "streak", get label() { return t("Streak"); }, get detail() { return t("Days and meals in a row"); }, category: "progress", sizes: ["small", "medium"], defaultSize: "small", defaultOn: true, modules: ["streaks"], keywords: "days in a row habit flame" },
  { id: "workout", get label() { return t("Workout"); }, get detail() { return t("This week's training at a glance"); }, category: "training", sizes: ["small", "medium"], defaultSize: "small", defaultOn: true, modules: [], keywords: "train lifting gym sessions volume" },
  { id: "daySummary", get label() { return t("Day summary"); }, get detail() { return t("How complete today's log is"); }, category: "progress", sizes: ["medium"], defaultSize: "medium", defaultOn: true, modules: [], keywords: "complete finish day" },
  { id: "calories", get label() { return t("Calories"); }, get detail() { return t("Calories left today"); }, category: "nutrition", sizes: ["small", "medium"], defaultSize: "small", defaultOn: false, modules: ["calories"], keywords: "kcal energy left eaten" },
  { id: "macros", get label() { return t("Macros"); }, get detail() { return t("Protein, carbs and fat"); }, category: "nutrition", sizes: ["small", "medium"], defaultSize: "small", defaultOn: false, modules: ["calories"], keywords: "protein carbs fat grams" },
  { id: "micros", get label() { return t("Micros"); }, get detail() { return t("Vitamins, minerals and electrolytes met"); }, category: "nutrition", sizes: ["small", "medium"], defaultSize: "small", defaultOn: false, modules: ["micros"], keywords: "vitamins minerals electrolytes micronutrients targets" },
  { id: "score", get label() { return t("Score"); }, get detail() { return t("Your micronutrient score"); }, category: "nutrition", sizes: ["small"], defaultSize: "small", defaultOn: false, modules: ["score"], keywords: "micronutrient ring 100" },
  { id: "glucose", get label() { return t("Glucose"); }, get detail() { return t("Apple Health readings, here and in Trends"); }, category: "health", sizes: ["medium"], defaultSize: "medium", defaultOn: false, modules: ["glucose"], keywords: "blood sugar cgm apple health" },
];

export const WIDGET_IDS: readonly WidgetId[] = TODAY_WIDGETS.map((w) => w.id);

export interface TodayWidgetLayout {
  readonly order: readonly WidgetId[];
  readonly hidden: readonly WidgetId[];
  /** Only widgets set away from their default size. */
  readonly sizes: Readonly<Partial<Record<WidgetId, WidgetSize>>>;
  /** Widgets the person took off Today themselves (a subset of `hidden`). Only
   *  these take their module out of the app: a widget that is off by default
   *  leaves Trends alone until it has been added and removed. */
  readonly removed?: readonly WidgetId[];
  /** Glucose is opt-in: it shows only once the person has added the widget
   *  themselves. Layouts saved by earlier builds lack this; see storedLayout. */
  readonly glucoseOptIn?: boolean;
}

const KEY_PREFIX = "mike:today-widgets:v2";
/** The section layout before widgets; read once to carry a person's choices over. */
export const LEGACY_TODAY_LAYOUT_KEY = "mike:today-layout:v1";
export const TODAY_WIDGETS_EVENT = "mike:today-widgets-changed";
const GUEST_SCOPE = "local";

export const DEFAULT_WIDGET_LAYOUT: TodayWidgetLayout = {
  order: WIDGET_IDS,
  hidden: TODAY_WIDGETS.filter((w) => !w.defaultOn).map((w) => w.id),
  sizes: {},
};

export function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === "string" && (WIDGET_IDS as readonly string[]).includes(value);
}

export function widgetDef(id: WidgetId): WidgetDef {
  return TODAY_WIDGETS.find((w) => w.id === id) as WidgetDef;
}

// ---------- whose layout ----------

let scope = GUEST_SCOPE;

/** The storage key for one person's layout ("local" before sign-in). */
export function todayWidgetsKey(owner: string | null | undefined = scope): string {
  return `${KEY_PREFIX}:${owner || GUEST_SCOPE}`;
}

/** Which person's layout Today reads and writes. Call with the signed-in user's
 *  id, or null when signed out. */
export function setTodayWidgetsOwner(owner: string | null | undefined): void {
  const next = owner || GUEST_SCOPE;
  if (next === scope) return;
  scope = next;
  // Someone who set Today up before signing in keeps that layout as their own,
  // so later guest edits on this phone never change their account's layout.
  if (next !== GUEST_SCOPE && !readJson(todayWidgetsKey(next))) {
    const guest = readJson(todayWidgetsKey(GUEST_SCOPE));
    if (guest) saveWidgetLayout(storedLayout(guest), next);
  }
  emit();
}

export function todayWidgetsOwner(): string {
  return scope;
}

// ---------- normalise ----------

/** The section ids of the layout before widgets, as widgets. */
const LEGACY_IDS: Record<string, WidgetId> = {
  week: "week",
  score: "summary",
  meals: "meals",
  glucose: "glucose",
  summary: "daySummary",
};

/** Any stored value -> a complete, valid layout. */
export function normalizeWidgetLayout(raw: unknown): TodayWidgetLayout {
  if (!raw || typeof raw !== "object") return DEFAULT_WIDGET_LAYOUT;
  const r = raw as { order?: unknown; hidden?: unknown; known?: unknown; sizes?: unknown; removed?: unknown; glucoseOptIn?: unknown };
  const order: WidgetId[] = [];
  for (const id of Array.isArray(r.order) ? r.order : []) {
    if (isWidgetId(id) && !order.includes(id)) order.push(id);
  }
  // Widgets this layout has never seen go back in after their default neighbour.
  const missing = WIDGET_IDS.filter((id) => !order.includes(id));
  for (const id of missing) {
    const at = WIDGET_IDS.indexOf(id);
    let insertAt = 0;
    for (let k = at - 1; k >= 0; k -= 1) {
      const prev = order.indexOf(WIDGET_IDS[k]);
      if (prev >= 0) {
        insertAt = prev + 1;
        break;
      }
    }
    order.splice(insertAt, 0, id);
  }
  const hidden = new Set<WidgetId>();
  for (const id of Array.isArray(r.hidden) ? r.hidden : []) {
    if (isWidgetId(id)) hidden.add(id);
  }
  // A widget new to this layout starts in its default state.
  const known = new Set(Array.isArray(r.known) ? r.known.filter(isWidgetId) : order.filter((id) => !missing.includes(id)));
  for (const id of missing) {
    if (!known.has(id) && !widgetDef(id).defaultOn) hidden.add(id);
  }
  const glucoseOptIn = r.glucoseOptIn === true;
  if (!glucoseOptIn) hidden.add("glucose");
  const sizes: Partial<Record<WidgetId, WidgetSize>> = {};
  if (r.sizes && typeof r.sizes === "object") {
    for (const [id, size] of Object.entries(r.sizes as Record<string, unknown>)) {
      if (!isWidgetId(id)) continue;
      const def = widgetDef(id);
      if ((size === "small" || size === "medium") && def.sizes.includes(size) && size !== def.defaultSize) sizes[id] = size;
    }
  }
  const removedIn = new Set(Array.isArray(r.removed) ? r.removed.filter(isWidgetId) : []);
  const removed = order.filter((id) => hidden.has(id) && removedIn.has(id));
  return { order, hidden: order.filter((id) => hidden.has(id)), sizes, removed, ...(glucoseOptIn ? { glucoseOptIn } : {}) };
}

/** The section layout before widgets -> the same choices as widgets. Widgets
 *  that did not exist then start in their default state. */
export function migrateLegacyLayout(raw: unknown): TodayWidgetLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { order?: unknown; hidden?: unknown };
  if (!Array.isArray(r.order)) return null;
  const order = r.order.map((id) => (typeof id === "string" ? LEGACY_IDS[id] : undefined)).filter(isWidgetId);
  const hidden = (Array.isArray(r.hidden) ? r.hidden : []).map((id) => (typeof id === "string" ? LEGACY_IDS[id] : undefined)).filter(isWidgetId);
  // `known` = what the old layout could show, so the new widgets get their defaults.
  // The old editor only hid sections on Today, never in Trends or the tab bar, so
  // nothing counts as removed: hiding across the app starts with the widget editor.
  return normalizeWidgetLayout({ order, hidden, known: order, removed: [] });
}

// ---------- storage ----------

function readJson(key: string): unknown {
  try {
    const text = window.localStorage.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** A layout read back from storage. Builds before `glucoseOptIn` existed already
 *  kept the Glucose widget off by default, so a saved layout that shows it means
 *  the person added it: that choice carries over. The one exception is a layout
 *  that grew out of the old section list, which showed glucose by default. */
function storedLayout(raw: unknown): TodayWidgetLayout {
  const r = raw as { order?: unknown; hidden?: unknown; known?: unknown; glucoseOptIn?: unknown };
  const showsGlucose = r.glucoseOptIn === undefined && Array.isArray(r.known)
    && Array.isArray(r.order) && r.order.includes("glucose")
    && !(Array.isArray(r.hidden) && r.hidden.includes("glucose"));
  return normalizeWidgetLayout(showsGlucose && !legacyShowedGlucose() ? { ...r, glucoseOptIn: true } : raw);
}

function legacyShowedGlucose(): boolean {
  const legacy = readJson(LEGACY_TODAY_LAYOUT_KEY) as { order?: unknown; hidden?: unknown } | null;
  return Array.isArray(legacy?.order) && legacy.order.includes("glucose")
    && !(Array.isArray(legacy.hidden) && legacy.hidden.includes("glucose"));
}

/** This person's layout: their own, else the guest layout from before they
 *  signed in, else the old section layout, else the default. */
export function loadWidgetLayout(owner: string = scope): TodayWidgetLayout {
  const own = readJson(todayWidgetsKey(owner));
  if (own) return storedLayout(own);
  // Storage blocked: the layout saved earlier this session.
  if (memory.has(owner)) return memory.get(owner)!;
  if (owner !== GUEST_SCOPE) {
    const guest = readJson(todayWidgetsKey(GUEST_SCOPE)) ?? memory.get(GUEST_SCOPE);
    if (guest) return storedLayout(guest);
  }
  return migrateLegacyLayout(readJson(LEGACY_TODAY_LAYOUT_KEY)) ?? DEFAULT_WIDGET_LAYOUT;
}

function emit(): void {
  try {
    window.dispatchEvent(new CustomEvent(TODAY_WIDGETS_EVENT));
  } catch {
    /* no window */
  }
}

export function saveWidgetLayout(layout: TodayWidgetLayout, owner: string = scope): TodayWidgetLayout {
  const clean = normalizeWidgetLayout(layout);
  try {
    window.localStorage.setItem(todayWidgetsKey(owner), JSON.stringify({ ...clean, known: clean.order }));
  } catch {
    /* storage unavailable: the layout lasts this session */
  }
  memory.set(owner, clean);
  emit();
  return clean;
}

export function resetWidgetLayout(owner: string = scope): TodayWidgetLayout {
  try {
    window.localStorage.removeItem(todayWidgetsKey(owner));
  } catch {
    /* ignore */
  }
  memory.set(owner, DEFAULT_WIDGET_LAYOUT);
  return saveWidgetLayout(DEFAULT_WIDGET_LAYOUT, owner);
}

/** Last saved layout per owner, for a session where storage is blocked. */
const memory = new Map<string, TodayWidgetLayout>();

function currentLayout(): TodayWidgetLayout {
  return loadWidgetLayout(scope);
}

// ---------- pure edits ----------

export function isWidgetLayoutDefault(layout: TodayWidgetLayout): boolean {
  const a = normalizeWidgetLayout(layout);
  const d = DEFAULT_WIDGET_LAYOUT;
  return a.order.join() === d.order.join() && a.hidden.join() === d.hidden.join() && Object.keys(a.sizes).length === 0 && (a.removed ?? []).length === 0;
}

export function widgetSize(layout: TodayWidgetLayout, id: WidgetId): WidgetSize {
  return layout.sizes[id] ?? widgetDef(id).defaultSize;
}

/** The widgets to draw, in order. */
export function visibleWidgets(layout: TodayWidgetLayout): WidgetId[] {
  return layout.order.filter((id) => !layout.hidden.includes(id));
}

/** Removed widgets, in the order the Add widget sheet lists them. */
export function hiddenWidgets(layout: TodayWidgetLayout): WidgetId[] {
  return WIDGET_IDS.filter((id) => layout.hidden.includes(id));
}

/** Take a widget off Today. */
export function removeWidget(layout: TodayWidgetLayout, id: WidgetId): TodayWidgetLayout {
  if (layout.hidden.includes(id)) return layout;
  const hidden = [...layout.hidden, id];
  const removed = [...(layout.removed ?? []), id];
  return { ...layout, hidden: layout.order.filter((o) => hidden.includes(o)), removed: layout.order.filter((o) => removed.includes(o)) };
}

/** Put a widget back on Today. By default it goes to the end; `at` places it
 *  at that position among the shown widgets (Undo puts it back where it was). */
export function addWidget(layout: TodayWidgetLayout, id: WidgetId, options: { size?: WidgetSize; at?: number } = {}): TodayWidgetLayout {
  const def = widgetDef(id);
  const shown = visibleWidgets(layout).filter((w) => w !== id);
  const at = options.at == null ? shown.length : Math.max(0, Math.min(shown.length, options.at));
  shown.splice(at, 0, id);
  const hidden = layout.hidden.filter((h) => h !== id);
  // Removed widgets keep their relative place among themselves, after the shown ones.
  const order = [...shown, ...layout.order.filter((o) => hidden.includes(o))];
  const sizes = { ...layout.sizes };
  if (options.size && def.sizes.includes(options.size)) {
    if (options.size === def.defaultSize) delete sizes[id];
    else sizes[id] = options.size;
  }
  const removed = (layout.removed ?? []).filter((r) => r !== id);
  return { ...layout, order, hidden: order.filter((o) => hidden.includes(o)), sizes, removed: order.filter((o) => removed.includes(o)), ...(id === "glucose" ? { glucoseOptIn: true } : {}) };
}

export function setWidgetSize(layout: TodayWidgetLayout, id: WidgetId, size: WidgetSize): TodayWidgetLayout {
  const def = widgetDef(id);
  if (!def.sizes.includes(size)) return layout;
  const sizes = { ...layout.sizes };
  if (size === def.defaultSize) delete sizes[id];
  else sizes[id] = size;
  return { ...layout, sizes };
}

/** Put the shown widgets in a new order. Removed widgets keep their slots. */
export function reorderWidgets(layout: TodayWidgetLayout, nextVisible: readonly WidgetId[]): TodayWidgetLayout {
  const visible = visibleWidgets(layout);
  if (nextVisible.length !== visible.length || !visible.every((id) => nextVisible.includes(id))) return layout;
  let k = 0;
  const order = layout.order.map((id) => (layout.hidden.includes(id) ? id : nextVisible[k++]));
  return { ...layout, order };
}

/** Move a shown widget one place earlier (-1) or later (+1). */
export function moveWidget(layout: TodayWidgetLayout, id: WidgetId, delta: -1 | 1): TodayWidgetLayout {
  const shown = visibleWidgets(layout);
  const from = shown.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= shown.length) return layout;
  shown.splice(from, 1);
  shown.splice(to, 0, id);
  return reorderWidgets(layout, shown);
}

/** A module leaves the app once every widget that carries it is off Today and
 *  the person removed at least one of them. A widget that was simply never
 *  added (off by default) does not hide anything, except glucose, which is
 *  opt-in everywhere. */
export function isModuleVisible(layout: TodayWidgetLayout, module: AppModule): boolean {
  const carriers = WIDGET_IDS.filter((id) => widgetDef(id).modules.includes(module));
  if (carriers.some((id) => !layout.hidden.includes(id))) return true;
  if (module === "glucose") return false;
  const removed = layout.removed ?? [];
  return !carriers.some((id) => removed.includes(id));
}

/** Modules that leave the app when this widget leaves Today (none when another
 *  shown widget still carries them). */
export function modulesLostWithout(layout: TodayWidgetLayout, id: WidgetId): AppModule[] {
  const after = removeWidget(layout, id);
  return widgetDef(id).modules.filter((m) => isModuleVisible(layout, m) && !isModuleVisible(after, m));
}

/** What else leaves with a module, for the remove toast ("Streak removed, streak pop-ups off too"). */
export const MODULE_EFFECT: Record<AppModule, string> = {
  get micros() { return t("hidden in Trends too"); },
  get score() { return t("hidden in Trends too"); },
  get calories() { return t("hidden in Trends too"); },
  get glucose() { return t("hidden in Trends too"); },
  get streaks() { return t("streak pop-ups off too"); },
};

/** The remove toast's message. */
export function removedMessage(layout: TodayWidgetLayout, id: WidgetId): string {
  const effects = [...new Set(modulesLostWithout(layout, id).map((m) => MODULE_EFFECT[m]))];
  const label = widgetDef(id).label;
  return effects.length > 0 ? t("{label} removed, {effects}", { label, effects: effects.join(", ") }) : t("{label} removed", { label });
}

/** Search and category filter for the Add widget sheet. */
export function matchWidget(def: WidgetDef, query: string, category: WidgetCategory | "all"): boolean {
  if (category !== "all" && def.category !== category) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = `${def.label} ${def.detail} ${def.keywords}`.toLowerCase();
  return q.split(/\s+/).every((word) => hay.includes(word));
}

// ---------- hooks ----------

/** The current layout, kept in step with edits made anywhere in the app. */
export function useTodayWidgetLayout(): TodayWidgetLayout {
  const [layout, setLayout] = useState<TodayWidgetLayout>(() => currentLayout());
  useEffect(() => {
    const onChange = () => setLayout(currentLayout());
    window.addEventListener(TODAY_WIDGETS_EVENT, onChange);
    window.addEventListener("storage", onChange);
    // A change between the first render and this effect.
    onChange();
    return () => {
      window.removeEventListener(TODAY_WIDGETS_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return layout;
}

/** Whether a module shows outside Today (Trends cards, the header streak). */
export function useAppModuleVisible(module: AppModule): boolean {
  return isModuleVisible(useTodayWidgetLayout(), module);
}

/** Keeps Today's layout on the signed-in person. */
export function useTodayWidgetsOwner(owner: string | null | undefined): void {
  useEffect(() => {
    setTodayWidgetsOwner(owner);
  }, [owner]);
}

/** Tests only. */
export function resetTodayWidgetsForTests(): void {
  scope = GUEST_SCOPE;
  memory.clear();
}
