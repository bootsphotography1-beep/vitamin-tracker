import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { finishExits } from "./helpers/finishExits";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import { MikeSelect } from "../src/components/ui/MikeSelect";
import { installGlobalTapHaptics, createHapticTicker } from "../src/lib/haptics";
import type { DiaryEntry } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Plugin {
  impact: ReturnType<typeof vi.fn>;
  selectionStart: ReturnType<typeof vi.fn>;
  selectionChanged: ReturnType<typeof vi.fn>;
  notification: ReturnType<typeof vi.fn>;
  /** Native call order, for the iOS selectionStart → selectionChanged assertion. */
  calls: string[];
}

function makePlugin(): Plugin {
  const calls: string[] = [];
  return {
    calls,
    impact: vi.fn(() => Promise.resolve()),
    selectionStart: vi.fn(() => {
      calls.push("selectionStart");
      return Promise.resolve();
    }),
    selectionChanged: vi.fn(() => {
      calls.push("selectionChanged");
      return Promise.resolve();
    }),
    notification: vi.fn(() => Promise.resolve()),
  };
}

function mount(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(element);
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

/** One pointer tap: pointer-down first, then the click. */
function tap(el: Element) {
  act(() => {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** Let the global listener's 40 ms settle timer (and React's rAF) run. */
function settle() {
  act(() => {
    vi.advanceTimersByTime(60);
  });
}

function PortionHarness({ target, seed }: { target: PortionTarget; seed?: DiaryEntry }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (seed) dispatch({ type: "saveEntry", entry: seed });
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  return state.portion ? createElement(PortionScreen) : null;
}

function portionApp() {
  return createElement(
    AppStateProvider,
    null,
    createElement(PortionHarness, { target: { foodId: "usda-173904", meal: "lunch" } }),
  );
}

/** The phone meal MikeSelect only exists when editing an existing entry, so seed one and open it. */
function editEntryApp() {
  const seed: DiaryEntry = {
    id: "entry-lunch-oats",
    date: todayKey(),
    foodId: "usda-173904",
    grams: 40,
    name: "Rolled oats",
    meal: "lunch",
    addedAt: 1,
  };
  return createElement(
    AppStateProvider,
    null,
    createElement(PortionHarness, { target: { foodId: "usda-173904", meal: "lunch", entryId: seed.id }, seed }),
  );
}

describe("round10 · dropdown selection haptics", () => {
  let plugin: Plugin;
  let uninstall: () => void;
  let clockBase = 1_900_000_000_000;

  beforeEach(() => {
    vi.useFakeTimers();
    clockBase += 1_000_000;
    vi.setSystemTime(clockBase);
    window.localStorage.clear();
    plugin = makePlugin();
    (window as unknown as { Capacitor?: unknown }).Capacitor = { Plugins: { Haptics: plugin } };
    uninstall = installGlobalTapHaptics();
  });

  afterEach(() => {
    uninstall();
    vi.useRealTimers();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    document.body.innerHTML = "";
  });

  it("fires one selectionChanged, after selectionStart, when Serving Size changes g → oz", () => {
    const mounted = mount(portionApp());
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="portion-unit-select"]')!;
      const menu = mounted.host.querySelector('[role="menu"]')!;
      const rowFor = (label: string) => Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
        .find((r) => r.querySelector("span")?.textContent?.trim() === label)!;
      expect(trigger.textContent?.trim()).toBe("g");
      // A new phone log has no meal select; it only appears when editing an entry.
      expect(mounted.host.querySelector('[data-testid="portion-meal-select"]')).toBeNull();
      expect(rowFor("g").getAttribute("aria-checked")).toBe("true");
      tap(trigger);
      settle();
      expect(trigger.getAttribute("aria-expanded")).toBe("true");

      const oz = rowFor("oz");
      expect(oz).toBeDefined();

      tap(oz);
      settle();

      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(trigger.textContent?.trim()).toBe("oz");
      expect(rowFor("oz").getAttribute("aria-checked")).toBe("true");
      expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
      expect(plugin.calls).toEqual(["selectionStart", "selectionChanged"]);
    } finally {
      mounted.unmount();
    }
  });

  it("fires one selectionChanged, after selectionStart, when Meal changes lunch → dinner", () => {
    const mounted = mount(editEntryApp());
    try {
      // The meal opens its own menu; picking Dinner in it is one selection tick.
      const pill = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ql-context-pill"]')!;
      expect(pill.textContent).toContain("Lunch");
      tap(pill);
      settle();
      plugin.selectionChanged.mockClear();
      plugin.calls.length = 0;

      const dinner = document.querySelector<HTMLButtonElement>('[data-testid="portion-when-meal-menu"] [role="option"][data-meal="dinner"]')!;
      expect(dinner).not.toBeNull();
      tap(dinner);
      settle();

      expect(pill.textContent).toContain("Dinner");
      expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
      expect(plugin.calls).toEqual(["selectionStart", "selectionChanged"]);
    } finally {
      mounted.unmount();
    }
  });

  it("gives each MikeSelect option pick exactly one selection tick, even when the listbox unmounts", () => {
    const onChange = vi.fn();
    const mounted = mount(
      createElement(MikeSelect, {
        value: "g",
        testId: "single-select",
        ariaLabel: "Serving Size",
        options: [
          { value: "g", label: "g (grams)" },
          { value: "oz", label: "oz (ounces)" },
        ],
        onChange,
      }),
    );
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="single-select"]')!;
      tap(trigger);
      settle();
      const oz = document.querySelector<HTMLButtonElement>(
        '[data-testid="single-select-listbox"] [role="option"][data-value="oz"]',
      )!;
      tap(oz);
      settle();
      finishExits();

      expect(onChange).toHaveBeenCalledWith("oz");
      expect(document.querySelector('[data-testid="single-select-listbox"]')).toBeNull();
      expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });

  it("keeps one tick when a choice's own handler fires a rate-limited ticker tick in the same tap", () => {
    // A gesture handler that ticks through createHapticTicker claims the tap,
    // so the global choice tick stays silent: one haptic per tap.
    const ticker = createHapticTicker();
    const onChange = vi.fn(() => ticker.tick());
    const mounted = mount(
      createElement(MikeSelect, {
        value: "g",
        testId: "ticker-select",
        ariaLabel: "Serving Size",
        options: [
          { value: "g", label: "g (grams)" },
          { value: "oz", label: "oz (ounces)" },
        ],
        onChange,
      }),
    );
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ticker-select"]')!;
      tap(trigger);
      settle();
      plugin.selectionChanged.mockClear();
      const oz = document.querySelector<HTMLButtonElement>(
        '[data-testid="ticker-select-listbox"] [role="option"][data-value="oz"]',
      )!;
      tap(oz);
      settle();
      expect(onChange).toHaveBeenCalledWith("oz");
      expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });
});
