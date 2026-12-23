import { act, createElement, useEffect, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { AddFoodSheet } from "../src/components/AddFoodSheet";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { STORAGE_KEY } from "../src/lib/storage";

/* Log Food opened scrolled mid-list: the keyboard rose while the sheet was still sliding up, and the
 * "keep the focused field visible" pass measured the field far below the keyboard and scrolled to it. */

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(node); });
  mounted = { root, host };
  return host;
}
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const scroller = () => document.querySelector<HTMLElement>(".mike-add-sheet-scroll")!;
const field = () => document.querySelector<HTMLInputElement>("#food-search")!;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  delete (window as { __mikeKeyboardVisible?: boolean }).__mikeKeyboardVisible;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function Opener({ focusAfterRise }: { focusAfterRise: boolean }) {
  const { state, dispatch } = useAppState();
  const focusRef = useRef(focusAfterRise);
  useEffect(() => { dispatch({ type: "openDockSearch" }); }, [dispatch]);
  return <AddFoodSheet open={state.search.open} focusSearchRef={focusRef} />;
}

describe("the Log Food sheet opens at the top", () => {
  it("focuses the field only once the sheet has risen, without scrolling, and lands at scrollTop 0", async () => {
    const focus = vi.spyOn(HTMLInputElement.prototype, "focus");
    mount(createElement(AppStateProvider, null, createElement(Opener, { focusAfterRise: true })));
    await flush(0);
    expect(document.querySelector(".mike-add-sheet")!.className).toContain("is-entering");
    expect(focus).not.toHaveBeenCalled();
    // Something shoved the pane while the sheet was moving.
    scroller().scrollTop = 420;

    await flush(700);
    expect(document.querySelector(".mike-add-sheet")!.className).not.toContain("is-entering");
    expect(scroller().scrollTop).toBe(0);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(field());
  });

  it("does not focus the field for openings that did not ask for it", async () => {
    mount(createElement(AppStateProvider, null, createElement(Opener, { focusAfterRise: false })));
    await flush(700);
    expect(document.activeElement).not.toBe(field());
  });

  function openFromDock() {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    const host = mount(createElement(AuthProvider, null, createElement(App)));
    act(() => { host.querySelector<HTMLButtonElement>('[data-tour="log-plus"]')!.click(); });
    act(() => { document.querySelector<HTMLButtonElement>('[data-testid="log-menu-search"]')!.click(); });
  }

  it("in the native shell, the dock's Search food waits for the rise before focusing", async () => {
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    openFromDock();
    expect(document.activeElement).not.toBe(field());
    await flush(700);
    expect(document.activeElement).toBe(field());
    expect(scroller().scrollTop).toBe(0);
    vi.unstubAllGlobals();
  });

  it("a keyboard that reports while the sheet is still rising never scrolls the list", async () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, width: 390, offsetTop: 0 });
    const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    try {
      openFromDock();
      const pane = scroller();
      pane.style.overflowY = "auto";
      Object.defineProperty(pane, "scrollHeight", { configurable: true, value: 3000 });
      Object.defineProperty(pane, "clientHeight", { configurable: true, value: 500 });
      // Mid-rise: the field is still far below the screen.
      vi.spyOn(field(), "getBoundingClientRect").mockReturnValue({ top: 1400, bottom: 1448 } as DOMRect);
      const keyboardUp = () => act(() => {
        window.dispatchEvent(new CustomEvent("mike:keyboard", { detail: { visible: true } }));
      });
      expect(document.activeElement).toBe(field());
      keyboardUp();
      expect(pane.scrollTop).toBe(0);
      // Control: the same measurement on a landed sheet does move the pane, so the guard is what held it.
      document.querySelector(".mike-add-sheet")!.classList.remove("is-entering");
      keyboardUp();
      expect(pane.scrollTop).toBeGreaterThan(0);
    } finally {
      if (original) Object.defineProperty(window, "visualViewport", original);
      else delete (window as { visualViewport?: unknown }).visualViewport;
      vi.unstubAllGlobals();
    }
  });
});
