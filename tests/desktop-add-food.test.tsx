import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { DesktopAddFood } from "../src/components/desktop/DesktopAddFood";

let host: HTMLDivElement;
let root: Root;

function Harness() {
  const { dispatch } = useAppState();
  useEffect(() => { dispatch({ type: "openSearch" }); }, [dispatch]);
  return <DesktopAddFood open onClose={() => {}} />;
}

const OATS = "usda-173904";

function QuickLogHarness() {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({
      type: "saveEntry",
      entry: { id: "e1", date: "2026-11-15", foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "lunch", addedAt: 1 },
    });
    dispatch({ type: "openQuickLog", meal: "breakfast" });
  }, [dispatch]);
  return <DesktopAddFood open onClose={() => {}} />;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.setAttribute("open", ""); });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DesktopAddFood", () => {
  it("uses one modal dialog, one mode menu that lists all six entry methods, and the five search tabs", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><Harness /></AppStateProvider>));
    expect(host.querySelector('dialog[aria-labelledby="desktop-add-title"][open]')).not.toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="desktop-add-mode-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger!.textContent).toBe("Search");
    expect(host.querySelectorAll('[data-testid="desktop-add-mode-trigger"]')).toHaveLength(1);
    await act(async () => trigger!.click());
    const items = [...host.querySelectorAll('[role="menu"][aria-label="Add food method"] [role="menuitemradio"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Search", "Barcode", "Photo", "Voice", "Quick log", "Custom"]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false", "false"]);
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["Results", "Recent", "Saved portions", "Mine", "Custom meals"]);
    expect(host.querySelector('[role="complementary"][aria-label="Portion details"]')).not.toBeNull();
  });

  it("Quick log mode renders Variant A: context pill, search door with scan, chips, no bar until a food is picked", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><QuickLogHarness /></AppStateProvider>));
    const panel = host.querySelector(".desktop-add-mode-panel")!;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('[data-testid="ql-context-pill"]')!.textContent).toContain("Breakfast");
    expect(panel.querySelector('button[aria-label="Scan barcode"]')).not.toBeNull();
    expect(panel.textContent).toContain("Search foods, brands, recipes");
    expect([...panel.querySelectorAll('[aria-label="Filter list"] button')].map((chip) => chip.textContent)).toEqual(["All", "Favourites", "Meals"]);
    // The old duplicate CTA and the old tabs are gone, and nothing is committable yet.
    expect(panel.textContent).not.toContain("Search foods ·");
    expect(panel.querySelector('[role="tablist"]')).toBeNull();
    expect(panel.querySelector('[data-testid="quick-log-commit"]')).toBeNull();

    const add = panel.querySelector<HTMLButtonElement>('button[aria-label="Add Rolled oats, dry"]');
    expect(add).not.toBeNull();
    await act(async () => add!.click());
    const commit = panel.querySelector('[data-testid="quick-log-commit"]');
    expect(commit?.textContent).toBe("Log 1 food");
    await act(async () => panel.querySelector<HTMLButtonElement>('button[aria-label="Remove Rolled oats, dry"]')!.click());
    expect(panel.querySelector('[data-testid="quick-log-commit"]')).toBeNull();
  });
});
