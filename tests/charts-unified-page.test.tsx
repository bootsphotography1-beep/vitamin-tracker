import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { RoutePreviewContext } from "../src/components/motion/RouteBlend";
import { trackEvent } from "../src/lib/analytics";
import { STORAGE_KEY } from "../src/lib/storage";
import { addDays, formatShort, todayKey } from "../src/lib/dates";
import { addWidget, DEFAULT_WIDGET_LAYOUT, removeWidget, resetWidgetLayout, saveWidgetLayout, type WidgetId } from "../src/lib/todayWidgets";
import { saveUnitSystem } from "../src/components/nutrition-setup/units";

vi.mock("../src/lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/analytics")>();
  return { ...actual, trackEvent: vi.fn() };
});

/* The unified Trends page (owner request 2026-12-07: one page, no tabs; Build 180
 *  round 2: a grid of squares).
 *
 *  Pinned here:
 *   - no tab bar anywhere, and a visible "Trends" heading above the DateNav;
 *   - Macros | Micros, then Weight | Sleep (| Glucose) as squares, with honest
 *     empty states; no Calories card and no range row;
 *   - a square grows into its card and closes by its X, the glass or Escape;
 *   - every card links to its detail page (PushedPage), and Back returns to the
 *     card with focus on the link that opened it;
 *   - the Micros page opens on the nutrients table, with its drill-down and the
 *     7-day vitamin check, and no targets card above it. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;
let view: { trendsPage?: string | null } = {};

function mount(node: ReactNode) {
  const host = document.createElement("div");
  host.className = "phone-shell";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

let openTrendsMicros: () => void = () => undefined;
function StateProbe() {
  const { state, dispatch } = useAppState();
  view = state;
  openTrendsMicros = () => dispatch({ type: "openTrendsMicros" });
  return null;
}

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node, createElement(StateProbe))),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  resetWidgetLayout();
  saveUnitSystem("metric");
  vi.mocked(trackEvent).mockClear();
});

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  document.body.className = "";
  vi.useRealTimers();
});

/** A day with one logged custom food, so totals, rings and captions have data. */
function seedLoggedDay() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: 1,
    diary: [{
      id: "seed-1", foodId: "cf-seed", date: todayKey(), meal: "lunch", grams: 100, name: "Seeded meal", addedAt: 1,
    }],
    customFoods: [{
      id: "cf-seed", name: "Seeded meal", servingGrams: 100, servingLabel: "1 serving", createdAt: 1,
      perServing: { energy: 500, protein: 30, carbohydrates: 40, totalFat: 15, fiber: 4, vitaminC: 90 },
    }],
  }));
}

/** Weigh-ins `ago` days back, one per entry. */
function seedWeights(entries: readonly (readonly [ago: number, kg: number])[]) {
  window.localStorage.setItem("bloom:weight-log:v1", JSON.stringify(entries.map(([ago, kg], i) => {
    const date = addDays(todayKey(), -ago);
    return { id: `w${i}`, date, kg, recordedAt: `${date}T08:00:00.000Z` };
  })));
}

const mountCharts = () => mount(withProviders(createElement(NutrientsScreen)));

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const byTestId = <T extends Element = HTMLElement>(id: string, scope: ParentNode = document.body) =>
  scope.querySelector<T>(`[data-testid="${id}"]`);

function click(el: Element | null | undefined) {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
}

type SquareId = "macros" | "micros" | "weight" | "sleep" | "glucose";
const square = (id: SquareId) => byTestId<HTMLButtonElement>(`charts-card-${id}`)!;
const card = (id: SquareId) => byTestId(`charts-card-${id}-expanded`);
const open = (id: SquareId) => { click(square(id)); return card(id)!; };
/** Open a square and return the row in its card that leads to the full page. */
const detailsLink = (id: SquareId) => { open(id); return byTestId<HTMLButtonElement>(`charts-card-${id}-details`)!; };

const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
/** Let PushedPage's two-frame push start painting. */
const settle = () => wait(80);
/** A card's closing motion (TrendTile: 380 ms and its slack). */
const settleClose = () => wait(500);

const pressEscape = () => act(() => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
});

/** End the pop now: PushedPage listens for the screen's transitionend. */
function endPop() {
  const screens = document.body.querySelectorAll<HTMLElement>('[data-testid="pushed-page-screen"]');
  const el = screens[screens.length - 1];
  expect(el).not.toBeNull();
  act(() => {
    const event = new Event("transitionend", { bubbles: true });
    Object.assign(event, { propertyName: "transform" });
    el!.dispatchEvent(event);
  });
}

const rows = (host: ParentNode) => Array.from(host.querySelectorAll<HTMLElement>(".chart-bento .tt-grid")).map((grid) => ({
  columns: grid.getAttribute("data-columns"),
  squares: Array.from(grid.children).filter((el) => el.classList.contains("tt-tile")).map((tile) => tile.getAttribute("data-testid")!.replace("charts-card-", "")),
}));

const chartOpens = () => vi.mocked(trackEvent).mock.calls.filter(([name]) => name === "chart_detail_opened").map(([, props]) => props);

describe("the unified Trends page", () => {
  it("has no tab bar and one visible Trends heading over the DateNav", () => {
    const host = mountCharts();
    expect(byTestId("stats-mode-tabs", host)).toBeNull();
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('[role="tabpanel"]')).toBeNull();
    expect(host.querySelectorAll('[data-testid^="stats-tab-"]')).toHaveLength(0);

    const heading = host.querySelector("h1[data-testid='charts-title']")!;
    expect(heading).not.toBeNull();
    expect(text(heading)).toBe("Trends");
    expect(heading.classList.contains("mike-page-title")).toBe(true);
    expect(heading.classList.contains("mike-nutrients-title")).toBe(true);
    expect(heading.classList.contains("mike-charts-title")).toBe(true);
    // Visible, not screen-reader-only.
    expect(heading.classList.contains("sr-only")).toBe(false);
    // The DateNav sits directly under the heading, in the app's own rhythm.
    expect(heading.compareDocumentPosition(host.querySelector(".date-row")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is a grid of squares: Macros and Micros, then Weight and Sleep, and no Calories card or range row", () => {
    const host = mountCharts();
    expect(rows(host)).toEqual([
      { columns: "2", squares: ["macros", "micros"] },
      { columns: "2", squares: ["weight", "sleep"] },
    ]);
    expect(host.querySelector('[aria-label="Charts range"]')).toBeNull();
    expect(host.querySelector(".chart-bento-card")).toBeNull();
    expect(host.querySelector('[data-metric="calories"]')).toBeNull();
    for (const id of ["macros", "micros", "weight", "sleep"] as const) {
      expect(square(id).tagName).toBe("BUTTON");
      expect(square(id).getAttribute("aria-haspopup")).toBe("dialog");
      expect(square(id).getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("shows the Macros and Micros rings with honest empty words", () => {
    mountCharts();
    for (const id of ["macros", "micros"] as const) {
      expect(square(id).querySelectorAll(".ring-meter-tick")).toHaveLength(48);
      // Nothing logged: every tick is empty track, and no number is invented.
      expect(square(id).querySelectorAll('.ring-meter-tick[data-owner="part"]')).toHaveLength(0);
      expect(text(square(id).querySelector(".ring-meter-pct"))).toBe("—");
      expect(text(square(id).querySelector(".tt-note"))).toBe("Nothing logged yet");
    }
    expect(square("macros").getAttribute("aria-label")).toBe("Macros. Log food to see macros");
    expect(square("micros").getAttribute("aria-label")).toBe("Micros. Log food to see vitamins");
  });

  it("says in a few words that Weight and Sleep have nothing yet", () => {
    mountCharts();
    expect(text(square("weight").querySelector(".tt-value"))).toBe("—");
    expect(text(square("weight").querySelector(".tt-note"))).toBe("No weigh-ins yet");
    expect(square("weight").getAttribute("aria-label")).toBe("Weight. No weigh-ins yet");
    expect(square("weight").querySelector(".sl")).toBeNull();
    // Apple Health is not connected in the test environment: the square says so.
    expect(text(square("sleep").querySelector(".tt-value"))).toBe("—");
    expect(text(square("sleep").querySelector(".tt-note"))).toBe("Connect Apple Health");
    expect(square("sleep").getAttribute("aria-label")).toBe("Sleep. Connect Apple Health to see sleep");
  });

  it("fills the rings and captions from a logged day", () => {
    seedLoggedDay();
    mountCharts();
    // No calorie target in this profile: the ring holds the kcal itself, not a made-up percentage.
    expect(text(square("macros").querySelector(".ring-meter-pct"))).toBe("500");
    expect(text(square("macros").querySelector(".tt-note"))).toBe("kcal logged");
    expect(square("macros").getAttribute("aria-label")).toContain("Today: 500 kcal, Protein 29%, Carbs 39%, Fat 32%");
    expect(square("macros").querySelectorAll('.ring-meter-tick[data-owner="part"]').length).toBeGreaterThan(0);
    expect(text(square("micros").querySelector(".tt-note"))).toBe("1 of 28 covered");
    expect(square("micros").getAttribute("aria-label")).toMatch(/1 of 28 nutrients covered$/);
    expect(square("micros").querySelectorAll('.ring-meter-tick[data-owner="part"]').length).toBeGreaterThan(0);
  });
});

describe("hidden modules", () => {
  const save = (remove: readonly WidgetId[], add: readonly WidgetId[] = []) => {
    let layout = remove.reduce((l, id) => removeWidget(l, id), DEFAULT_WIDGET_LAYOUT);
    layout = add.reduce((l, id) => addWidget(l, id), layout);
    saveWidgetLayout(layout);
  };
  it.each([
    ["only Macros", ["summary"], ["calories"], [{ columns: "3", squares: ["macros", "weight", "sleep"] }]],
    ["only Micros", ["summary"], ["micros"], [{ columns: "3", squares: ["micros", "weight", "sleep"] }]],
    ["neither", ["summary"], [], [{ columns: "2", squares: ["weight", "sleep"] }]],
    ["both, with Glucose", [], ["glucose"], [{ columns: "2", squares: ["macros", "micros"] }, { columns: "3", squares: ["weight", "sleep", "glucose"] }]],
    ["only Micros, with Glucose", ["summary"], ["micros", "glucose"], [{ columns: "2", squares: ["micros", "weight", "sleep", "glucose"] }]],
  ] as const)("lays out with %s, without an empty row", (_name, remove, add, expected) => {
    save(remove, add);
    const host = mountCharts();
    expect(rows(host)).toEqual(expected);
  });
});

describe("opening and closing a square", () => {
  it.each(["macros", "micros", "weight", "sleep"] as const)("%s grows into a card that the X, the glass and Escape all close", async (id) => {
    mountCharts();
    const closers: (() => void)[] = [
      () => click(card(id)!.querySelector('button[aria-label="Close"]')),
      () => click(byTestId(`charts-card-${id}-glass`)),
      pressEscape,
    ];
    for (const close of closers) {
      const expanded = open(id);
      expect(expanded.getAttribute("role")).toBe("dialog");
      expect(square(id).getAttribute("aria-expanded")).toBe("true");
      close();
      await settleClose();
      expect(card(id)).toBeNull();
      expect(square(id).getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(square(id));
    }
  });

  it("counts a chart once, when its square opens, not again for its full page", async () => {
    mountCharts();
    click(detailsLink("weight"));
    await settle();
    expect(byTestId("weight-detail-page")).not.toBeNull();
    expect(chartOpens()).toEqual([{ chart: "weight" }]);
  });

  it("lights a part of the ring from its row, and lets go on the second tap", () => {
    seedLoggedDay();
    mountCharts();
    const expanded = open("macros");
    expect(expanded.querySelectorAll(".ring-meter-row")).toHaveLength(3);
    // The square's copy travels with the card while it grows, so read the card's own content.
    const body = expanded.querySelector(".tt-scroll")!;
    expect(body.querySelectorAll(".ring-meter-tick")).toHaveLength(48);
    const centre = () => text(body.querySelector(".ring-meter-pct"));
    const whole = centre();
    const protein = byTestId("charts-card-macros-row-protein")!;
    click(protein);
    expect(protein.getAttribute("aria-pressed")).toBe("true");
    expect(body.querySelectorAll(".ring-meter-tick[data-lit]").length).toBeGreaterThan(0);
    expect(centre()).not.toBe(whole);
    expect(text(expanded.querySelector(".rm-words"))).toContain("Protein");
    click(protein);
    expect(protein.getAttribute("aria-pressed")).toBe("false");
    expect(body.querySelectorAll(".ring-meter-tick[data-lit]")).toHaveLength(0);
    expect(centre()).toBe(whole);
  });
});

describe("the Weight card", () => {
  const headline = () => text(byTestId("charts-weight-headline"));
  const sub = () => text(byTestId("charts-weight-sub"));
  const rangeButtons = () => Array.from(byTestId("charts-weight-range")?.querySelectorAll("button") ?? []);
  const range = (label: string) => rangeButtons().find((button) => text(button) === label)!;
  /** Put a finger at the far left of the line: the first weigh-in shown. */
  function pickFirst() {
    const line = card("weight")!.querySelector<HTMLElement>(".tt-scroll .sl")!;
    vi.spyOn(line, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 300, height: 200, right: 300, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    act(() => { line.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, buttons: 1 })); });
  }

  it("reads the latest weigh-in, changes with the range, and follows a picked point", () => {
    seedWeights([[200, 80], [60, 78], [20, 76], [5, 75], [0, 74.5]]);
    mountCharts();
    expect(text(square("weight").querySelector(".tt-value"))).toBe("74.5kg");
    expect(square("weight").querySelector(".sl-line")).not.toBeNull();

    open("weight");
    expect(rangeButtons().map(text)).toEqual(["1M", "3M", "1Y", "All"]);
    expect(headline()).toBe("74.5kg");
    // 3M by default: the change since its first weigh-in, 60 days ago.
    expect(sub()).toBe(`${formatShort(todayKey())} · −3.5 kg since ${formatShort(addDays(todayKey(), -60))}`);

    click(range("1M"));
    expect(sub()).toBe(`${formatShort(todayKey())} · −1.5 kg since ${formatShort(addDays(todayKey(), -20))}`);

    pickFirst();
    expect(headline()).toBe("76kg");
    expect(sub()).toBe(formatShort(addDays(todayKey(), -20)));

    // A picked point belongs to its range.
    click(range("All"));
    expect(headline()).toBe("74.5kg");
    expect(sub()).toBe(`${formatShort(todayKey())} · −5.5 kg since ${formatShort(addDays(todayKey(), -200))}`);
  });

  it("offers only the ranges that hold a line", () => {
    seedWeights([[200, 80], [0, 74.5]]);
    mountCharts();
    open("weight");
    expect(rangeButtons().map(text)).toEqual(["1Y", "All"]);
  });

  it("with one weigh-in shows the number and draws no line or ranges", () => {
    seedWeights([[0, 74.5]]);
    mountCharts();
    expect(text(square("weight").querySelector(".tt-note"))).toBe(formatShort(todayKey()));
    open("weight");
    expect(headline()).toBe("74.5kg");
    expect(byTestId("charts-weight-range")).toBeNull();
    expect(card("weight")!.querySelector(".tt-scroll .sl")).toBeNull();
  });

  it("opens the Weight log from the card, and comes back to the card", async () => {
    mountCharts();
    open("weight");
    expect(headline()).toBe("—");
    expect(sub()).toBe("No weigh-ins yet");
    const log = byTestId<HTMLButtonElement>("charts-weight-log")!;
    expect(text(log)).toBe("Log weight");
    click(log);
    await settle();
    expect(byTestId("weight-log-screen")).not.toBeNull();
    click(byTestId("weight-log-back", byTestId("weight-log-screen")!));
    endPop();
    expect(byTestId("weight-log-screen")).toBeNull();
    expect(card("weight")).not.toBeNull();
    expect(document.activeElement).toBe(log);
  });
});

describe("the cards' detail pages", () => {
  it("Macros pushes the old Summary tab, and Back returns to the card", async () => {
    seedLoggedDay();
    mountCharts();
    const link = detailsLink("macros");
    expect(text(link)).toBe("See macros over time");

    click(link);
    await settle();
    const page = byTestId("macros-detail-page")!;
    expect(page).not.toBeNull();
    expect(page.getAttribute("role")).toBe("dialog");
    expect(page.getAttribute("aria-modal")).toBe("true");
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Macros");
    // What the old Summary tab showed, unchanged.
    expect(byTestId("macro-totals", page)).not.toBeNull();
    expect(byTestId("macro-chart", page)).not.toBeNull();
    expect(text(page.querySelector('[data-testid="macro-energy"]'))).toBe("500");

    click(page.querySelector(".chart-detail-back"));
    // The pop plays out before the page unmounts.
    expect(byTestId("macros-detail-page")).not.toBeNull();
    endPop();
    expect(byTestId("macros-detail-page")).toBeNull();
    expect(card("macros")).not.toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it("Micros pushes the old Vitamins tab: reference bar, table, drill-down and 7-day check", async () => {
    mountCharts();
    click(detailsLink("micros"));
    await settle();
    const page = byTestId("micros-detail-page")!;
    expect(page).not.toBeNull();
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Micros");

    // No targets card: the page starts with the nutrients.
    expect(text(page)).not.toMatch(/General FDA Daily Values|table/);
    expect(Array.from(page.querySelectorAll("button")).some((b) => text(b) === "Edit")).toBe(false);

    // Nothing logged: the honest empty notice, the table, and the 7-day check.
    expect(text(page)).toContain("Add food to see your vitamins and minerals.");
    expect(byTestId("nutrient-table", page)).not.toBeNull();
    expect(byTestId("weekly-supplement-progress", page)).not.toBeNull();

    // A nutrient's ring unfolds its amounts; the link there pushes the full page over Micros, and it closes cleanly.
    click(byTestId("nutrient-table", byTestId("micros-detail-page")!)!.querySelector('button[data-nutrient="fiber"]'));
    expect(byTestId("nutrient-detail-page")).toBeNull();
    click(byTestId("nutrient-table", byTestId("micros-detail-page")!)!.querySelector('[data-detail="fiber"][data-open="true"] button'));
    await settle();
    const nutrient = byTestId("nutrient-detail-page")!;
    expect(nutrient).not.toBeNull();
    expect(nutrient.querySelector('[data-testid="nutrient-detail"]')?.getAttribute("data-nutrient")).toBe("fiber");
    click(nutrient.querySelector(".nutrient-detail-back"));
    expect(byTestId("nutrient-detail-page")).not.toBeNull();
    endPop();
    expect(byTestId("nutrient-detail-page")).toBeNull();
    // The Micros page stayed underneath the whole time.
    expect(byTestId("micros-detail-page")).not.toBeNull();
  });

  it("Weight pushes the weight trend with a Log weight action", async () => {
    seedWeights([[0, 74.5]]);
    mountCharts();
    click(detailsLink("weight"));
    await settle();
    const page = byTestId("weight-detail-page")!;
    expect(page).not.toBeNull();
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Weight");
    const trend = page.querySelector(".mike-trend")!;
    expect(trend.getAttribute("aria-label")).toBe("Weight trend");
    expect(trend.querySelector(".mike-trend__plot")).not.toBeNull();

    // The Log weight action opens the full log page over it.
    click(Array.from(page.querySelectorAll<HTMLButtonElement>("button")).find((b) => text(b) === "Log weight")!);
    await settle();
    const log = byTestId("weight-log-screen")!;
    expect(log).not.toBeNull();
    click(byTestId("weight-log-back", log));
    endPop();
    expect(byTestId("weight-log-screen")).toBeNull();
    expect(byTestId("weight-detail-page")).not.toBeNull();
  });

  it("Sleep says to connect, and offers Apple Health instead of a page", () => {
    mountCharts();
    const expanded = open("sleep");
    expect(text(expanded)).toContain("Connect Apple Health to see sleep");
    expect(text(byTestId("charts-card-connect"))).toBe("Connect Apple Health");
    expect(byTestId("charts-card-sleep-details")).toBeNull();
  });

  it("Sleep pushes the Sleep page once Apple Health is on", async () => {
    window.localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    mountCharts();
    await settle();
    click(detailsLink("sleep"));
    await settle();
    expect(byTestId("sleep-analysis-page")).not.toBeNull();
  });

  it("Escape closes the detail page first, then the card, returning focus each time", async () => {
    mountCharts();
    const link = detailsLink("micros");
    click(link);
    await settle();
    expect(byTestId("micros-detail-page")).not.toBeNull();
    pressEscape();
    expect(byTestId("micros-detail-page")).not.toBeNull();
    endPop();
    expect(byTestId("micros-detail-page")).toBeNull();
    expect(card("micros")).not.toBeNull();
    expect(document.activeElement).toBe(link);

    pressEscape();
    await settleClose();
    expect(card("micros")).toBeNull();
    expect(document.activeElement).toBe(square("micros"));
  });

  it("arriving for Micros opens its page straight away; a route preview never does", async () => {
    mountCharts();
    act(() => openTrendsMicros());
    await settle();
    if (view.trendsPage !== "micros") throw new Error("the arrival action did not set trendsPage");
    expect(byTestId("micros-detail-page")).not.toBeNull();

    act(() => mounted!.root.unmount());
    document.body.innerHTML = "";
    mount(withProviders(createElement(RoutePreviewContext.Provider, { value: true }, createElement(NutrientsScreen))));
    act(() => openTrendsMicros());
    await settle();
    expect(byTestId("micros-detail-page")).toBeNull();
  });

  it("Micros -> a nutrient -> Back -> Back keeps the underlying .scroll-viewport scroll position", async () => {
    // The Trends page sits inside the shell's .scroll-viewport (as AppShell
    // renders it); the Micros detail page is portalled above it. Opening a
    // nutrient's page over it must not zero the page living underneath.
    const host = mount(withProviders(createElement(
      "div",
      { className: "scroll-viewport" },
      createElement(NutrientsScreen),
    )));
    const viewport = host.querySelector<HTMLElement>(".scroll-viewport")!;
    viewport.scrollTop = 180;
    expect(viewport.scrollTop).toBe(180);

    // Open the Micros detail page over the Trends page.
    click(detailsLink("micros"));
    await settle();
    const page = byTestId("micros-detail-page")!;
    expect(page).not.toBeNull();

    click(page.querySelector('[data-detail="iron"] button'));
    await settle();
    const nutrient = byTestId("nutrient-detail-page")!;
    expect(nutrient).not.toBeNull();

    // Back out of the nutrient, then out of Micros: the position survives.
    click(nutrient.querySelector(".nutrient-detail-back"));
    endPop();
    expect(byTestId("nutrient-detail-page")).toBeNull();
    click(byTestId("micros-detail-page")!.querySelector(".chart-detail-back"));
    endPop();
    expect(byTestId("micros-detail-page")).toBeNull();
    expect(viewport.scrollTop).toBe(180);
  });
});
