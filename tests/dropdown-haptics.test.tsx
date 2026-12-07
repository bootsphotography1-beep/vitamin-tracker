import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import { MikeSelect } from "../src/components/ui/MikeSelect";
import { installGlobalTapHaptics } from "../src/lib/haptics";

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

function PortionHarness({ target }: { target: PortionTarget }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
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
      expect(trigger.getAttribute("data-value")).toBe("__grams__");
      tap(trigger);
      settle();

      const listbox = document.querySelector('[data-testid="portion-unit-select-listbox"]')!;
      expect(listbox).not.toBeNull();
      const oz = listbox.querySelector<HTMLButtonElement>('[role="option"][data-value="__unit:oz__"]')!;
      expect(oz).not.toBeNull();

      tap(oz);
      settle();

      expect(trigger.getAttribute("data-value")).toBe("__unit:oz__");
      expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
      expect(plugin.calls).toEqual(["selectionStart", "selectionChanged"]);
    } finally {
      mounted.unmount();
    }
  });

  it("fires one selectionChanged, after selectionStart, when Meal changes lunch → dinner", () => {
    const mounted = mount(portionApp());
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="portion-meal-select"]')!;
      expect(trigger.getAttribute("data-value")).toBe("lunch");
      tap(trigger);
      settle();

      const listbox = document.querySelector('[data-testid="portion-meal-select-listbox"]')!;
      expect(listbox).not.toBeNull();
      const dinner = listbox.querySelector<HTMLButtonElement>('[role="option"][data-value="dinner"]')!;
      expect(dinner).not.toBeNull();

      tap(dinner);
      settle();

      expect(trigger.getAttribute("data-value")).toBe("dinner");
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

      expect(onChange).toHaveBeenCalledWith("oz");
      expect(document.querySelector('[data-testid="single-select-listbox"]')).toBeNull();
      expect(plugin.selectionChanged).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });
});
