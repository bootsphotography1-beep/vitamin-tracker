import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackingStreaks } from "../src/components/TrackingStreaks";
import { RoutePreviewContext } from "../src/components/motion/RouteBlend";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { defaultState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import { addDays, todayKey } from "../src/lib/dates";
import { isStreakPopupsEnabled, setStreakPopupsEnabled, setStreaksVisible } from "../src/lib/streakPreferences";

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
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  setStreaksVisible(true);
  setStreakPopupsEnabled(true);
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("streak commitment", () => {
  it("opens on the first log that starts a streak (0 to 1) once per local day and stays closed after a removal and reload", () => {
    const { dispatch } = mount();
    act(() => dispatch({ type: "saveEntry", entry: entry("today") }));
    expect(modal()?.querySelector('[data-testid="streak-commit-count"]')?.textContent).toBe("1");
    expect(window.localStorage.getItem("mike:streak-committed-date:v1")).toBe(todayKey());
    close();
    act(() => dispatch({ type: "saveEntry", entry: entry("later") }));
    expect(modal()).toBeNull();
    act(() => dispatch({ type: "removeEntry", entryId: "later" }));
    expect(modal()).toBeNull();
    cleanup?.();
    mount();
    expect(modal()).toBeNull();
  });

  it("opens again for a new streak after an earlier one broke", () => {
    // An earlier day's commitment (the module also keeps an in-memory copy between tests).
    window.localStorage.setItem("mike:streak-committed-date:v1", "2000-01-01");
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...defaultState(), diary: [entry("old-1", addDays(todayKey(), -5)), entry("old-2", addDays(todayKey(), -4))],
    }));
    const { dispatch } = mount();
    act(() => dispatch({ type: "saveEntry", entry: entry("today") }));
    expect(modal()?.querySelector('[data-testid="streak-commit-count"]')?.textContent).toBe("1");
  });

  it("does not open on later days that extend the streak (1 to 2, 2 to 3)", () => {
    window.localStorage.setItem("mike:streak-committed-date:v1", "2000-01-01");
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...defaultState(), diary: [entry("yesterday", addDays(todayKey(), -1))],
    }));
    const { dispatch } = mount();
    act(() => dispatch({ type: "saveEntry", entry: entry("today") }));
    expect(modal()).toBeNull();
    cleanup?.();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...defaultState(), diary: [entry("d2", addDays(todayKey(), -2)), entry("d1", addDays(todayKey(), -1))],
    }));
    const next = mount();
    act(() => next.dispatch({ type: "saveEntry", entry: entry("today2") }));
    expect(modal()).toBeNull();
  });

  it("does not auto-open for samples or from a swipe preview", () => {
    const { dispatch: dispatchSample } = mount();
    act(() => dispatchSample({ type: "saveEntry", entry: entry("demo-sample") }));
    expect(modal()).toBeNull();
    cleanup?.();
    const { dispatch } = mount(true);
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
    expect(document.activeElement?.getAttribute("data-testid")).toBe("streak-commit-optout");
    act(() => modal()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(modal()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("lets the user turn off future streak pop-ups from the commitment modal", () => {
    const { container } = mount();
    const trigger = container.querySelector<HTMLButtonElement>(".mike-streaks-hero-trigger")!;
    act(() => trigger.click());
    expect(modal()).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="streak-commit-optout"]')?.click());
    expect(modal()).toBeNull();
    expect(isStreakPopupsEnabled()).toBe(false);
  });
});
