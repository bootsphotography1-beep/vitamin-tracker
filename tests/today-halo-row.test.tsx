import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MealGroup } from "../src/components/DiaryScreen";
import { HaloFoodRow, haloArcs } from "../src/components/today/HaloFoodRow";
import { AppStateProvider } from "../src/state/AppStateContext";
import { setAppLanguage } from "../src/i18n";
import { registerCatalogForTests, resetLocaleForTests, setDeviceLanguageTagsForTests } from "../src/i18n/store";
import { defaultState, STORAGE_KEY, type CustomFood, type DiaryEntry } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* Today's logged-food row, "Halo" (Fin's pick V3, 2026-12-22): a macro ring around the food icon, the name, a notes
 * line (amount, "via agent", "+N micros" pill), coloured grams with each language's own initials, the calories at the
 * right, and a favourite star that is a sibling of the row button. The old kcal|P|C|F column strip and the separate
 * time element are gone; the time lives only in the row's accessible name. */

const DAY = "2026-12-12";
/** The context separator inside catalog keys ("macro initial\u0004C"). */
const SEP = String.fromCharCode(4);
const ctxKey = (text: string) => `macro initial${SEP}${text}`;
/** Catalog and component text keeps number and unit together with a non-breaking space; compare plainly. */
const NBSP = String.fromCharCode(160);
const plain = (s: string | null | undefined) => (s ?? "").split(NBSP).join(" ");

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  window.localStorage.clear();
  resetLocaleForTests();
  setDeviceLanguageTagsForTests(["en-US"]);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  window.localStorage.clear();
  resetLocaleForTests();
});

function mountNode(node: ReactElement) {
  if (root) act(() => root!.unmount());
  host?.remove();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

const baseEntry = {
  id: "e1",
  date: DAY,
  foodId: "usda-173904",
  name: "Rolled oats, dry",
  grams: 200,
  meal: "breakfast",
  addedAt: new Date(2026, 11, 2, 8, 14, 0, 0).getTime(),
} as DiaryEntry;

/** The row on its own, with the props DiaryScreen's FoodList passes. */
function mountRow(overrides: Partial<Parameters<typeof HaloFoodRow>[0]> = {}) {
  const onOpen = vi.fn();
  const h = mountNode(
    <HaloFoodRow
      entry={baseEntry}
      label="Rolled oats, dry, logged at 8:14 AM, 7 oz"
      amount="7 oz"
      kcal={300}
      per100g={{ protein: 10, carbohydrates: 20, totalFat: 5 }}
      micros={0}
      agent={null}
      customMeal={false}
      source={null}
      onOpen={onOpen}
      {...overrides}
    />,
  );
  return { h, onOpen };
}

/** The row inside a real Today meal card, so the label, amount and custom-meal wiring come from DiaryScreen. */
function mountMeal(entries: DiaryEntry[], customFoods: CustomFood[] = []) {
  if (customFoods.length > 0) {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...defaultState(),
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
        customFoods,
      }),
    );
  }
  return mountNode(
    <AppStateProvider>
      <MealGroup meal={"breakfast" as never} label="Breakfast" date={DAY} entries={entries} />
    </AppStateProvider>,
  );
}

const oatsOz = {
  id: "oats-oz",
  date: DAY,
  foodId: "usda-173904",
  name: "Rolled oats, dry",
  grams: 170,
  amount: 6,
  unit: "oz",
  meal: "breakfast",
  addedAt: new Date(2026, 11, 2, 8, 14, 0, 0).getTime(),
} as DiaryEntry;

describe("haloArcs: the macro ring around the food icon", () => {
  it("a macro that reads '0 g' draws no arc", () => {
    // 0.4 g rounds to "0 g" on the row, so it must not draw either.
    for (const protein of [0, 0.4]) {
      const arcs = haloArcs(protein, 100, 0);
      expect(arcs.find((a) => a.key === "protein")!.length).toBe(0);
      expect(arcs.find((a) => a.key === "fat")!.length).toBe(0);
      expect(arcs.find((a) => a.key === "carbs")!.length).toBeGreaterThan(0);
    }
  });

  it("a tiny macro keeps an arc wide enough to see", () => {
    // 1 g of protein next to 100 g of carbs is a 1% share; without the minimum-arc floor the gap would eat it whole.
    const arcs = haloArcs(1, 100, 0);
    const protein = arcs.find((a) => a.key === "protein")!;
    expect(protein.length).toBeGreaterThan(0.02);
    expect(arcs.find((a) => a.key === "carbs")!.length).toBeGreaterThan(protein.length);
  });

  it("a fat-only food is a full ring", () => {
    for (const args of [[null, null, 10], [0, 0, 10]] as const) {
      const arcs = haloArcs(...args);
      const fat = arcs.find((a) => a.key === "fat")!;
      expect(fat.from).toBe(0);
      expect(fat.length).toBeCloseTo(1, 10);
      expect(arcs.find((a) => a.key === "protein")!.length).toBe(0);
      expect(arcs.find((a) => a.key === "carbs")!.length).toBe(0);
    }
  });

  it("all-null draws nothing", () => {
    for (const arc of haloArcs(null, null, null)) expect(arc.length).toBe(0);
  });
});

describe("the halo row on Today", () => {
  it("shows whole grams and kcal, and an em dash for what is unknown", () => {
    const { h } = mountRow();
    expect([...h.querySelectorAll(".halo-grams")].map((g) => plain(g.textContent))).toEqual(["20 g", "40 g", "10 g"]);
    expect(h.querySelector(".halo-kcal-value")?.textContent).toBe("300");
    expect(h.querySelector(".halo-kcal-unit")?.textContent).toBe("kcal");

    const { h: unknown } = mountRow({ per100g: null, kcal: null });
    expect([...unknown.querySelectorAll(".halo-grams")].map((g) => g.textContent)).toEqual(["—", "—", "—"]);
    expect(unknown.querySelector(".halo-kcal-value")?.textContent).toBe("—");
  });

  it("draws no ring arc when every macro is unknown, and a full ring for a fat-only food", () => {
    const { h: empty } = mountRow({ per100g: { protein: null, carbohydrates: null, totalFat: null }, kcal: null });
    const emptyArcs = [...empty.querySelectorAll<SVGCircleElement>(".orb-arc")];
    expect(emptyArcs.length).toBe(3);
    for (const arc of emptyArcs) expect(arc.style.opacity).toBe("0");

    const { h: fatOnly } = mountRow({ per100g: { totalFat: 10 } });
    const visible = [...fatOnly.querySelectorAll<SVGCircleElement>(".orb-arc")].filter((a) => a.style.opacity !== "0");
    expect(visible).toHaveLength(1);
    expect(visible[0].style.strokeDasharray).toBe("100.00 200");
  });

  it("shows the amount in the unit it was logged in", () => {
    const legacy = { ...oatsOz, id: "oats-g", amount: undefined, unit: undefined, grams: 60 };
    const h = mountMeal([oatsOz, legacy]);
    expect(plain(h.querySelector('[data-testid="diary-amount-oats-oz"]')?.textContent)).toBe("6 oz");
    // A row stored before units were kept reads as the grams it was logged in.
    expect(plain(h.querySelector('[data-testid="diary-amount-oats-g"]')?.textContent)).toBe("60 g");
  });

  it("shows '+N micros' only when N > 0, and the agent line only when an agent logged it", () => {
    const { h: none } = mountRow({ micros: 0, agent: null });
    expect(none.querySelector(".mike-food-micros")).toBeNull();
    expect(none.querySelector(".mike-food-agent-tag")).toBeNull();

    const { h: some } = mountRow({ micros: 3, agent: "Mike" });
    expect(some.querySelector(".mike-food-micros")?.textContent).toBe("+3 micros");
    expect(some.querySelector(".mike-food-agent-tag")?.textContent).toBe("via Mike");
  });

  it("a custom meal shows 'Custom meal' and the bolt icon", () => {
    const quickMeal: CustomFood = {
      id: "quick-bowl",
      name: "Chicken rice bowl",
      servingGrams: 100,
      servingLabel: "1 serving",
      quickMacro: true,
      perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 },
      createdAt: 2,
    };
    const entry = { ...oatsOz, id: "cm1", foodId: "quick-bowl", name: "Chicken rice bowl", grams: 100, amount: undefined, unit: undefined };
    const h = mountMeal([entry], [quickMeal]);
    expect(h.querySelector('[data-testid="diary-amount-cm1"]')?.textContent).toBe("Custom meal");
    const tile = h.querySelector('[data-food-icon="customMeal"]');
    expect(tile).not.toBeNull();
    expect(tile!.querySelector("svg path")).not.toBeNull();
  });

  it("the accessible name carries name, time and amount; the description carries kcal and the full macro words", () => {
    const h = mountMeal([oatsOz]);
    const row = h.querySelector("button.halo-row")!;
    // The logged time is no longer its own element, visible or hidden.
    expect(h.querySelector(".mike-food-time")).toBeNull();
    const label = plain(row.getAttribute("aria-label"));
    expect(label).toContain("Rolled oats");
    expect(label).toContain("logged at");
    expect(label).toContain("8:14");
    expect(label).toContain("6 oz");

    const described = plain(
      (row.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent)
        .join(" "),
    );
    expect(described).toContain("kcal");
    expect(described).toContain(row.querySelector(".halo-kcal-value")!.textContent!);
    for (const word of ["Protein", "Carbs", "Fat"]) expect(described).toContain(word);
  });

  it("the star is a sibling of the row button, and clicking it toggles aria-pressed without opening the food", () => {
    const { h, onOpen } = mountRow();
    const wrap = h.querySelector(".halo-wrap")!;
    const button = wrap.querySelector("button.halo-row")!;
    const star = wrap.querySelector<HTMLElement>('[data-testid="food-star"]')!;
    expect(button.contains(star)).toBe(false);
    expect(star.parentElement).toBe(wrap);
    expect(button.parentElement).toBe(wrap);
    expect(star.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      star.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(star.getAttribute("aria-pressed")).toBe("true");
    expect(onOpen).not.toHaveBeenCalled();

    act(() => {
      star.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(star.getAttribute("aria-pressed")).toBe("false");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("keeps no .food-cols-head column strip on Today", () => {
    const h = mountMeal([oatsOz]);
    expect(h.querySelector(".food-cols-head")).toBeNull();
    expect(h.querySelectorAll("button.halo-row").length).toBe(1);
  });

  it("uses each language's own macro initials: German K for carbs", async () => {
    // The shipped German catalog, read from disk so the test pins the real translations.
    const de = JSON.parse(readFileSync(resolve(__dirname, "../src/i18n/locales/de.json"), "utf8")) as Record<string, string>;
    registerCatalogForTests("de", {
      [ctxKey("P")]: de[ctxKey("P")],
      [ctxKey("C")]: de[ctxKey("C")],
      [ctxKey("F")]: de[ctxKey("F")],
      Protein: de.Protein,
      Carbs: de.Carbs,
      Fat: de.Fat,
    });
    await setAppLanguage("de");

    const { h } = mountRow();
    const initial = (key: string) => h.querySelector(`.halo-macros .is-${key} span[aria-hidden="true"]`)?.textContent?.trim();
    const word = (key: string) => h.querySelector(`.halo-macros .is-${key} .sr-only`)?.textContent?.trim();
    expect(initial("protein")).toBe("P");
    expect(initial("carbs")).toBe("K");
    expect(initial("fat")).toBe("F");
    expect(word("carbs")).toBe(de.Carbs);
  });
});
