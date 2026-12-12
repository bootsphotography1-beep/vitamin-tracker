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
  it("uses one modal dialog, one mode menu that lists all five entry methods, and the five search tabs", async () => {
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
    expect(items.map((item) => item.textContent)).toEqual(["Search", "Barcode", "Voice", "Quick log", "Custom"]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false"]);
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["Results", "Recent", "Saved portions", "Mine", "Custom meals"]);
    expect(host.querySelector('[role="complementary"][aria-label="Portion details"]')).not.toBeNull();
  });

  it("Quick log mode renders the v7 Log food layout: context pill, Barcode/Search/Quick Add tabs, picks rows, no commit until a food is added", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<AppStateProvider><QuickLogHarness /></AppStateProvider>));
    const panel = host.querySelector(".desktop-add-mode-panel")!;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('[data-testid="v7-log-food"]')).not.toBeNull();
    expect(panel.querySelector('[data-testid="ql-context-pill"]')!.getAttribute("aria-label")).toContain("Breakfast");
    expect([...panel.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim())).toEqual(["Barcode", "Search", "Quick Add"]);
    // The mobile bottom bar (search door + Log Foods) belongs to AddFoodSheet; desktop keeps its inline commit bar.
    expect(panel.querySelector('[data-testid="ql-search-door"]')).toBeNull();
    // The old Variant A pieces are gone, and nothing is committable yet.
    expect(panel.querySelector('button[aria-label="Scan barcode"]')).toBeNull();
    expect(panel.querySelector('[aria-label="Filter list"]')).toBeNull();
    expect(panel.querySelector('[data-testid="quick-log-commit"]')).toBeNull();

    const add = panel.querySelector<HTMLButtonElement>('button.v7-add[aria-label="Add Rolled oats, dry"]');
    expect(add).not.toBeNull();
    await act(async () => add!.click());
    const commit = panel.querySelector('[data-testid="quick-log-commit"]');
    expect(commit?.textContent).toBe("Log 1 food");
    await act(async () => panel.querySelector<HTMLButtonElement>('button.v7-add[aria-label="Remove Rolled oats, dry"]')!.click());
    expect(panel.querySelector('[data-testid="quick-log-commit"]')).toBeNull();
  });
});
