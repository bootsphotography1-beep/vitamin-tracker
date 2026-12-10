/** The configurable Today (home) page (owner request 2026-12-08: "allow users
 *  to configure what's on their home page").
 *
 *  A layout is an order of section ids plus the ids the person has hidden.
 *  It lives in localStorage on this device. Unknown ids are dropped, sections
 *  added in a later build appear in their default place, and Meals can be
 *  moved but never hidden (it is where food is logged). */

import { useEffect, useState } from "react";

export type TodaySectionId = "week" | "score" | "body" | "calories" | "glucose" | "meals" | "summary";

export interface TodaySectionDef {
  readonly id: TodaySectionId;
  readonly label: string;
  readonly detail: string;
  /** Shown on a fresh install. */
  readonly defaultOn: boolean;
  /** Can be moved but not hidden. */
  readonly required?: boolean;
}

/** Default order, top to bottom. */
export const TODAY_SECTIONS: readonly TodaySectionDef[] = [
  { id: "week", label: "Week strip", detail: "The seven days to switch between", defaultOn: true },
  { id: "score", label: "Micronutrient score", detail: "Your vitamin, mineral and electrolyte gauge", defaultOn: true },
  { id: "calories", label: "Calories & macros", detail: "Calories left, protein, carbs and fat", defaultOn: true },
  // Food logging comes first (owner 2026-12-10): Meals sit right under the summary, then the rest.
  { id: "meals", label: "Meals", detail: "Breakfast, lunch, dinner and snacks", defaultOn: true, required: true },
  { id: "body", label: "Sleep & weight", detail: "Last night and your latest weigh-in", defaultOn: true },
  { id: "glucose", label: "Glucose", detail: "Today's readings from Apple Health", defaultOn: false },
  { id: "summary", label: "Day summary", detail: "How complete today's log is", defaultOn: true },
];

export const TODAY_SECTION_IDS: readonly TodaySectionId[] = TODAY_SECTIONS.map((s) => s.id);

export interface TodayLayout {
  readonly order: readonly TodaySectionId[];
  readonly hidden: readonly TodaySectionId[];
}

export const TODAY_LAYOUT_KEY = "mike:today-layout:v1";
export const TODAY_LAYOUT_EVENT = "mike:today-layout-changed";

export const DEFAULT_TODAY_LAYOUT: TodayLayout = {
  order: TODAY_SECTION_IDS,
  hidden: TODAY_SECTIONS.filter((s) => !s.defaultOn).map((s) => s.id),
};

function isSectionId(value: unknown): value is TodaySectionId {
  return typeof value === "string" && (TODAY_SECTION_IDS as readonly string[]).includes(value);
}

export function sectionDef(id: TodaySectionId): TodaySectionDef {
  return TODAY_SECTIONS.find((s) => s.id === id) as TodaySectionDef;
}

/** Any stored value → a complete, valid layout. */
export function normalizeTodayLayout(raw: unknown): TodayLayout {
  if (!raw || typeof raw !== "object") return DEFAULT_TODAY_LAYOUT;
  const r = raw as { order?: unknown; hidden?: unknown; known?: unknown };
  const order: TodaySectionId[] = [];
  for (const id of Array.isArray(r.order) ? r.order : []) {
    if (isSectionId(id) && !order.includes(id)) order.push(id);
  }
  // Sections this layout has never seen go back in after their default neighbour.
  const missing = TODAY_SECTION_IDS.filter((id) => !order.includes(id));
  for (const id of missing) {
    const at = TODAY_SECTION_IDS.indexOf(id);
    let insertAt = 0;
    for (let k = at - 1; k >= 0; k -= 1) {
      const prev = order.indexOf(TODAY_SECTION_IDS[k]);
      if (prev >= 0) {
        insertAt = prev + 1;
        break;
      }
    }
    order.splice(insertAt, 0, id);
  }
  const hidden = new Set<TodaySectionId>();
  for (const id of Array.isArray(r.hidden) ? r.hidden : []) {
    if (isSectionId(id) && !sectionDef(id).required) hidden.add(id);
  }
  // A section new to this layout starts in its default state.
  const known = new Set(Array.isArray(r.known) ? r.known.filter(isSectionId) : order.filter((id) => !missing.includes(id)));
  for (const id of missing) {
    if (!known.has(id) && !sectionDef(id).defaultOn) hidden.add(id);
  }
  return { order, hidden: order.filter((id) => hidden.has(id)) };
}

export function loadTodayLayout(): TodayLayout {
  try {
    const text = window.localStorage.getItem(TODAY_LAYOUT_KEY);
    return text ? normalizeTodayLayout(JSON.parse(text)) : DEFAULT_TODAY_LAYOUT;
  } catch {
    return DEFAULT_TODAY_LAYOUT;
  }
}

export function saveTodayLayout(layout: TodayLayout): TodayLayout {
  const clean = normalizeTodayLayout(layout);
  try {
    window.localStorage.setItem(TODAY_LAYOUT_KEY, JSON.stringify({ ...clean, known: clean.order }));
  } catch {
    /* storage unavailable: the layout lasts this session */
  }
  try {
    window.dispatchEvent(new CustomEvent(TODAY_LAYOUT_EVENT));
  } catch {
    /* no window */
  }
  return clean;
}

export function resetTodayLayout(): TodayLayout {
  try {
    window.localStorage.removeItem(TODAY_LAYOUT_KEY);
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new CustomEvent(TODAY_LAYOUT_EVENT));
  } catch {
    /* no window */
  }
  return DEFAULT_TODAY_LAYOUT;
}

export function isTodayLayoutDefault(layout: TodayLayout): boolean {
  const a = normalizeTodayLayout(layout);
  return a.order.join() === DEFAULT_TODAY_LAYOUT.order.join() && a.hidden.join() === DEFAULT_TODAY_LAYOUT.hidden.join();
}

/** Move a section one place up (-1) or down (+1). */
export function moveTodaySection(layout: TodayLayout, id: TodaySectionId, delta: -1 | 1): TodayLayout {
  const order = [...layout.order];
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return layout;
  order.splice(from, 1);
  order.splice(to, 0, id);
  return { order, hidden: layout.hidden };
}

export function setTodaySectionVisible(layout: TodayLayout, id: TodaySectionId, visible: boolean): TodayLayout {
  if (sectionDef(id).required) return layout;
  const hidden = layout.hidden.filter((h) => h !== id);
  if (!visible) hidden.push(id);
  return { order: layout.order, hidden: layout.order.filter((o) => hidden.includes(o)) };
}

/** Put the shown sections in a new order. Hidden sections keep their slots,
 *  so turning one back on later returns it near where it was. */
export function reorderVisibleTodaySections(layout: TodayLayout, nextVisible: readonly TodaySectionId[]): TodayLayout {
  const visible = visibleTodaySections(layout);
  if (nextVisible.length !== visible.length || !visible.every((id) => nextVisible.includes(id))) return layout;
  let k = 0;
  const order = layout.order.map((id) => (layout.hidden.includes(id) ? id : nextVisible[k++]));
  return { order, hidden: layout.hidden };
}

/* ---- Asking Today to open in edit mode (from Preferences) ---- */

export const TODAY_EDIT_REQUEST_EVENT = "mike:today-edit-request";
let editRequested = false;

/** Ask Today to open in edit mode, now or the next time it mounts. */
export function requestTodayEdit(): void {
  editRequested = true;
  try {
    window.dispatchEvent(new CustomEvent(TODAY_EDIT_REQUEST_EVENT));
  } catch {
    /* no window */
  }
}

/** True once per request: Today calls this when it mounts or hears the event. */
export function consumeTodayEditRequest(): boolean {
  const was = editRequested;
  editRequested = false;
  return was;
}

/** The sections to draw, top to bottom. */
export function visibleTodaySections(layout: TodayLayout): TodaySectionId[] {
  return layout.order.filter((id) => !layout.hidden.includes(id));
}

/** The current layout, kept in step with edits made anywhere in the app. */
export function useTodayLayout(): TodayLayout {
  const [layout, setLayout] = useState<TodayLayout>(() => loadTodayLayout());
  useEffect(() => {
    const onChange = () => setLayout(loadTodayLayout());
    window.addEventListener(TODAY_LAYOUT_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(TODAY_LAYOUT_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return layout;
}
