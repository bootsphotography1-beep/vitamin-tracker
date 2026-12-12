import { act, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PortionScreen } from "../src/components/PortionScreen";
import { getCatalogFood } from "../src/data/catalogAccess";
import { MealGroup } from "../src/components/DiaryScreen";
import { DesktopTodayTable } from "../src/components/desktop/DesktopTodayTable";
import { AppStateProvider } from "../src/state/AppStateContext";
import { readDisclosureState, writeDisclosureState } from "../src/lib/disclosureState";
import { todayKey } from "../src/lib/dates";
import type { DiaryEntry } from "../src/lib/storage";

/* Collapsible sections must keep their open/closed state across a full app kill
 * and relaunch, one section at a time. A "kill" here is unmounting the whole
 * React tree: nothing in memory survives, only the on-device storage (the
 * in-memory localStorage from tests/setup.ts) is kept, as on a real relaunch. */

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const KEY = (id: string) => `mike:ui:section:${id}`;

const DAY_A = "2020-01-01";
const DAY_B = "2020-01-02";

function entry(id: string, foodId: string, name: string, grams: number, meal: string): DiaryEntry {
  return { id, date: DAY_A, foodId, name, grams, meal, addedAt: 1 } as DiaryEntry;
}

const oats = entry("oats", "usda-173904", "Rolled oats, dry", 60, "breakfast");
const chicken = entry("chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch");
const pasta = entry("pasta", "usda-173944", "Banana", 120, "dinner");
const banana = entry("banana", "usda-173944", "Banana", 120, "snacks");

/** The diary's four meal sections, as the mobile Today screen renders them. */
function Diary({
  date = DAY_A,
  breakfast = [oats],
  lunch = [chicken],
  dinner = [pasta],
  snacks = [banana],
}: {
  date?: string;
  breakfast?: DiaryEntry[];
  lunch?: DiaryEntry[];
  dinner?: DiaryEntry[];
  snacks?: DiaryEntry[];
}) {
  return (
    <AppStateProvider>
      <MealGroup meal="breakfast" label="Breakfast" date={date} entries={breakfast} />
      <MealGroup meal="lunch" label="Lunch" date={date} entries={lunch} />
      <MealGroup meal="dinner" label="Dinner" date={date} entries={dinner} />
      <MealGroup meal="snacks" label="Snacks" date={date} entries={snacks} />
    </AppStateProvider>
  );
}

/** Cold start: a brand-new React tree. The first commit happens synchronously, before any effect runs. */
function launch(ui: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  flushSync(() => root!.render(ui));
}

/** Full kill: throw away every mounted component. Storage is left as it was. */
async function kill() {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
}

async function rerender(ui: ReactNode) {
  await act(async () => root!.render(ui));
}

const mealLead = (meal: string) =>
  host!.querySelector<HTMLButtonElement>(`section[data-meal="${meal}"] .mike-meal-lead`)!;
const mealSection = (meal: string) => host!.querySelector<HTMLElement>(`section[data-meal="${meal}"]`)!;
const expandedOf = (meal: string) => mealLead(meal).getAttribute("aria-expanded");

async function tap(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
});

afterEach(async () => {
  await kill();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("collapsible meal sections survive a full kill and relaunch", () => {
  it("Breakfast, Lunch, Dinner and Snacks each keep their own collapsed or expanded state", async () => {
    launch(<Diary />);
    await act(async () => {});
    for (const meal of ["breakfast", "lunch", "dinner", "snacks"]) expect(expandedOf(meal)).toBe("true");

    // Fold three meals, leave Snacks open.
    await tap(mealLead("breakfast"));
    await tap(mealLead("lunch"));
    await tap(mealLead("dinner"));

    await kill();
    launch(<Diary />);
    // Read before any effect has run: the very first commit already has the remembered states.
    expect(expandedOf("breakfast")).toBe("false");
    expect(expandedOf("lunch")).toBe("false");
    expect(expandedOf("dinner")).toBe("false");
    expect(expandedOf("snacks")).toBe("true");
    await act(async () => {});

    // Now the other way round: open Dinner, fold Snacks.
    await tap(mealLead("dinner"));
    await tap(mealLead("snacks"));

    await kill();
    launch(<Diary />);
    await act(async () => {});
    expect(expandedOf("breakfast")).toBe("false");
    expect(expandedOf("lunch")).toBe("false");
    expect(expandedOf("dinner")).toBe("true");
    expect(expandedOf("snacks")).toBe("false");
  });

  it("the key is per meal, not per day: a choice made on one day holds on another day", async () => {
    launch(<Diary date={DAY_A} />);
    await act(async () => {});
    await tap(mealLead("breakfast"));
    expect(localStorage.getItem(KEY("diary-meal:breakfast"))).toBe("true");
    const storedKeys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "");
    expect(storedKeys.some((k) => k.includes(DAY_A))).toBe(false);
    expect(storedKeys).toContain(KEY("diary-meal:breakfast"));

    await kill();
    launch(<Diary date={DAY_B} />);
    await act(async () => {});
    expect(expandedOf("breakfast")).toBe("false");
  });

  it("switching to a day where the meal is empty does not overwrite the remembered choice", async () => {
    launch(<Diary date={DAY_A} />);
    await act(async () => {});
    await tap(mealLead("breakfast")); // fold
    await tap(mealLead("breakfast")); // expand again: the choice to remember
    expect(localStorage.getItem(KEY("diary-meal:breakfast"))).toBe("false");

    // An empty meal still looks folded, and returning to a full day keeps the choice.
    await rerender(<Diary date={DAY_B} breakfast={[]} />);
    expect(mealSection("breakfast").classList.contains("is-collapsed")).toBe(true);
    expect(localStorage.getItem(KEY("diary-meal:breakfast"))).toBe("false");
    await rerender(<Diary date={DAY_A} />);
    expect(expandedOf("breakfast")).toBe("true");

    await kill();
    launch(<Diary date={DAY_A} />);
    await act(async () => {});
    expect(expandedOf("breakfast")).toBe("true");
  });

  it("a meal with no saved preference opens when its first food loads", async () => {
    launch(<Diary date={DAY_A} dinner={[]} />);
    await act(async () => {});
    // An empty meal starts folded on a fresh install (nothing stored yet).
    expect(mealSection("dinner").classList.contains("is-collapsed")).toBe(true);
    expect(localStorage.getItem(KEY("diary-meal:dinner"))).toBeNull();

    await rerender(<Diary date={DAY_A} dinner={[pasta]} />);
    expect(expandedOf("dinner")).toBe("true");
    expect(localStorage.getItem(KEY("diary-meal:dinner"))).toBeNull();

    await kill();
    launch(<Diary date={DAY_A} dinner={[pasta]} />);
    await act(async () => {});
    expect(expandedOf("dinner")).toBe("true");
  });

  it("a saved fold survives loading foods after launch and empty days", async () => {
    launch(<Diary />);
    await act(async () => {});
    await tap(mealLead("dinner"));
    await kill();

    launch(<Diary dinner={[]} />);
    await rerender(<Diary />);
    expect(expandedOf("dinner")).toBe("false");

    await rerender(<Diary date={DAY_B} dinner={[]} />);
    await rerender(<Diary date={DAY_B} />);
    expect(expandedOf("dinner")).toBe("false");
    expect(localStorage.getItem(KEY("diary-meal:dinner"))).toBe("true");
  });

  it("the desktop Today table remembers Dinner and Snacks independently", async () => {
    const diaryState = {
      version: 1,
      diary: [oats, chicken, pasta, banana].map((food) => ({ ...food, date: todayKey() })),
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    };
    localStorage.setItem("bloom:v1", JSON.stringify(diaryState));
    const ui = () => <AppStateProvider><DesktopTodayTable /></AppStateProvider>;
    const foldOf = (meal: string) => host!.querySelector<HTMLButtonElement>(`tbody[data-meal="${meal}"] .dtt-fold`)!;

    launch(ui());
    await act(async () => {});
    await tap(foldOf("dinner"));
    await kill();
    launch(ui());
    expect(foldOf("dinner").getAttribute("aria-expanded")).toBe("false");
    expect(foldOf("snacks").getAttribute("aria-expanded")).toBe("true");

    await tap(foldOf("dinner"));
    await tap(foldOf("snacks"));
    await kill();
    launch(ui());
    expect(foldOf("dinner").getAttribute("aria-expanded")).toBe("true");
    expect(foldOf("snacks").getAttribute("aria-expanded")).toBe("false");
  });

  it("food details remember the micronutrient panel and its nested disclosure", async () => {
    const food = getCatalogFood(banana.foodId)!;
    const ui = () => <AppStateProvider><PortionScreen draft={{ food, meal: "snacks", onDone: vi.fn() }} /></AppStateProvider>;
    const micros = () => host!.querySelector<HTMLButtonElement>(".food-micros-head")!;
    const allMicros = () => host!.querySelector<HTMLButtonElement>('[data-testid="portion-micros-toggle"]')!;

    launch(ui());
    await act(async () => {});
    expect(micros().getAttribute("aria-expanded")).toBe("true");
    expect(allMicros().getAttribute("aria-expanded")).toBe("false");
    await tap(allMicros());
    await tap(micros());
    await kill();

    launch(ui());
    expect(micros().getAttribute("aria-expanded")).toBe("false");
    expect(allMicros()).toBeNull();
    await tap(micros());
    expect(allMicros().getAttribute("aria-expanded")).toBe("true");
  });
});

describe("disclosure storage helpers", () => {
  it("falls back to the default when nothing is stored", () => {
    expect(readDisclosureState("missing", true)).toBe(true);
    expect(readDisclosureState("missing", null)).toBeNull();
  });

  it("ignores a stored value whose type does not match the section", () => {
    localStorage.setItem(KEY("bad"), "\"not a boolean\"");
    expect(readDisclosureState("bad", false)).toBe(false);
    localStorage.setItem(KEY("bad"), "not json at all");
    expect(readDisclosureState("bad", true)).toBe(true);
  });

  it("round-trips a boolean and a string-or-null accordion value", () => {
    writeDisclosureState("flag", false);
    expect(readDisclosureState("flag", true)).toBe(false);
    writeDisclosureState("accordion", "faq-3");
    expect(readDisclosureState<string | null>("accordion", null)).toBe("faq-3");
    writeDisclosureState("accordion", null);
    expect(readDisclosureState<string | null>("accordion", "faq-1")).toBeNull();
  });
});
