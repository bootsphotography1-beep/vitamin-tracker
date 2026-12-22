import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";

/* The unified Charts page (owner request 2026-12-07: "get rid of the overview
 *  and make it all into one page that is just labeled Charts").
 *
 *  Pinned here:
 *   - no tab bar anywhere, and a visible "Trends" heading above the DateNav;
 *   - the Macros and Micros ring cards (with honest empty captions);
 *   - the Calories, Weight and Sleep trend cards;
 *   - every card pushes its detail page over the screen (PushedPage), and Back
 *     returns to Charts with focus back on the card that opened it;
 *   - the Micros page keeps the Edit → ReferenceSettings slide, the nutrients
 *     table with its drill-down, and the 7-day vitamin check. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  host.className = "phone-shell";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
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

const mountCharts = () => mount(withProviders(createElement(NutrientsScreen)));

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const byTestId = <T extends Element = Element>(id: string, scope: ParentNode = document.body) =>
  scope.querySelector<T>(`[data-testid="${id}"]`);

function click(el: Element | null | undefined) {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
}

/** Let PushedPage's two-frame push start painting. */
/** Pass 1: a ring meter opens in place; its last row pushes the detail page. */
function openMeter(id: "macros" | "micros", host: ParentNode = document.body): HTMLButtonElement {
  click(host.querySelector<HTMLButtonElement>(`[data-testid="charts-card-${id}-toggle"]`));
  return host.querySelector<HTMLButtonElement>(`[data-testid="charts-card-${id}-details"]`)!;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}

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

describe("the unified Charts page", () => {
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

  it("shows the Macros and Micros ring meters with honest empty captions", () => {
    const host = mountCharts();
    const macros = host.querySelector<HTMLElement>('[data-testid="charts-card-macros"]')!;
    const micros = host.querySelector<HTMLElement>('[data-testid="charts-card-micros"]')!;
    expect(macros).not.toBeNull();
    expect(micros).not.toBeNull();
    for (const meter of [macros, micros]) {
      expect(meter.classList.contains("ring-meter")).toBe(true);
      expect(meter.getAttribute("data-open")).toBe("false");
      const toggle = meter.querySelector<HTMLButtonElement>(".ring-meter-head")!;
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(meter.querySelectorAll(".ring-meter-tick")).toHaveLength(48);
    }
    // Nothing logged: both meters say so, never invent a number.
    expect(text(macros.querySelector(".ring-meter-closed .ring-meter-sub"))).toBe("Log food to see macros");
    expect(text(micros.querySelector(".ring-meter-closed .ring-meter-sub"))).toBe("Log food to see vitamins");
    // Every tick is empty track.
    expect(macros.querySelectorAll('.ring-meter-tick[data-owner="part"]')).toHaveLength(0);
    expect(micros.querySelectorAll('.ring-meter-tick[data-owner="part"]')).toHaveLength(0);
  });

  it("opens a meter in place: ring, centre and breakdown, and closes again", () => {
    seedLoggedDay();
    const host = mountCharts();
    const macros = host.querySelector<HTMLElement>('[data-testid="charts-card-macros"]')!;
    const toggle = macros.querySelector<HTMLButtonElement>(".ring-meter-head")!;
    click(toggle);
    expect(macros.getAttribute("data-open")).toBe("true");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(macros.querySelectorAll(".ring-meter-row")).toHaveLength(3);
    // Picking a row highlights its ticks and dims the rest.
    click(macros.querySelector<HTMLButtonElement>('[data-testid="charts-card-macros-row-protein"]'));
    expect(macros.getAttribute("data-picked")).toBe("true");
    click(toggle);
    expect(macros.getAttribute("data-open")).toBe("false");
    expect(macros.getAttribute("data-picked")).toBeNull();
  });

  it("shows the Calories, Weight and Sleep trend cards below the rings", () => {
    const host = mountCharts();
    const rings = host.querySelector(".chart-bento-grid--today")!;
    const trends = host.querySelectorAll(".phone-trend-charts .chart-bento-grid")[1];
    expect(rings).not.toBeNull();
    // The rings sit above the range row, the trend cards under it.
    expect(rings.compareDocumentPosition(host.querySelector('[aria-label="Charts range"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const calories = trends.querySelector<HTMLButtonElement>('.chart-bento-card[data-metric="calories"]')!;
    expect(calories).not.toBeNull();
    expect(calories.classList.contains("chart-bento-card--wide")).toBe(true);

    const weight = byTestId<HTMLButtonElement>("charts-card-weight", host)!;
    expect(text(weight.querySelector(".chart-bento-foot-target"))).toBe("No weigh-ins yet");
    expect(text(weight.querySelector(".chart-bento-val"))).toBe("—");

    const sleep = byTestId<HTMLButtonElement>("charts-card-sleep", host)!;
    // Apple Health is not connected in the test environment: the card says so.
    expect(text(sleep.querySelector(".chart-bento-foot-target"))).toBe("Connect Apple Health to see sleep");
    expect(text(sleep.querySelector(".chart-bento-val"))).toBe("—");
  });
});

describe("the Charts cards' detail pages", () => {
  it("the Macros card pushes the old Summary tab, and Back returns focus to the card", async () => {
    seedLoggedDay();
    const host = mountCharts();
    const macrosCard = openMeter("macros", host);

    click(macrosCard);
    await settle();
    const page = byTestId("macros-detail-page")!;
    expect(page).not.toBeNull();
    expect(page.getAttribute("role")).toBe("dialog");
    expect(page.getAttribute("aria-modal")).toBe("true");
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Macros");
    // What the old Summary tab showed, unchanged.
    expect(byTestId("macro-totals", page!)).not.toBeNull();
    expect(byTestId("macro-chart", page!)).not.toBeNull();
    expect(text(page.querySelector('[data-testid="macro-energy"]'))).toBe("500");

    click(page.querySelector(".chart-detail-back"));
    // The pop plays out before the page unmounts.
    expect(byTestId("macros-detail-page")).not.toBeNull();
    endPop();
    expect(byTestId("macros-detail-page")).toBeNull();
    // Focus (and with it the place to resume) returns to the card that opened it.
    expect(document.activeElement).toBe(macrosCard);
  });

  it("the Micros card pushes the old Vitamins tab: reference bar, table, drill-down and 7-day check", async () => {
    const host = mountCharts();
    click(openMeter("micros", host));
    await settle();
    const page = byTestId("micros-detail-page")!;
    expect(page).not.toBeNull();
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Micros");

    // The reference bar with the active table and the Edit button.
    expect(text(byTestId("active-reference-table", page!))).toMatch(/\S/);
    const edit = Array.from(page.querySelectorAll<HTMLButtonElement>(".mike-stats-ref-bar button"))
      .find((b) => text(b) === "Edit")!;
    expect(edit).not.toBeNull();

    // Nothing logged: the honest empty notice, the table, and the 7-day check.
    expect(text(page)).toContain("Add food to see your vitamins and minerals.");
    expect(byTestId("nutrient-table", page!)).not.toBeNull();
    expect(byTestId("weekly-supplement-progress", page!)).not.toBeNull();

    // Edit slides ReferenceSettings in over the list; Back returns to it.
    click(edit);
    await settle();
    const reference = byTestId("reference-settings")!;
    expect(reference).not.toBeNull();
    const back = Array.from(reference.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => text(b) === "Back")!;
    click(back);
    await settle();
    expect(byTestId("reference-settings")).toBeNull();
    expect(byTestId("nutrient-table", byTestId("micros-detail-page")!)).not.toBeNull();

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

  it("the Calories card pushes its chart detail page", async () => {
    const host = mountCharts();
    click(host.querySelector<HTMLButtonElement>('.chart-bento-card[data-metric="calories"]'));
    await settle();
    const page = byTestId("chart-detail-page")!;
    expect(page).not.toBeNull();
    expect(page.getAttribute("data-metric")).toBe("calories");
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Calories");
  });

  it("the Weight card pushes the weight trend with a Log weight action", async () => {
    window.localStorage.setItem("bloom:weight-log:v1", JSON.stringify([
      { id: "w1", date: todayKey(), kg: 74.5, recordedAt: `${todayKey()}T08:00:00.000Z` },
    ]));
    const host = mountCharts();
    const weightCard = byTestId<HTMLButtonElement>("charts-card-weight", host)!;
    expect(text(weightCard.querySelector(".chart-bento-val"))).toMatch(/74\.5|164/);

    click(weightCard);
    await settle();
    const page = byTestId("weight-detail-page")!;
    expect(page).not.toBeNull();
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Weight");
    const trend = page.querySelector(".mike-trend")!;
    expect(trend.getAttribute("aria-label")).toBe("Weight trend");
    expect(trend.querySelector(".mike-trend__plot")).not.toBeNull();

    // The Log weight action opens the full log page over it.
    const logButton = Array.from(page.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => text(b) === "Log weight")!;
    click(logButton);
    await settle();
    const log = byTestId("weight-log-screen")!;
    expect(log).not.toBeNull();
    click(byTestId("weight-log-back", log!));
    endPop();
    expect(byTestId("weight-log-screen")).toBeNull();
    expect(byTestId("weight-detail-page")).not.toBeNull();
  });

  it("shows a quiet Log weight + line under No weigh-ins yet that opens the Weight log", async () => {
    const host = mountCharts();
    const line = byTestId<HTMLButtonElement>("charts-weight-log-line", host)!;
    expect(line).not.toBeNull();
    expect(text(line)).toBe("Log weight +");
    // A sibling of the card button, never nested in it, and not a pill/capsule.
    expect(byTestId("charts-card-weight", host)!.contains(line)).toBe(false);
    expect(line.className).toBe("chart-bento-quiet-link");

    click(line);
    await settle();
    expect(byTestId("weight-log-screen")).not.toBeNull();
    // The card itself still opens the Weight page.
    click(byTestId("weight-log-back", byTestId("weight-log-screen")!));
    endPop();
    click(byTestId("charts-card-weight", host));
    await settle();
    expect(byTestId("weight-detail-page")).not.toBeNull();
  });

  it("hides the Log weight + line once there is a weigh-in", () => {
    window.localStorage.setItem("bloom:weight-log:v1", JSON.stringify([
      { id: "w1", date: todayKey(), kg: 74.5, recordedAt: `${todayKey()}T08:00:00.000Z` },
    ]));
    const host = mountCharts();
    expect(byTestId("charts-weight-log-line", host)).toBeNull();
  });

  it("the Sleep card pushes the Sleep page", async () => {
    const host = mountCharts();
    click(byTestId<HTMLButtonElement>("charts-card-sleep", host));
    await settle();
    const page = byTestId("sleep-analysis-page")!;
    expect(page).not.toBeNull();
    // Not connected in the test environment: the honest connect state.
    expect(byTestId("sa-not-connected", page!)).not.toBeNull();
  });

  it("Escape closes the open detail page and returns focus to its card", async () => {
    const host = mountCharts();
    const microsCard = openMeter("micros", host);
    click(microsCard);
    await settle();
    expect(byTestId("micros-detail-page")).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(byTestId("micros-detail-page")).not.toBeNull();
    endPop();
    expect(byTestId("micros-detail-page")).toBeNull();
    expect(document.activeElement).toBe(microsCard);
  });

  it("Micros -> Edit -> Back -> Back keeps the underlying .scroll-viewport scroll position", async () => {
    // The Charts page sits inside the shell's .scroll-viewport (as AppShell
    // renders it); the Micros detail page is portalled above it. Opening the
    // portalled Edit screen must not zero the page living underneath.
    const host = mount(withProviders(createElement(
      "div",
      { className: "scroll-viewport" },
      createElement(NutrientsScreen),
    )));
    const viewport = host.querySelector<HTMLElement>(".scroll-viewport")!;
    viewport.scrollTop = 180;
    expect(viewport.scrollTop).toBe(180);

    // Open the Micros detail page over the Charts page.
    click(openMeter("micros", host));
    await settle();
    const page = byTestId("micros-detail-page")!;
    expect(page).not.toBeNull();

    // Edit slides ReferenceSettings in (portalled above the scroll page).
    const edit = Array.from(page.querySelectorAll<HTMLButtonElement>(".mike-stats-ref-bar button"))
      .find((b) => text(b) === "Edit")!;
    click(edit);
    await settle();
    expect(byTestId("reference-settings")).not.toBeNull();
    // The critical regression: the underlying page keeps its scroll position.
    expect(viewport.scrollTop).toBe(180);

    // Back out of ReferenceSettings, then out of Micros: the position survives.
    const reference = byTestId("reference-settings")!;
    const back = Array.from(reference.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => text(b) === "Back")!;
    click(back);
    await settle();
    expect(byTestId("reference-settings")).toBeNull();
    click(byTestId("micros-detail-page")!.querySelector(".chart-detail-back"));
    endPop();
    expect(byTestId("micros-detail-page")).toBeNull();
    expect(viewport.scrollTop).toBe(180);
  });

  it("fills the rings and captions from a logged day", async () => {
    seedLoggedDay();
    const host = mountCharts();
    const macros = host.querySelector<HTMLElement>('[data-testid="charts-card-macros"]')!;
    const micros = host.querySelector<HTMLElement>('[data-testid="charts-card-micros"]')!;
    expect(text(macros.querySelector(".ring-meter-closed .ring-meter-sub"))).toMatch(/^500/);
    expect(macros.querySelectorAll('.ring-meter-tick[data-owner="part"]').length).toBeGreaterThan(0);
    expect(text(micros.querySelector(".ring-meter-closed .ring-meter-sub"))).toMatch(/^1 of 28 covered$/);
    expect(micros.querySelectorAll('.ring-meter-tick[data-owner="part"]').length).toBeGreaterThan(0);
  });
});
