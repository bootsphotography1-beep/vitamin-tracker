import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackingStreaks } from "../src/components/TrackingStreaks";
import { RoutePreviewContext } from "../src/components/motion/RouteBlend";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { defaultState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import { addDays, todayKey } from "../src/lib/dates";

let cleanup: (() => void) | undefined;

function entry(id: string, date = todayKey()): DiaryEntry {
  return { id, date, foodId: "apple", grams: 100, name: "Apple", meal: "breakfast", addedAt: Date.now() };
}

function mount(preview = false) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let state: ReturnType<typeof useAppState> | undefined;
  function Harness() {
    state = useAppState();
    return <TrackingStreaks />;
  }
  act(() => root.render(<AppStateProvider><RoutePreviewContext.Provider value={preview}><Harness /></RoutePreviewContext.Provider></AppStateProvider>));
  cleanup = () => { act(() => root.unmount()); container.remove(); };
  return { container, dispatch: state!.dispatch };
}

const modal = () => document.querySelector<HTMLElement>('[data-testid="streak-commitment-modal"]');
function close() {
  act(() => document.querySelector<HTMLButtonElement>('[data-testid="streak-commit-btn"]')?.click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("streak commitment", () => {
  it("opens on new streak growth once per local day and stays closed after Undo and reload", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...defaultState(), diary: [entry("yesterday", addDays(todayKey(), -1))],
    }));
    const { dispatch } = mount();
    act(() => dispatch({ type: "saveEntry", entry: entry("today") }));
    expect(modal()?.querySelector('[data-testid="streak-commit-count"]')?.textContent).toBe("2");
    expect(window.localStorage.getItem("mike:streak-committed-date:v1")).toBe(todayKey());
    close();
    act(() => dispatch({ type: "saveEntry", entry: entry("backfill", addDays(todayKey(), -2)) }));
    expect(modal()).toBeNull();
    act(() => dispatch({ type: "undoLastLog" }));
    expect(modal()).toBeNull();
    cleanup?.();
    mount();
    expect(modal()).toBeNull();
  });

  it("does not auto-open for samples or from a swipe preview", () => {
    const { dispatch } = mount(true);
    act(() => dispatch({ type: "saveEntry", entry: entry("demo-preview") }));
    expect(modal()).toBeNull();
    act(() => dispatch({ type: "saveEntry", entry: entry("real-preview") }));
    expect(modal()).toBeNull();
    expect(window.localStorage.getItem("mike:streak-committed-date:v1")).toBeNull();
  });

  it("allows manual inspection, keeps keyboard focus inside, and restores it on Escape", () => {
    const { container } = mount();
    const trigger = container.querySelector<HTMLButtonElement>(".mike-streaks-hero-trigger")!;
    trigger.focus();
    act(() => trigger.click());
    expect(document.activeElement).toBe(modal());
    act(() => modal()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })));
    expect(document.activeElement?.getAttribute("data-testid")).toBe("streak-commit-btn");
    act(() => modal()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(modal()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
