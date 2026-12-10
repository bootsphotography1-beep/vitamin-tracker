import { act, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

function entry(id: string, foodId: string, name: string, grams: number, meal: string): DiaryEntry {
  return { id, date: todayKey(), foodId, name, grams, meal, addedAt: 1 } as DiaryEntry;
}

const oats = entry("oats", "usda-173904", "Rolled oats, dry", 60, "breakfast");
const chicken = entry("chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch");

/** The diary's meal sections, as the mobile Today screen renders them. */
function Diary({ breakfastEntries = [oats], lunchEntries = [chicken] }: { breakfastEntries?: DiaryEntry[]; lunchEntries?: DiaryEntry[] }) {
  return (
    <AppStateProvider>
      <MealGroup meal="breakfast" label="Breakfast" entries={breakfastEntries} />
      <MealGroup meal="lunch" label="Lunch" entries={lunchEntries} />
      <MealGroup meal="dinner" label="Dinner" entries={[]} />
    </AppStateProvider>
  );
}

/** Cold start: a brand-new React tree. Returns the first committed DOM, before any effect runs. */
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

const mealLead = (meal: string) =>
  host!.querySelector<HTMLButtonElement>(`section[data-meal="${meal}"] .mike-meal-lead`)!;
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

describe("collapsible sections survive a full kill and relaunch", () => {
  it("a collapsed meal stays collapsed after relaunch, with no expanded frame at first commit", async () => {
    launch(<Diary />);
    await act(async () => {});
    expect(expandedOf("breakfast")).toBe("true");

    await tap(mealLead("breakfast"));
    expect(expandedOf("breakfast")).toBe("false");
    // The stored value is the component's `collapsed` state, so hidden = true.
    expect(localStorage.getItem(KEY("diary-meal:breakfast"))).toBe("true");

    await kill();
    launch(<Diary />);
    // Read before any effect has run: the very first commit is already collapsed.
    expect(expandedOf("breakfast")).toBe("false");
    await act(async () => {});
    expect(expandedOf("breakfast")).toBe("false");
  });

  it("sections are independent: collapsing one leaves the others as they were", async () => {
    launch(<Diary />);
    await act(async () => {});

    await tap(mealLead("lunch"));
    expect(expandedOf("lunch")).toBe("false");

    await kill();
    launch(<Diary />);
    await act(async () => {});
    expect(expandedOf("lunch")).toBe("false");
    expect(expandedOf("breakfast")).toBe("true");

    // Re-expanding one section persists only that section.
    await tap(mealLead("lunch"));
    expect(localStorage.getItem(KEY("diary-meal:lunch"))).toBe("false");
    expect(localStorage.getItem(KEY("diary-meal:breakfast"))).toBeNull();
  });

  it("an empty meal starts folded on a fresh install, when nothing is remembered yet", async () => {
    launch(<Diary />);
    await act(async () => {});
    // Dinner has no food: it renders folded with nothing stored.
    expect(host!.querySelector('section[data-meal="dinner"]')!.classList.contains("is-collapsed")).toBe(true);
    expect(localStorage.getItem(KEY("diary-meal:dinner"))).toBeNull();
  });

  it("the desktop Today table remembers each folded meal separately", async () => {
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [oats, chicken],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    launch(<AppStateProvider><DesktopTodayTable /></AppStateProvider>);
    await act(async () => {});

    const foldOf = (meal: string) => host!.querySelector<HTMLButtonElement>(`tbody[data-meal="${meal}"] .dtt-fold`)!;
    expect(foldOf("breakfast").getAttribute("aria-expanded")).toBe("true");

    await tap(foldOf("breakfast"));
    expect(foldOf("breakfast").getAttribute("aria-expanded")).toBe("false");

    await kill();
    launch(<AppStateProvider><DesktopTodayTable /></AppStateProvider>);
    await act(async () => {});
    expect(foldOf("breakfast").getAttribute("aria-expanded")).toBe("false");
    expect(foldOf("lunch").getAttribute("aria-expanded")).toBe("true");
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
