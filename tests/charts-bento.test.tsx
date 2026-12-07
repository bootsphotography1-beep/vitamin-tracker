import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { CHART_METRIC_TITLE, WHY_IT_MATTERS } from "../src/lib/chartInsights";
import type { DashboardInsightDay, DashboardInsights as InsightsModel } from "../src/lib/dashboardInsights";
import type { buildDiaryHistory } from "../src/lib/nutrition";
import type { NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import type { MacroTargets } from "../src/lib/chartInsights";
import { dayNumber, keyFromDay } from "../src/components/charts/trendChartModel";

/* The phone Charts bento and its detail page (round 10 E, AC15–AC17).
 *
 *  Pinned here:
 *   - one shared range row drives all five cards;
 *   - every card is a real button that pushes ChartDetailPage inside PushedPage;
 *   - the detail page starts on the shared range and has its own range row;
 *   - it shows "What this means", the verbatim "Why it matters", and the
 *     existing 3/7/14/30-day change table below both;
 *   - Back and Escape leave through PushedPage's pop, never an instant unmount;
 *   - sparse data says so and never invents a change. */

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
afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

const END = "2026-12-07";
const END_DAY = dayNumber(END);
const dateKey = (age: number) => keyFromDay(END_DAY - age);

/** One diary day for the history: complete energy and macros unless a field is null. */
function historyDay(date: string, kcal: number | null, protein: number | null, carbs: number | null, fat: number | null) {
  const total = (id: NutrientId, sum: number | null): NutrientTotal =>
    ({ id, label: id, unit: "", sum, complete: sum !== null }) as NutrientTotal;
  return {
    energy: total("energy", kcal),
    protein: total("protein", protein),
    carbohydrates: total("carbohydrates", carbs),
    totalFat: total("totalFat", fat),
  } as unknown as Record<NutrientId, NutrientTotal>;
}

/** `count` logged days ending on END. `f(age)` gives the day's numbers; a null
 *  field makes that macro partial for the day. */
function history(count: number, f: (age: number) => [number | null, number | null, number | null, number | null]) {
  const out = new Map<string, Record<NutrientId, NutrientTotal>>();
  for (let age = count - 1; age >= 0; age -= 1) {
    const [kcal, protein, carbs, fat] = f(age);
    out.set(dateKey(age), historyDay(dateKey(age), kcal, protein, carbs, fat));
  }
  return out as unknown as ReturnType<typeof buildDiaryHistory>;
}

/** Seven quiet days ending on END; the history carries the data. */
function quietModel(): InsightsModel {
  const day = (age: number): DashboardInsightDay => ({
    dateKey: dateKey(age), energy: null, protein: null, carbs: null, fat: null, hasEntries: false,
    energyComplete: false, proteinComplete: false, carbsComplete: false, fatComplete: false,
  });
  const days = Array.from({ length: 7 }, (_, i) => day(6 - i));
  return { days, selectedDay: days[6] };
}

const steady = () => [1842, 92, 214, 63] as const;

function mountBento(options: { history?: ReturnType<typeof buildDiaryHistory>; macroTargets?: MacroTargets | null; targetKcal?: number } = {}) {
  const onNavigateNutrients = vi.fn();
  const onNavigatePreferences = vi.fn();
  const host = mount(createElement(DashboardInsights, {
    model: quietModel(), history: options.history ?? history(120, steady), targetKcal: options.targetKcal ?? 2100,
    weightText: "—", macroTargets: options.macroTargets ?? null, onNavigateNutrients, onNavigatePreferences,
  }));
  return { host, onNavigateNutrients, onNavigatePreferences };
}

const cards = (host: Element) => Array.from(host.querySelectorAll<HTMLButtonElement>(".chart-bento-card"));
const card = (host: Element, metric: string) => host.querySelector<HTMLButtonElement>(`.chart-bento-card[data-metric="${metric}"]`)!;
const rangeRow = (host: Element) => host.querySelector('[aria-label="Charts range"]')!;
const rangeButton = (row: Element, id: string) =>
  Array.from(row.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.firstChild?.textContent === id)!;
const pressed = (row: Element | null) =>
  row ? Array.from(row.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')).map((button) => button.firstChild?.textContent) : [];
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

const detail = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-page"] [data-testid="chart-detail-page"]');
const pushedScreen = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-page-screen"]');
const detailRangeRow = () => detail()?.querySelector(".mike-trend__range") ?? null;

/** Let PushedPage's two-frame push start painting. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}
function endPop() {
  const el = pushedScreen();
  expect(el).not.toBeNull();
  act(() => {
    const event = new Event("transitionend", { bubbles: true });
    Object.assign(event, { propertyName: "transform" });
    el!.dispatchEvent(event);
  });
}
function click(el: Element) {
  act(() => (el as HTMLElement).click());
}

describe("the Charts bento", () => {
  it("is one shared range row and five cards: Calories wide, then four half-width cards", () => {
    const { host } = mountBento();
    const row = rangeRow(host);
    expect(row.getAttribute("role")).toBe("group");
    expect(Array.from(row.querySelectorAll("button")).map((button) => button.firstChild?.textContent)).toEqual(["1W", "1M", "3M", "6M", "1Y", "All"]);
    expect(cards(host).map((c) => c.getAttribute("data-metric"))).toEqual(["calories", "protein", "carbs", "fat", "balance"]);
    expect(card(host, "calories").classList.contains("chart-bento-card--wide")).toBe(true);
    for (const metric of ["protein", "carbs", "fat", "balance"]) expect(card(host, metric).classList.contains("chart-bento-card--wide")).toBe(false);
    // Every card is a real button with an accessible name and a description of where it leads.
    for (const c of cards(host)) {
      expect(c.tagName).toBe("BUTTON");
      expect(c.getAttribute("type")).toBe("button");
      expect(c.getAttribute("aria-haspopup")).toBe("dialog");
      expect(text(c)).toContain("Opens details.");
    }
  });

  it("starts on 1M and draws every card from that range", () => {
    const { host } = mountBento();
    expect(pressed(rangeRow(host))).toEqual(["1M"]);
    expect(cards(host).map((c) => c.getAttribute("data-range"))).toEqual(["1M", "1M", "1M", "1M", "1M"]);
    expect(text(card(host, "calories").querySelector(".chart-bento-val"))).toBe("1,842kcal avg");
    expect(text(card(host, "protein").querySelector(".chart-bento-val"))).toBe("92g avg");
    expect(text(card(host, "carbs").querySelector(".chart-bento-val"))).toBe("214g avg");
    expect(text(card(host, "fat").querySelector(".chart-bento-val"))).toBe("63g avg");
  });

  it("the shared range row drives all five cards", () => {
    const { host } = mountBento({
      // The last thirty days at the new numbers, the ninety before them at the old ones.
      history: history(120, (age) => (age < 30 ? [2000, 120, 260, 80] : [1500, 60, 150, 40])),
    });
    click(rangeButton(rangeRow(host), "1W"));
    expect(pressed(rangeRow(host))).toEqual(["1W"]);
    expect(cards(host).map((c) => c.getAttribute("data-range"))).toEqual(["1W", "1W", "1W", "1W", "1W"]);
    const values = () => cards(host).map((c) => text(c.querySelector(".chart-bento-val")));
    const week = values();
    expect(week.slice(0, 4)).toEqual(["2,000kcal avg", "120g avg", "260g avg", "80g avg"]);
    expect(week[4]).toMatch(/^\d+ · \d+ · \d+%$/);

    click(rangeButton(rangeRow(host), "3M"));
    expect(pressed(rangeRow(host))).toEqual(["3M"]);
    expect(cards(host).map((c) => c.getAttribute("data-range"))).toEqual(["3M", "3M", "3M", "3M", "3M"]);
    // Ninety days: thirty at the new numbers and sixty at the old ones.
    const quarter = values();
    // (30 × 2,000 + 60 × 1,500) / 90 = 1,667 kcal; the macros average the same way.
    expect(quarter.slice(0, 4)).toEqual(["1,667kcal avg", "80g avg", "187g avg", "53g avg"]);
    expect(quarter[4]).toMatch(/^\d+ · \d+ · \d+%$/);
    expect(quarter.slice(0, 4)).not.toEqual(week.slice(0, 4));
  });

  it("hides the charts from the desktop layout and keeps the desktop cards working", () => {
    const { host, onNavigateNutrients, onNavigatePreferences } = mountBento();
    const desktop = host.querySelectorAll<HTMLButtonElement>(".mike-insight-card");
    expect(desktop).toHaveLength(2);
    click(desktop[0]);
    click(desktop[1]);
    expect(onNavigateNutrients).toHaveBeenCalledOnce();
    expect(onNavigatePreferences).toHaveBeenCalledOnce();
    expect(detail()).toBeNull();
  });

  it("offers a range only when some series is long enough, and explains the rest", () => {
    const { host } = mountBento({ history: history(10, steady) });
    const row = rangeRow(host);
    const month = rangeButton(row, "1M");
    expect(month.getAttribute("aria-disabled")).toBe("true");
    expect(text(month)).toContain("1 month unavailable. Only 10 days logged");
    expect(pressed(row)).toEqual(["All"]);
    expect(rangeButton(row, "All").hasAttribute("aria-disabled")).toBe(false);
    click(month);
    expect(text(host.querySelector('[role="status"].chart-bento-notice'))).toBe("Only 10 days logged");
    expect(pressed(row)).toEqual(["All"]);
  });

  it("shows the goal, the targets or the share of calories, and the change", () => {
    const withTargets = mountBento({ macroTargets: { protein: 80, carbohydrates: 250, totalFat: 70 } });
    expect(text(card(withTargets.host, "calories").querySelector(".chart-bento-foot-target"))).toBe("Goal 2,100 kcal · 88%");
    expect(text(card(withTargets.host, "protein").querySelector(".chart-bento-foot-target"))).toBe("Target 80 g");
    expect(text(card(withTargets.host, "carbs").querySelector(".chart-bento-foot-target"))).toBe("Target 250 g");
    expect(text(card(withTargets.host, "fat").querySelector(".chart-bento-foot-target"))).toBe("Target 70 g");
    act(() => mounted!.root.unmount());
    mounted = undefined;
    document.body.innerHTML = "";

    const plain = mountBento();
    // 92 g × 4 = 368 kcal of 1,791 macro kcal (214 g × 4 and 63 g × 9 make up the rest).
    expect(text(card(plain.host, "protein").querySelector(".chart-bento-foot-target"))).toBe(`${Math.round((368 / 1791) * 100)}% of kcal`);
    expect(text(card(plain.host, "calories").querySelector(".chart-bento-foot-target"))).toBe("Goal 2,100 kcal · 88%");
    expect(text(card(plain.host, "balance").querySelector(".chart-bento-foot-target"))).toBe("Protein · carbs · fat");
  });

  it("reads the change against the prior period, or says steady", () => {
    const { host } = mountBento({
      history: history(90, (age) => (age < 30 ? [1842, 92, 214, 63] : [2000, 92, 214, 63])),
    });
    const change = (metric: string) => text(card(host, metric).querySelector(".chart-bento-change"));
    expect(change("calories")).toBe("▼ 8% vs prior month");
    expect(card(host, "calories").querySelector(".chart-bento-change")?.classList.contains("is-down")).toBe(true);
    expect(change("protein")).toBe("– steady");
    // The balance card has no single number to move, so it carries no arrow.
    expect(card(host, "balance").querySelector(".chart-bento-change")?.textContent).toBe("");
  });
});

describe("a card opens its detail page in PushedPage", () => {
  it("pushes ChartDetailPage, with the existing TrendChart, onto the body", async () => {
    const { host } = mountBento();
    expect(detail()).toBeNull();
    click(card(host, "calories"));
    await settle();
    const page = detail()!;
    expect(page).not.toBeNull();
    expect(pushedScreen()?.contains(page)).toBe(true);
    expect(page.getAttribute("role")).toBe("dialog");
    expect(page.getAttribute("aria-modal")).toBe("true");
    expect(page.getAttribute("data-metric")).toBe("calories");
    expect(text(page.querySelector(".chart-detail-title"))).toBe("Calories");
    const trend = page.querySelector(".mike-trend")!;
    expect(trend.getAttribute("aria-label")).toBe("Calories trend");
    expect(trend.querySelector(".mike-trend__plot")).not.toBeNull();
    expect(trend.querySelector(".mike-trend__target")).not.toBeNull();
  });

  it("opens every card on its own metric", async () => {
    for (const metric of ["calories", "protein", "carbs", "fat", "balance"] as const) {
      const { host } = mountBento();
      click(card(host, metric));
      await settle();
      expect(detail()?.getAttribute("data-metric")).toBe(metric);
      expect(text(detail()?.querySelector(".chart-detail-title"))).toBe(CHART_METRIC_TITLE[metric]);
      act(() => mounted!.root.unmount());
      mounted = undefined;
      document.body.innerHTML = "";
    }
  });

  it("starts the detail page's own range row on the shared range", async () => {
    const { host } = mountBento();
    click(rangeButton(rangeRow(host), "3M"));
    click(card(host, "protein"));
    await settle();
    expect(pressed(detailRangeRow())).toEqual(["3M"]);
    expect(text(detail()?.querySelector(".chart-detail-caption"))).toBe("Average · Sep 9 – Dec 7, 2026");

    // Its row is its own: changing it does not move the shared one.
    click(detailRangeRow()!.querySelectorAll(".mike-trend__range-btn")[0]);
    expect(pressed(detailRangeRow())).toEqual(["1W"]);
    expect(pressed(rangeRow(host))).toEqual(["3M"]);
    expect(text(detail()?.querySelector(".chart-detail-caption"))).toBe("Average · Dec 1 – Dec 7, 2026");
  });

  it("shows the big average, its unit and the change against the prior period", async () => {
    const { host } = mountBento({
      history: history(90, (age) => (age < 30 ? [1842, 92, 214, 63] : [1700, 80, 200, 60])),
    });
    click(card(host, "protein"));
    await settle();
    expect(text(detail()?.querySelector(".chart-detail-big"))).toBe("92");
    expect(text(detail()?.querySelector(".chart-detail-unit"))).toBe("g a day");
    expect(text(detail()?.querySelector(".chart-detail-change"))).toBe("▲ 15% vs prior month");
  });

  it("shows 'What this means' with the three rows", async () => {
    const { host } = mountBento({ macroTargets: { protein: 80, carbohydrates: 250, totalFat: 70 } });
    click(card(host, "protein"));
    await settle();
    const page = detail()!;
    expect(text(page.querySelector("#chart-detail-means"))).toBe("What this means");
    const rows = Array.from(page.querySelectorAll(".chart-detail-row"));
    expect(rows).toHaveLength(3);
    expect(text(rows[0])).toBe("115% of your 80 g targetYou hit it on 30 of 30 logged days.");
    expect(text(rows[1])).toMatch(/^Steady vs the prior month/);
    expect(text(rows[2])).toMatch(/^Best day: .* · 92 g/);
    expect(text(rows[2])).toMatch(/Lowest: .* · 92 g/);
  });

  it("shows the verbatim 'Why it matters' copy for each metric", async () => {
    for (const metric of ["calories", "protein", "carbs", "fat", "balance"] as const) {
      const { host } = mountBento();
      click(card(host, metric));
      await settle();
      const page = detail()!;
      expect(text(page.querySelector("#chart-detail-why"))).toBe("Why it matters");
      expect(text(page.querySelector(".chart-detail-why"))).toBe(WHY_IT_MATTERS[metric]);
      act(() => mounted!.root.unmount());
      mounted = undefined;
      document.body.innerHTML = "";
    }
  });

  it("puts the existing 3/7/14/30-day change table below both cards", async () => {
    const { host } = mountBento();
    click(card(host, "calories"));
    await settle();
    const page = detail()!;
    const periods = Array.from(page.querySelectorAll(".chart-detail-insights .mike-trend-insights__period")).map(text);
    expect(periods).toEqual(["3-day", "7-day", "14-day", "30-day"]);
    // The table is rendered once, below "Why it matters", which follows "What this means".
    expect(page.querySelectorAll(".mike-trend-insights")).toHaveLength(1);
    const means = page.querySelector("#chart-detail-means")!;
    const why = page.querySelector("#chart-detail-why")!;
    const table = page.querySelector(".chart-detail-insights")!;
    expect(means.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(why.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(table.querySelector(".mike-trend-insights__subtitle")?.textContent).toBe("Calories changes");
  });

  it("charts the balance as three share series, each with its change table", async () => {
    const { host } = mountBento();
    click(card(host, "balance"));
    await settle();
    const page = detail()!;
    expect(text(page.querySelector(".chart-detail-big"))).toMatch(/^\d+ · \d+ · \d+$/);
    expect(text(page.querySelector(".chart-detail-unit"))).toBe("P · C · F %");
    expect(Array.from(page.querySelectorAll(".chart-detail-chart .mike-trend")).map((el) => el.getAttribute("aria-label"))).toEqual([
      "Protein share trend", "Carbs share trend", "Fat share trend",
    ]);
    // One range row for the three of them.
    expect(page.querySelectorAll(".mike-trend__range")).toHaveLength(1);
    expect(page.querySelectorAll(".chart-detail-insights .mike-trend-insights")).toHaveLength(3);
  });
});

describe("closing the detail page", () => {
  it("Back plays PushedPage's pop, then unmounts and returns focus to the card", async () => {
    const { host } = mountBento();
    const target = card(host, "fat");
    click(target);
    await settle();
    expect(detail()).not.toBeNull();
    click(detail()!.querySelector(".chart-detail-back")!);
    // Still mounted: the 260 ms pop is playing, not an instant unmount.
    expect(detail()).not.toBeNull();
    expect(pushedScreen()!.style.transition).toContain("260ms");
    expect(pushedScreen()!.style.transform).toBe("translateX(100%)");
    endPop();
    expect(detail()).toBeNull();
    expect(pushedScreen()).toBeNull();
    expect(document.activeElement).toBe(target);
    // The next open starts from a fresh page.
    click(card(host, "carbs"));
    await settle();
    expect(detail()?.getAttribute("data-metric")).toBe("carbs");
  });

  it("Escape closes the same way", async () => {
    const { host } = mountBento();
    const target = card(host, "balance");
    click(target);
    await settle();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(pushedScreen()!.style.transition).toContain("260ms");
    endPop();
    expect(detail()).toBeNull();
    expect(document.activeElement).toBe(target);
  });

  it("stays mounted until the pop lands when the 320 ms backstop fires", async () => {
    const { host } = mountBento();
    click(card(host, "calories"));
    await settle();
    click(detail()!.querySelector(".chart-detail-back")!);
    expect(detail()).not.toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    expect(detail()).toBeNull();
  });
});

describe("sparse data stays honest in the bento", () => {
  it("shows the value it has and says a trend needs three days", () => {
    const { host } = mountBento({ history: history(1, () => [1900, 95, 220, 61]) });
    expect(text(card(host, "calories").querySelector(".chart-bento-val"))).toBe("1,900kcal avg");
    expect(text(card(host, "calories").querySelector(".chart-bento-change"))).toBe("1 day logged · trends need 3");
    for (const c of cards(host)) {
      expect(text(c)).not.toMatch(/[▲▼]/);
      expect(text(c)).toContain("1 day logged · trends need 3");
    }
  });

  it("says so with two days, and with nothing logged", () => {
    const two = mountBento({ history: history(2, steady) });
    expect(text(card(two.host, "protein").querySelector(".chart-bento-change"))).toBe("2 days logged · trends need 3");
    act(() => mounted!.root.unmount());
    mounted = undefined;
    document.body.innerHTML = "";

    const none = mountBento({ history: new Map() as unknown as ReturnType<typeof buildDiaryHistory> });
    for (const c of cards(none.host)) {
      expect(text(c.querySelector(".chart-bento-val"))).toBe("—");
      expect(text(c.querySelector(".chart-bento-change"))).toBe("No days logged yet · trends need 3");
    }
    expect(none.host.querySelectorAll(".chart-bento-bar")).toHaveLength(0);
  });

  it("leaves a partial macro day out of the count and the average", () => {
    const { host } = mountBento({
      history: history(4, (age) => (age === 0 ? [2200, 110, null, 70] : [1800, 90, 200, 60])),
    });
    // Today's carbs are partial: carbs has three days, the others four.
    expect(text(card(host, "carbs").querySelector(".chart-bento-val"))).toBe("200g avg");
    // Three logged days is enough for a value, but there is no earlier period to compare with.
    expect(text(card(host, "carbs").querySelector(".chart-bento-change"))).toBe("");
    expect(text(card(host, "protein").querySelector(".chart-bento-val"))).toBe("95g avg");
    // The split needs every macro, so the balance has three days too.
    expect(text(card(host, "balance").querySelector(".chart-bento-val"))).toMatch(/^\d+ · \d+ · \d+%$/);
    expect(host.querySelectorAll(".chart-bento-bar")).toHaveLength(3);
  });

  it("keeps the detail page honest too", async () => {
    const { host } = mountBento({ history: history(1, () => [1900, 95, 220, 61]) });
    click(card(host, "calories"));
    await settle();
    const page = detail()!;
    expect(text(page.querySelector(".chart-detail-change"))).toBe("1 day logged · trends need 3");
    expect(text(page.querySelector(".chart-detail-rows"))).toMatch(/No comparison yet\s*1 day logged · trends need 3/);
    expect(text(page.querySelector(".chart-detail-rows"))).not.toMatch(/[▲▼]/);
  });
});

describe("accessibility", () => {
  it("has no axe violations on the bento or the detail page (contrast is checked on the tokens)", async () => {
    const { host } = mountBento({ macroTargets: { protein: 80, carbohydrates: 250, totalFat: 70 } });
    const opts = { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };
    const bento = await axe.run(host.querySelector(".chart-bento")!, opts);
    expect(bento.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(" | ")}`)).toEqual([]);
    click(card(host, "protein"));
    await settle();
    const page = await axe.run(detail()!, opts);
    expect(page.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(" | ")}`)).toEqual([]);
  });
});
