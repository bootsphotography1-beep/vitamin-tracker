import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackingStreaks } from "../src/components/TrackingStreaks";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { defaultState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import { addDays, todayKey } from "../src/lib/dates";
import { setStreaksVisible } from "../src/lib/streakPreferences";

let cleanup: (() => void) | undefined;

function entry(id: string, date = todayKey()): DiaryEntry {
  return { id, date, foodId: "apple", grams: 100, name: "Apple", meal: "breakfast", addedAt: Date.now() };
}

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let state: ReturnType<typeof useAppState> | undefined;
  function Harness() {
    state = useAppState();
    return <TrackingStreaks />;
  }
  act(() => root.render(<AppStateProvider><Harness /></AppStateProvider>));
  cleanup = () => { act(() => root.unmount()); container.remove(); };
  return { container, dispatch: state!.dispatch };
}

const modal = () => document.querySelector<HTMLElement>('[data-testid="streak-commitment-modal"]');
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  setStreaksVisible(true);
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("streak commitment", () => {
  it("updates the streak without opening a sheet after a food is logged", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...defaultState(), diary: [entry("yesterday", addDays(todayKey(), -1))],
    }));
    const { container, dispatch } = mount();
    act(() => dispatch({ type: "saveEntry", entry: entry("today") }));
    expect(container.querySelector('[data-testid="streak-days"]')?.textContent).toBe("2");
    expect(modal()).toBeNull();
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
