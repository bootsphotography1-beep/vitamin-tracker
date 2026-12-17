import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { WeightLogScreen } from "../src/components/WeightLogScreen";
import { AppStateProvider } from "../src/state/AppStateContext";
import { LEGACY_TODAY_LAYOUT_KEY } from "../src/lib/todayWidgets";

/* Owner, Dec 12: the Connect Apple Health (Sleep) and Log weight cards come off Today and move to Trends later.
 * The components stay in the code; Today just stops rendering them. */

let host: HTMLDivElement;
let root: Root;

async function mountToday() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<AppStateProvider><DiaryScreen /></AppStateProvider>));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Today no longer shows the Sleep and weight cards", () => {
  it("renders no Connect Apple Health, no Log weight +, and no side column; the summary card is full width", async () => {
    // A layout saved before this change still names the body section.
    localStorage.setItem(LEGACY_TODAY_LAYOUT_KEY, JSON.stringify({ order: ["week", "score", "body", "meals", "summary"], hidden: [] }));
    await mountToday();
    const text = host.textContent ?? "";
    expect(text).not.toContain("Connect Apple Health");
    expect(text).not.toContain("Log weight +");
    expect(host.querySelector('[data-testid="body-tiles-disconnected"]')).toBeNull();
    expect(host.querySelector('[data-testid="today-body-row"]')).toBeNull();
    expect(host.querySelector('[data-testid="score-bento-side"]')).toBeNull();
    const hero = host.querySelector('[data-testid="diary-nutrient-preview"]');
    expect(hero?.className).toContain("is-score-only");
    expect(hero?.querySelector(".mike-bento-score")).not.toBeNull();
  });

  it("the Today widget editor does not offer Sleep & weight", async () => {
    await mountToday();
    await act(async () => host.querySelector<HTMLElement>('[data-testid="today-edit-layout"]')!.click());
    expect(host.querySelector('[data-testid="widget-body"]')).toBeNull();
    expect(host.querySelector('[data-testid="widget-summary"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Sleep & weight");
    await act(async () => document.querySelector<HTMLElement>('[data-testid="today-edit-add"]')!.click());
    expect(document.querySelector('[data-testid="add-widget-item-body"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Sleep & weight");
  });

  it("keeps the components for Trends", () => {
    expect(typeof BodyTiles).toBe("function");
    expect(typeof WeightLogScreen).toBe("function");
  });
});
