import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { BottomNav } from "../src/components/AppShell";
import { NAV_ADD_LABEL } from "../src/components/navItems";
import { QUICK_LOG_ENABLED, setQuickLogEnabled } from "../src/lib/mikeFeatures";
import { blobOffset } from "../src/components/LogMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  setQuickLogEnabled(QUICK_LOG_ENABLED);
});

function renderDock(): { plus: HTMLElement; state: () => AppState } {
  let app: AppState | undefined;
  function Harness() {
    app = useAppState().state;
    return createElement(BottomNav);
  }
  host = document.createElement("div");
  host.className = "phone-bottom";
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(AppStateProvider, null, createElement(Harness))));
  const plus = host.querySelector(`[aria-label='${NAV_ADD_LABEL}']`) as HTMLElement;
  return { plus, state: () => app! };
}

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function tap(el: Element) {
  act(() => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

const menu = () => document.querySelector("[data-testid='log-menu']");
const labels = () => [...document.querySelectorAll(".mlm-item .mlm-label")].map((el) => el.textContent);

describe("the log menu behind the +", () => {
  it("offers Mike's real logging actions in sentence case, Quick Log only behind its flag", async () => {
    setQuickLogEnabled(false);
    const { plus } = renderDock();
    expect(menu()).toBeNull();
    tap(plus);
    await settle();
    expect(menu()?.getAttribute("data-state")).toBe("open");
    expect(labels()).toEqual(["Search food", "Scan barcode", "Custom food"]);
    expect(document.querySelectorAll("[role='menuitem']")).toHaveLength(3);
    // The goo layer draws the + copy plus one blob per action.
    expect(document.querySelectorAll(".mlm-blob")).toHaveLength(4);
    expect(document.querySelector("#mlm-goo-filter feColorMatrix")).not.toBeNull();
  });

  it("adds Quick Log only while its flag is on", async () => {
    setQuickLogEnabled(true);
    const { plus } = renderDock();
    tap(plus);
    await settle();
    expect(labels()).toEqual(["Search food", "Scan barcode", "Custom food", "Quick Log"]);
  });

  it("Scan barcode opens search straight into the scanner", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-scan']")!);
    expect(state().search.open).toBe(true);
    expect(state().search.autoScan).toBe(true);
    expect(plus.getAttribute("aria-expanded")).toBe("false");
  });

  it("Custom food opens the custom food form", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-custom']")!);
    expect(state().customOpen).toBe(true);
    expect(state().search.open).toBe(false);
  });

  it("a tap on the scrim melts it back and leaves nothing open", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-scrim']")!);
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    expect(state().search.open).toBe(false);
    await settle(600);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus);
  });

  it("Escape closes it", async () => {
    const { plus } = renderDock();
    tap(plus);
    await settle();
    const layer = document.querySelector("[role='menu']")!;
    act(() => {
      layer.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(plus.getAttribute("aria-expanded")).toBe("false");
  });

  it("a second tap mid-melt pulls it back out instead of queueing", async () => {
    const { plus } = renderDock();
    tap(plus);
    await settle();
    tap(document.querySelector("[data-testid='log-menu-close']")!);
    expect(menu()?.getAttribute("data-state")).toBe("closing");
    tap(document.querySelector("[data-testid='log-menu-close']")!);
    expect(menu()?.getAttribute("data-state")).toBe("open");
    await settle(600);
    expect(menu()?.getAttribute("data-state")).toBe("open");
  });

  it("ignores taps on items while it melts back", async () => {
    const { plus, state } = renderDock();
    tap(plus);
    await settle();
    const search = document.querySelector("[data-testid='log-menu-search']")!;
    tap(document.querySelector("[data-testid='log-menu-scrim']")!);
    tap(search);
    expect(state().search.open).toBe(false);
  });

  it("stacks the blobs above the + at a steady step", () => {
    expect(blobOffset(0)).toBeGreaterThan(64);
    expect(blobOffset(1) - blobOffset(0)).toBe(blobOffset(2) - blobOffset(1));
  });
});
