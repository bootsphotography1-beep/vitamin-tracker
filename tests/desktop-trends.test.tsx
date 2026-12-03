import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DesktopTrends, DesktopTrendsContext } from "../src/components/desktop/DesktopTrends";

beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("desktop Trends", () => {
  it("renders grouped range data, filters, shared charts, and a linkable nutrient detail", async () => {
    const host = document.createElement("div"); const root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><><DesktopTrends /><DesktopTrendsContext /></></AppStateProvider>));
    expect(host.textContent).toContain("Vitamins");
    expect(host.textContent).toContain("Weight");
    expect(host.querySelectorAll(".mike-trend").length).toBeGreaterThan(0);
    const link = [...host.querySelectorAll("button")].find((button) => button.textContent === "Vitamin C");
    await act(async () => link?.click());
    expect(host.textContent).toContain("Today’s contributors");
    expect(host.textContent).toContain("About this target");
    await act(async () => root.unmount());
  });
});
