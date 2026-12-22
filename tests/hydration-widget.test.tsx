// @vitest-environment happy-dom
/** The Water widget on Today: one-tap logging in the person's unit, the goal
 *  and unit sheet, Undo, the completed state, and the widget registration.
 *  Amounts live in src/lib/hydration.ts (millilitres underneath), so a unit
 *  switch never changes what was logged. */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HydrationWidget } from "../src/components/today/HydrationWidget";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { addDays, todayKey } from "../src/lib/dates";
import {
  hydrationDay,
  loadHydration,
  resetHydrationForTests,
  setWaterGoal,
  setWaterUnit,
  toMl,
} from "../src/lib/hydration";
import {
  loadWidgetLayout,
  resetTodayWidgetsForTests,
  TODAY_WIDGETS,
  todayWidgetsKey,
  visibleWidgets,
  widgetDef,
} from "../src/lib/todayWidgets";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const today = todayKey();

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  resetHydrationForTests();
  resetTodayWidgetsForTests();
  setWaterUnit("oz");
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  document.body.innerHTML = "";
  localStorage.clear();
  resetHydrationForTests();
  resetTodayWidgetsForTests();
});

async function mount(size: "small" | "medium" = "medium", date: string = today, disabled = false) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <UndoToastProvider>
        <HydrationWidget size={size} date={date} disabled={disabled} />
      </UndoToastProvider>,
    ),
  );
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const card = () => byTestId("widget-card-hydration");

/** A toast that replaces another enters after the old one's 180 ms exit and a
 *  90 ms gap; wait it out so the action button belongs to the new toast. */
const settleToast = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 320));
  });

describe("HydrationWidget", () => {
  it("adds with one tap and shows the total", async () => {
    await mount();
    expect(card()?.dataset.complete).toBe("false");
    await act(async () => byTestId("water-add-8")!.click());
    const state = loadHydration();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].ml).toBe(toMl(8, "oz"));
    expect(state.entries[0].date).toBe(today);
    expect(byTestId("widget-water-total")?.textContent).toContain("8");
    expect(card()?.textContent).toContain("of 64 oz");
  });

  it("offers oz amounts, then mL amounts after a unit switch", async () => {
    await mount();
    expect(byTestId("water-add-8")?.textContent).toContain("+ 8 oz");
    expect(byTestId("water-add-12")).not.toBeNull();
    expect(byTestId("water-add-16")).not.toBeNull();
    await act(async () => byTestId("water-settings")!.click());
    await act(async () => byTestId("water-unit-ml")!.click());
    expect(loadHydration().unit).toBe("ml");
    expect(byTestId("water-add-8")).toBeNull();
    expect(byTestId("water-add-250")?.textContent).toContain("+ 250 mL");
    await act(async () => byTestId("water-add-250")!.click());
    expect(loadHydration().entries[0].ml).toBe(250);
    expect(byTestId("widget-water-total")?.textContent).toContain("250");
    expect(card()?.textContent).toContain("mL");
  });

  it("counts three fast taps three times", async () => {
    await mount();
    const button = byTestId("water-add-8")!;
    await act(async () => {
      button.click();
      button.click();
      button.click();
    });
    expect(loadHydration().entries).toHaveLength(3);
    expect(byTestId("widget-water-total")?.textContent).toContain("24");
  });

  it("Undo removes the log", async () => {
    await mount();
    await act(async () => byTestId("water-add-8")!.click());
    expect(loadHydration().entries).toHaveLength(1);
    expect(byTestId("undo-toast")?.textContent).toContain("8 oz of water added");
    await act(async () => byTestId("undo-toast-action")!.click());
    expect(loadHydration().entries).toHaveLength(0);
    expect(byTestId("widget-water-total")?.textContent).toContain("0");
  });

  it("crossing the goal sets the completed state, and Undo clears it", async () => {
    setWaterGoal(toMl(16, "oz"));
    await mount();
    expect(card()?.dataset.complete).toBe("false");
    await act(async () => byTestId("water-add-8")!.click());
    expect(card()?.dataset.complete).toBe("false");
    await act(async () => byTestId("water-add-8")!.click());
    expect(card()?.dataset.complete).toBe("true");
    // The unit text cross-fades: "Goal met" shows, the goal text hides.
    expect(byTestId("water-goal-met")?.hasAttribute("data-hidden")).toBe(false);
    expect(byTestId("water-goal-text")?.hasAttribute("data-hidden")).toBe(true);
    // Undo (the second tap's toast) takes the total back under the goal.
    await settleToast();
    await act(async () => byTestId("undo-toast-action")!.click());
    expect(card()?.dataset.complete).toBe("false");
    expect(byTestId("water-goal-met")?.hasAttribute("data-hidden")).toBe(true);
    expect(byTestId("water-goal-text")?.hasAttribute("data-hidden")).toBe(false);
  });

  it("steps the goal down and up in the sheet", async () => {
    await mount();
    await act(async () => byTestId("water-settings")!.click());
    expect(document.body.textContent).toContain("No water logged yet");
    expect(byTestId("water-goal-value")?.textContent).toContain("64");
    await act(async () => byTestId("water-goal-raise")!.click());
    expect(loadHydration().goalMl).toBe(toMl(72, "oz"));
    expect(byTestId("water-goal-value")?.textContent).toContain("72");
    await act(async () => byTestId("water-goal-lower")!.click());
    expect(loadHydration().goalMl).toBe(toMl(64, "oz"));
    expect(byTestId("water-goal-value")?.textContent).toContain("64");
  });

  it("a unit switch keeps the logged amount", async () => {
    await mount();
    await act(async () => byTestId("water-add-8")!.click());
    const ml = loadHydration().entries[0].ml;
    expect(ml).toBe(toMl(8, "oz"));
    await act(async () => byTestId("water-settings")!.click());
    await act(async () => byTestId("water-unit-ml")!.click());
    expect(loadHydration().entries[0].ml).toBe(ml);
    expect(byTestId("widget-water-total")?.textContent).toContain(String(ml));
    await act(async () => byTestId("water-unit-oz")!.click());
    expect(byTestId("widget-water-total")?.textContent).toContain("8");
  });

  it("logs a past day to that day only", async () => {
    const yesterday = addDays(today, -1);
    await mount("medium", yesterday);
    await act(async () => byTestId("water-add-8")!.click());
    const state = loadHydration();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].date).toBe(yesterday);
    expect(hydrationDay(state, today).totalMl).toBe(0);
    expect(hydrationDay(state, yesterday).totalMl).toBe(toMl(8, "oz"));
    expect(byTestId("widget-water-total")?.textContent).toContain("8");
  });

  it("disabled blocks adding", async () => {
    await mount("medium", today, true);
    const button = byTestId("water-add-8") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await act(async () => button.click());
    expect(loadHydration().entries).toHaveLength(0);
  });

  it("the small card offers one quick add, the middle amount", async () => {
    await mount("small");
    expect(byTestId("water-add-8")).toBeNull();
    expect(byTestId("water-add-12")).not.toBeNull();
    expect(byTestId("water-add-16")).toBeNull();
    await act(async () => byTestId("water-add-12")!.click());
    expect(loadHydration().entries).toHaveLength(1);
  });

  it("the sheet lists the day's logs newest first and removes one with Undo", async () => {
    await mount();
    await act(async () => byTestId("water-add-8")!.click());
    await act(async () => byTestId("water-add-12")!.click());
    const [first, second] = loadHydration().entries;
    await act(async () => byTestId("water-settings")!.click());
    const logs = Array.from(document.querySelectorAll(".tw-water-log"));
    expect(logs).toHaveLength(2);
    expect(logs[0].getAttribute("data-testid")).toBe(`water-log-${second.id}`);
    expect(logs[1].getAttribute("data-testid")).toBe(`water-log-${first.id}`);
    await act(async () => byTestId(`water-log-remove-${second.id}`)!.click());
    expect(loadHydration().entries).toHaveLength(1);
    await settleToast();
    expect(byTestId("undo-toast")?.textContent).toContain("12 oz of water removed");
    // Undo re-adds the same log, with its own id and time.
    await act(async () => byTestId("undo-toast-action")!.click());
    const after = loadHydration().entries;
    expect(after).toHaveLength(2);
    expect(after.find((e) => e.id === second.id)?.at).toBe(second.at);
  });

  it("is registered directly after Meals, on by default, and appears in a layout saved before it existed", () => {
    const ids = TODAY_WIDGETS.map((w) => w.id);
    expect(ids.indexOf("hydration")).toBe(ids.indexOf("meals") + 1);
    expect(widgetDef("hydration").defaultOn).toBe(true);
    expect(widgetDef("hydration").defaultSize).toBe("medium");
    expect(widgetDef("hydration").sizes).toEqual(["small", "medium"]);
    expect(visibleWidgets(loadWidgetLayout())).toContain("hydration");
    // A layout saved by a build before the widget existed gains it after Meals.
    const before = ["week", "summary", "meals", "streak", "workout", "daySummary", "calories", "macros", "micros", "score", "glucose"];
    localStorage.setItem(
      todayWidgetsKey("local"),
      JSON.stringify({ order: before, hidden: ["calories", "macros", "micros", "score", "glucose"], sizes: {} }),
    );
    expect(visibleWidgets(loadWidgetLayout())).toEqual(["week", "summary", "meals", "hydration", "streak", "workout", "daySummary"]);
  });
});
