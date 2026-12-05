import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTodaySummary } from "../src/components/desktop/DesktopTodaySummary";
import { DesktopTodayScoreCard } from "../src/components/desktop/DesktopTodayScore";
import { AppStateProvider } from "../src/state/AppStateContext";

beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("DesktopTodaySummary", () => {
  it("renders nutrient context and a keyboard-operable eaten/left toggle", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => { root.render(<AppStateProvider><DesktopTodaySummary /></AppStateProvider>); });
    expect(host.textContent).toContain("Today so far");
    expect(host.textContent).toContain("Micronutrients");
    const eaten = host.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    expect(eaten?.textContent).toBe("Eaten");
    const left = [...host.querySelectorAll("button")].find((button) => button.textContent === "Left");
    await act(async () => { left?.click(); });
    expect(left?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => root.unmount());
  });

  it("keeps no score ring in the panel: the ring lives in the main column's score card", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => { root.render(<AppStateProvider><DesktopTodaySummary /></AppStateProvider>); });
    expect(host.querySelector('[data-testid="score-stage"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it("the web score card is the phone's hero only: one ring, title, caption and bars, no calories block or swipe pages", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => { root.render(<AppStateProvider><DesktopTodayScoreCard /></AppStateProvider>); });
    expect(host.querySelectorAll('[data-testid="score-stage"]')).toHaveLength(1);
    expect(host.textContent).toContain("Micronutrient score");
    expect(host.textContent).toContain("Vitamins");
    expect(host.textContent).toContain("Minerals");
    expect(host.querySelector('[data-testid="calories-macros"]')).toBeNull();
    expect(host.querySelector('[data-testid="score-low"]')).toBeNull();
    expect(host.querySelector('[data-testid="score-page-mike"]')).toBeNull();
    await act(async () => root.unmount());
  });
});
