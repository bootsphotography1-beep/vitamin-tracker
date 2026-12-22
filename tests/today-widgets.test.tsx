import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AppStateProvider } from "../src/state/AppStateContext";
import {
  addWidget,
  DEFAULT_WIDGET_LAYOUT,
  hiddenWidgets,
  isModuleVisible,
  isWidgetLayoutDefault,
  LEGACY_TODAY_LAYOUT_KEY,
  loadWidgetLayout,
  matchWidget,
  moveWidget,
  removedMessage,
  removeWidget,
  reorderWidgets,
  resetTodayWidgetsForTests,
  resetWidgetLayout,
  saveWidgetLayout,
  setTodayWidgetsOwner,
  setWidgetSize,
  TODAY_WIDGETS,
  todayWidgetsKey,
  visibleWidgets,
  widgetDef,
  widgetSize,
} from "../src/lib/todayWidgets";
import { resetDockVisibilityForTests } from "../src/lib/dockVisibility";
import { isTodayEditing, resetTodayEditingForTests, setTodayEditing } from "../src/lib/todayEditing";
import { readFileSync } from "node:fs";

/* Mike Pass 2: Today is a grid of widgets the person picks, orders and removes.
 * Removing a widget hides its module across the app without deleting data; adding it back restores it. */

beforeEach(() => {
  localStorage.clear();
  resetTodayWidgetsForTests();
});

afterEach(() => {
  localStorage.clear();
  resetTodayWidgetsForTests();
});

describe("widget layout persistence", () => {
  it("starts from the default: week, summary, meals, streak, workout, day summary shown; the rest in Add widget", () => {
    const layout = loadWidgetLayout();
    expect(visibleWidgets(layout)).toEqual(["week", "summary", "meals", "hydration", "streak", "workout", "daySummary"]);
    expect(hiddenWidgets(layout)).toEqual(["calories", "macros", "micros", "score", "glucose"]);
    expect(isWidgetLayoutDefault(layout)).toBe(true);
  });

  it("saves per person and reads back the same layout", () => {
    setTodayWidgetsOwner("user-a");
    const saved = saveWidgetLayout(addWidget(removeWidget(loadWidgetLayout(), "streak"), "macros", { size: "medium" }));
    expect(localStorage.getItem(todayWidgetsKey("user-a"))).not.toBeNull();
    const again = loadWidgetLayout("user-a");
    expect(again).toEqual(saved);
    expect(visibleWidgets(again)).not.toContain("streak");
    expect(visibleWidgets(again).at(-1)).toBe("macros");
    expect(widgetSize(again, "macros")).toBe("medium");

    // Another person on the same phone keeps their own layout.
    setTodayWidgetsOwner("user-b");
    saveWidgetLayout(removeWidget(loadWidgetLayout(), "workout"));
    expect(visibleWidgets(loadWidgetLayout("user-a"))).toContain("workout");
    expect(visibleWidgets(loadWidgetLayout("user-b"))).not.toContain("workout");
  });

  it("carries the layout someone made before signing in over to their account", () => {
    saveWidgetLayout(removeWidget(DEFAULT_WIDGET_LAYOUT, "daySummary"), "local");
    expect(visibleWidgets(loadWidgetLayout("new-user"))).not.toContain("daySummary");
  });

  it("signing in adopts the guest layout as the account's own, so later guest edits leave it alone", () => {
    saveWidgetLayout(removeWidget(DEFAULT_WIDGET_LAYOUT, "daySummary"), "local");
    setTodayWidgetsOwner("user-a");
    expect(localStorage.getItem(todayWidgetsKey("user-a"))).not.toBeNull();
    setTodayWidgetsOwner(null);
    saveWidgetLayout(removeWidget(DEFAULT_WIDGET_LAYOUT, "workout"));
    setTodayWidgetsOwner("user-a");
    const a = visibleWidgets(loadWidgetLayout());
    expect(a).not.toContain("daySummary");
    expect(a).toContain("workout");
  });

  it("keeps every edit for the session when storage is blocked", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      saveWidgetLayout(addWidget(loadWidgetLayout(), "macros"));
      saveWidgetLayout(removeWidget(loadWidgetLayout(), "streak"));
      const shown = visibleWidgets(loadWidgetLayout());
      expect(shown).toContain("macros");
      expect(shown).not.toContain("streak");
    } finally {
      setItem.mockRestore();
    }
  });

  it("migrates the section layout from before widgets, keeping the person's order and choices", () => {
    localStorage.setItem(LEGACY_TODAY_LAYOUT_KEY, JSON.stringify({ order: ["meals", "week", "score", "summary", "glucose"], hidden: ["summary"] }));
    const layout = loadWidgetLayout();
    const shown = visibleWidgets(layout);
    expect(shown.indexOf("meals")).toBeLessThan(shown.indexOf("week"));
    expect(shown.indexOf("week")).toBeLessThan(shown.indexOf("summary"));
    expect(shown).not.toContain("daySummary");
    // Glucose used to show by default; it now waits to be added.
    expect(shown).not.toContain("glucose");
    expect(isModuleVisible(layout, "glucose")).toBe(false);
    // The old editor only hid sections on Today, so nothing outside Today goes.
    expect(layout.removed).toEqual([]);
  });

  it("keeps Glucose for someone who added the widget before opt-in was recorded", () => {
    const key = todayWidgetsKey("local");
    const stored = { order: DEFAULT_WIDGET_LAYOUT.order, hidden: ["calories", "macros", "micros", "score"], sizes: {}, removed: [], known: DEFAULT_WIDGET_LAYOUT.order };
    localStorage.setItem(key, JSON.stringify(stored));
    expect(visibleWidgets(loadWidgetLayout())).toContain("glucose");
    expect(isModuleVisible(loadWidgetLayout(), "glucose")).toBe(true);
    // The next save records the choice, and removing it still sticks.
    saveWidgetLayout(loadWidgetLayout());
    expect(JSON.parse(localStorage.getItem(key)!).glucoseOptIn).toBe(true);
    saveWidgetLayout(removeWidget(loadWidgetLayout(), "glucose"));
    expect(visibleWidgets(loadWidgetLayout())).not.toContain("glucose");

    // Off stays off, and glucose that only came from the old default is not a choice.
    localStorage.setItem(key, JSON.stringify({ ...stored, hidden: [...stored.hidden, "glucose"] }));
    expect(visibleWidgets(loadWidgetLayout())).not.toContain("glucose");
    localStorage.setItem(key, JSON.stringify(stored));
    localStorage.setItem(LEGACY_TODAY_LAYOUT_KEY, JSON.stringify({ order: ["week", "glucose"], hidden: [] }));
    expect(visibleWidgets(loadWidgetLayout())).not.toContain("glucose");
  });

  it("hiding the score section in the old editor keeps Trends' macros and micros", () => {
    localStorage.setItem(LEGACY_TODAY_LAYOUT_KEY, JSON.stringify({ order: ["week", "score", "meals", "summary"], hidden: ["score"] }));
    const layout = loadWidgetLayout();
    expect(visibleWidgets(layout)).not.toContain("summary");
    expect(isModuleVisible(layout, "calories")).toBe(true);
    expect(isModuleVisible(layout, "micros")).toBe(true);
    expect(isModuleVisible(layout, "score")).toBe(true);
  });

  it("ignores junk in storage and keeps a saved layout with Meals absent", () => {
    localStorage.setItem(todayWidgetsKey("local"), JSON.stringify({ order: ["nope", 4, "meals"], hidden: ["meals", "body"], sizes: { score: "medium", macros: "giant" } }));
    const layout = loadWidgetLayout();
    expect(visibleWidgets(layout)).not.toContain("meals");
    expect(layout.hidden).toContain("meals");
    expect(layout.order).toHaveLength(TODAY_WIDGETS.length);
    expect(layout.sizes).toEqual({});
    // A layout saved while Meals was removed (order without it, marked removed) loads back the same way.
    const raw = { order: TODAY_WIDGETS.map((w) => w.id).filter((id) => id !== "meals"), hidden: ["meals"], removed: ["meals"], sizes: {} };
    localStorage.setItem(todayWidgetsKey("local"), JSON.stringify(raw));
    const absent = loadWidgetLayout();
    expect(visibleWidgets(absent)).not.toContain("meals");
    expect(hiddenWidgets(absent)).toContain("meals");
    expect(absent.removed).toEqual(["meals"]);
    localStorage.setItem(todayWidgetsKey("local"), "{not json");
    expect(isWidgetLayoutDefault(loadWidgetLayout())).toBe(true);
  });

  it("migrates the section layout with Meals hidden on Today", () => {
    localStorage.setItem(LEGACY_TODAY_LAYOUT_KEY, JSON.stringify({ order: ["week", "score", "summary", "meals"], hidden: ["meals"] }));
    const layout = loadWidgetLayout();
    expect(visibleWidgets(layout)).not.toContain("meals");
    expect(hiddenWidgets(layout)).toContain("meals");
    // The old editor only hid Meals on Today, so it is not counted as removed across the app.
    expect(layout.removed).toEqual([]);
  });

  it("Reset Today to default clears the person's choices", () => {
    saveWidgetLayout(removeWidget(DEFAULT_WIDGET_LAYOUT, "streak"));
    expect(isWidgetLayoutDefault(resetWidgetLayout())).toBe(true);
    expect(isWidgetLayoutDefault(loadWidgetLayout())).toBe(true);
  });
});

describe("remove, hide across the app, add back", () => {
  it("removing Workout takes no module with it, and adding it back restores it", () => {
    const removed = removeWidget(DEFAULT_WIDGET_LAYOUT, "workout");
    expect(widgetDef("workout").modules).toEqual([]);
    expect(hiddenWidgets(removed)).toContain("workout");
    expect(removedMessage(DEFAULT_WIDGET_LAYOUT, "workout")).toBe("Workout removed");
    const back = addWidget(removed, "workout", { at: visibleWidgets(DEFAULT_WIDGET_LAYOUT).indexOf("workout") });
    expect(visibleWidgets(back)).toEqual(visibleWidgets(DEFAULT_WIDGET_LAYOUT));
    expect(back.removed).toEqual([]);
  });

  it("removing Streak turns streak pop-ups off", () => {
    const removed = removeWidget(DEFAULT_WIDGET_LAYOUT, "streak");
    expect(isModuleVisible(removed, "streaks")).toBe(false);
    expect(removedMessage(DEFAULT_WIDGET_LAYOUT, "streak")).toMatch(/streak pop-ups off too$/);
  });

  it("a module stays while another shown widget still carries it", () => {
    const withMicros = addWidget(DEFAULT_WIDGET_LAYOUT, "micros");
    const noSummary = removeWidget(withMicros, "summary");
    expect(isModuleVisible(noSummary, "micros")).toBe(true);
    expect(removedMessage(withMicros, "summary")).not.toMatch(/micros/i);
    const neither = removeWidget(noSummary, "micros");
    expect(isModuleVisible(neither, "micros")).toBe(false);
  });

  it("glucose is opt-in on Today and in Trends", () => {
    expect(DEFAULT_WIDGET_LAYOUT.hidden).toContain("glucose");
    expect(isModuleVisible(DEFAULT_WIDGET_LAYOUT, "glucose")).toBe(false);
    const added = saveWidgetLayout(addWidget(DEFAULT_WIDGET_LAYOUT, "glucose"));
    expect(visibleWidgets(loadWidgetLayout())).toContain("glucose");
    expect(isModuleVisible(added, "glucose")).toBe(true);
    const removedAfterAdding = removeWidget(addWidget(DEFAULT_WIDGET_LAYOUT, "glucose"), "glucose");
    expect(isModuleVisible(removedAfterAdding, "glucose")).toBe(false);
  });

  it("Meals can be removed and added back like any other widget", () => {
    expect("required" in widgetDef("meals")).toBe(false);
    const removed = removeWidget(DEFAULT_WIDGET_LAYOUT, "meals");
    expect(visibleWidgets(removed)).not.toContain("meals");
    expect(hiddenWidgets(removed)).toContain("meals");
    expect(removed.removed).toEqual(["meals"]);
    expect(removedMessage(DEFAULT_WIDGET_LAYOUT, "meals")).toBe("Meals removed");
    const back = addWidget(removed, "meals", { at: visibleWidgets(DEFAULT_WIDGET_LAYOUT).indexOf("meals") });
    expect(visibleWidgets(back)).toEqual(visibleWidgets(DEFAULT_WIDGET_LAYOUT));
    expect(back.hidden).toEqual(DEFAULT_WIDGET_LAYOUT.hidden);
    expect(back.removed).toEqual([]);
  });

  it("Undo puts a widget back at the same place and size", () => {
    const start = setWidgetSize(DEFAULT_WIDGET_LAYOUT, "streak", "medium");
    const index = visibleWidgets(start).indexOf("streak");
    const back = addWidget(removeWidget(start, "streak"), "streak", { size: widgetSize(start, "streak"), at: index });
    expect(visibleWidgets(back)).toEqual(visibleWidgets(start));
    expect(widgetSize(back, "streak")).toBe("medium");
  });

  it("the remove toast and stored layout carry ids only, never nutrition values", () => {
    const stored = saveWidgetLayout(removeWidget(DEFAULT_WIDGET_LAYOUT, "workout"));
    expect(Object.keys(stored).sort()).toEqual(["hidden", "order", "removed", "sizes"]);
    expect(JSON.stringify(stored)).not.toMatch(/\d/);
  });
});

describe("reorder", () => {
  it("puts shown widgets in the new order and keeps removed widgets in their slots", () => {
    const layout = removeWidget(DEFAULT_WIDGET_LAYOUT, "streak");
    const shown = visibleWidgets(layout);
    const next = [...shown].reverse();
    const moved = reorderWidgets(layout, next);
    expect(visibleWidgets(moved)).toEqual(next);
    expect(moved.order.indexOf("streak")).toBe(layout.order.indexOf("streak"));
  });

  it("refuses an order that drops or invents widgets", () => {
    expect(reorderWidgets(DEFAULT_WIDGET_LAYOUT, ["meals"])).toBe(DEFAULT_WIDGET_LAYOUT);
  });

  it("moves one place earlier or later from the keyboard, and stops at the ends", () => {
    const later = moveWidget(DEFAULT_WIDGET_LAYOUT, "week", 1);
    expect(visibleWidgets(later).slice(0, 2)).toEqual(["summary", "week"]);
    expect(moveWidget(DEFAULT_WIDGET_LAYOUT, "week", -1)).toBe(DEFAULT_WIDGET_LAYOUT);
  });
});

describe("add widget", () => {
  it("adds at the end with the chosen size, only sizes the widget offers", () => {
    const added = addWidget(DEFAULT_WIDGET_LAYOUT, "calories", { size: "medium" });
    expect(visibleWidgets(added).at(-1)).toBe("calories");
    expect(widgetSize(added, "calories")).toBe("medium");
    const score = addWidget(DEFAULT_WIDGET_LAYOUT, "score", { size: "medium" });
    expect(widgetSize(score, "score")).toBe("small");
  });

  it("search and category filter the sheet", () => {
    const names = (q: string, c: Parameters<typeof matchWidget>[2]) => TODAY_WIDGETS.filter((d) => matchWidget(d, q, c)).map((d) => d.id);
    expect(names("", "training")).toEqual(["workout"]);
    expect(names("calor", "all")).toContain("calories");
    expect(names("zzzz", "all")).toEqual([]);
  });
});

// ---------- Today edit mode, mounted ----------

let host: HTMLDivElement;
let root: Root;

async function mountToday() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <AppStateProvider>
        <UndoToastProvider>
          <DiaryScreen />
        </UndoToastProvider>
      </AppStateProvider>,
    ),
  );
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("Today edit mode", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    resetDockVisibilityForTests();
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    host?.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetDockVisibilityForTests();
  });

  it("Edit shows a minus badge on every widget including Meals, and the Add widget / Done bar", async () => {
    await mountToday();
    expect(byTestId("widget-remove-streak")).toBeNull();
    await act(async () => byTestId("today-edit-toggle")!.click());
    expect(byTestId("widget-remove-streak")).not.toBeNull();
    expect(byTestId("widget-remove-workout")).not.toBeNull();
    expect(byTestId("widget-remove-meals")).not.toBeNull();
    expect(byTestId("today-edit-add")?.textContent).toMatch(/Add widget/);
    expect(byTestId("today-edit-done")?.textContent).toMatch(/Done/);
    // One Done only: the top-right Edit button steps aside while editing.
    const doneButtons = Array.from(document.querySelectorAll("button")).filter((b) => b.textContent?.trim() === "Done");
    expect(doneButtons).toHaveLength(1);
    expect(byTestId("today-edit-toggle")?.textContent).toBe("Edit");
    expect(byTestId("today-edit-toggle")?.hasAttribute("inert")).toBe(true);
    await act(async () => byTestId("today-edit-done")!.click());
    expect(byTestId("widget-remove-streak")).toBeNull();
    expect(byTestId("today-edit-toggle")?.hasAttribute("inert")).toBe(false);
  });

  it("Meals removes with the shrink/fade and Undo puts it back in place", async () => {
    await mountToday();
    await act(async () => byTestId("today-edit-toggle")!.click());
    await act(async () => byTestId("widget-remove-meals")!.click());
    // Shrinking and fading before the layout changes.
    expect(byTestId("widget-meals")?.closest(".tw-cell")?.className).toMatch(/is-removing/);
    expect(loadWidgetLayout().hidden).not.toContain("meals");
    await act(async () => {
      vi.advanceTimersByTime(260);
    });
    expect(byTestId("widget-meals")).toBeNull();
    expect(loadWidgetLayout().hidden).toContain("meals");
    expect(loadWidgetLayout().removed).toEqual(["meals"]);
    expect(byTestId("undo-toast")?.textContent).toMatch(/Meals removed/);

    await act(async () => byTestId("undo-toast-action")!.click());
    expect(byTestId("widget-meals")).not.toBeNull();
    expect(visibleWidgets(loadWidgetLayout())).toEqual(visibleWidgets(DEFAULT_WIDGET_LAYOUT));
    expect(loadWidgetLayout().removed).toEqual([]);
  });

  it("Meals can be re-added from the Add widget sheet", async () => {
    await mountToday();
    await act(async () => byTestId("today-edit-toggle")!.click());
    await act(async () => byTestId("widget-remove-meals")!.click());
    await act(async () => {
      vi.advanceTimersByTime(260);
    });
    expect(byTestId("widget-meals")).toBeNull();

    await act(async () => byTestId("today-edit-add")!.click());
    expect(byTestId("add-widget-item-meals")).not.toBeNull();
    await act(async () => byTestId("add-widget-cat-nutrition")!.click());
    expect(byTestId("add-widget-item-meals")).not.toBeNull();
    await act(async () => byTestId("add-widget-add-meals")!.click());
    expect(byTestId("add-widget-confirm")?.textContent).toMatch(/Meals added to Today/);
    expect(loadWidgetLayout().hidden).not.toContain("meals");
    expect(loadWidgetLayout().removed).toEqual([]);
    expect(byTestId("widget-meals")).not.toBeNull();
  });

  it("minus removes a widget with an Undo toast; Undo brings it back in place", async () => {
    await mountToday();
    await act(async () => byTestId("today-edit-toggle")!.click());
    await act(async () => byTestId("widget-remove-streak")!.click());
    await act(async () => {
      vi.advanceTimersByTime(260);
    });
    expect(byTestId("widget-streak")).toBeNull();
    expect(loadWidgetLayout().removed).toEqual(["streak"]);
    expect(byTestId("undo-toast")?.textContent).toMatch(/Streak removed, streak pop-ups off too/);

    await act(async () => byTestId("undo-toast-action")!.click());
    expect(byTestId("widget-streak")).not.toBeNull();
    expect(visibleWidgets(loadWidgetLayout())).toEqual(visibleWidgets(DEFAULT_WIDGET_LAYOUT));
  });

  it("keyboard: removing hands focus to the next minus, and Done returns it to Edit", async () => {
    await mountToday();
    await act(async () => byTestId("today-edit-toggle")!.click());
    byTestId("widget-remove-streak")!.focus();
    await act(async () => byTestId("widget-remove-streak")!.click());
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    expect(byTestId("widget-streak")).toBeNull();
    expect(document.activeElement).toBe(byTestId("widget-remove-workout"));

    byTestId("today-edit-done")!.focus();
    await act(async () => byTestId("today-edit-done")!.click());
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    expect(document.activeElement).toBe(byTestId("today-edit-toggle"));
  });

  it("Add widget sheet lists removed widgets and adds one with the chosen size", async () => {
    await mountToday();
    await act(async () => byTestId("today-edit-toggle")!.click());
    await act(async () => byTestId("today-edit-add")!.click());
    expect(byTestId("add-widget-item-macros")).not.toBeNull();
    expect(byTestId("add-widget-item-streak")).toBeNull();

    await act(async () => byTestId("add-widget-cat-training")!.click());
    expect(byTestId("add-widget-item-macros")).toBeNull();
    await act(async () => byTestId("add-widget-cat-all")!.click());

    await act(async () => byTestId("add-widget-size-macros-medium")!.click());
    await act(async () => byTestId("add-widget-add-macros")!.click());
    const layout = loadWidgetLayout();
    expect(visibleWidgets(layout).at(-1)).toBe("macros");
    expect(widgetSize(layout, "macros")).toBe("medium");
    expect(byTestId("add-widget-confirm")?.textContent).toMatch(/Macros added to Today/);
    expect(byTestId("widget-macros")).not.toBeNull();
  });
});

describe("Today edit mode and tab swipes", () => {
  it("turns tab swipes off while the dock is swapped for Add widget / Done, so a sideways widget drag never changes tabs", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toMatch(/const swipeEnabled = !suspended && !dockSwapped &&/);
  });
});


describe("Train tab stays visible", () => {
  it("keeps the Train tab in the dock after the Workout widget is removed from Today", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { BottomNav } = await import("../src/components/AppShell");
    saveWidgetLayout(removeWidget(DEFAULT_WIDGET_LAYOUT, "workout"));
    expect(visibleWidgets(loadWidgetLayout())).not.toContain("workout");
    const box = document.createElement("div");
    document.body.appendChild(box);
    const navRoot = createRoot(box);
    await act(async () => {
      navRoot.render(
        <AppStateProvider>
          <BottomNav />
        </AppStateProvider>,
      );
    });
    const train = box.querySelector<HTMLButtonElement>('[data-testid="nav-tab-recommendations"]');
    expect(train).not.toBeNull();
    expect(train?.hidden).toBe(false);
    expect(Array.from(box.querySelectorAll(".ms-dock .nav-label")).map((el) => el.textContent)).toEqual(["Today", "Trends", "Train"]);
    await act(async () => navRoot.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });
});

describe("Today edit mode polish (PM-32)", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    resetDockVisibilityForTests();
    resetTodayEditingForTests();
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    host?.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetDockVisibilityForTests();
    resetTodayEditingForTests();
  });

  it("toggles todayEditing signal with Edit / Done and clears it on unmount, and renders the unified week thumb", async () => {
    await mountToday();
    expect(isTodayEditing()).toBe(false);
    const strip = document.querySelector<HTMLElement>(".mike-week-strip");
    expect(strip?.querySelector(".mike-week-thumb")).not.toBeNull();
    expect(strip?.style.getPropertyValue("--week-index")).not.toBe("");

    await act(async () => byTestId("today-edit-toggle")!.click());
    expect(isTodayEditing()).toBe(true);
    const removeMeals = byTestId("widget-remove-meals");
    expect(removeMeals?.getAttribute("aria-label")).toMatch(/^Remove /);
    expect(removeMeals?.textContent).toBe("");

    await act(async () => byTestId("today-edit-done")!.click());
    expect(isTodayEditing()).toBe(false);

    await act(async () => byTestId("today-edit-toggle")!.click());
    expect(isTodayEditing()).toBe(true);
    await act(async () => root.unmount());
    expect(isTodayEditing()).toBe(false);
  });

  it("hides the floating workout bar while Today is editing and restores it when editing ends", async () => {
    const { PremiumProvider } = await import("../src/state/PremiumContext");
    const { TrainingProvider } = await import("../src/components/train/TrainingContext");
    const { COACH_STORAGE_KEY } = await import("../src/lib/coach/types");
    const { initialTraining } = await import("../src/lib/train/workout");
    localStorage.setItem(
      COACH_STORAGE_KEY,
      JSON.stringify({
        ...initialTraining(),
        draft: { id: "d1", unit: "lb", name: "Workout", start: Date.now() - 30_000, lifts: [] },
      }),
    );

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        <PremiumProvider>
          <AppStateProvider>
            <UndoToastProvider>
              <TrainingProvider suspended={false}>
                <div />
              </TrainingProvider>
            </UndoToastProvider>
          </AppStateProvider>
        </PremiumProvider>,
      );
    });

    expect(document.querySelector(".tr-bubble")).not.toBeNull();

    await act(async () => setTodayEditing(true));
    expect(document.querySelector(".tr-bubble")?.getAttribute("data-state")).toBe("closing");
    await act(async () => {
      vi.advanceTimersByTime(450);
    });
    expect(document.querySelector(".tr-bubble")).toBeNull();

    await act(async () => setTodayEditing(false));
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    expect(document.querySelector(".tr-bubble")).not.toBeNull();
  });
});
