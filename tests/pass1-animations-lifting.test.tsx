// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { rollDuration, rollSequence, Odometer } from "../src/components/motion/Odometer";
import { formatLatticeTime, latticeLabel, LatticeLoader, resolvePattern } from "../src/components/motion/LatticeLoader";
import { ringPercentText, tickOwners, RING_TICKS } from "../src/components/RingMeter";
import { swipeRelease, SET_REVEAL_PX } from "../src/components/train/SwipeRow";
import { dockProgress } from "../src/components/train/HubDock";
import * as mascotCopy from "../src/components/mascot/copy";
import { MacrosMeter } from "../src/components/ChartsRingCards";
import type { MacroSplitModel } from "../src/components/macroTotalsModel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function mount(node: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("odometer", () => {
  it("rolls a countdown digit through every number in between, wrapping", () => {
    expect(rollSequence(2, 0, "down")).toEqual([2, 1, 0]);
    expect(rollSequence(0, 9, "down")).toEqual([0, 9]);
    expect(rollSequence(9, 0, "up")).toEqual([9, 0]);
    expect(rollSequence(3, 7, "up")).toEqual([3, 4, 5, 6, 7]);
  });

  it("keeps every roll under a second, so a ticking clock never stacks", () => {
    expect(rollDuration(1)).toBeLessThan(1000);
    expect(rollDuration(9)).toBeLessThan(1000);
    expect(rollDuration(9)).toBeGreaterThan(rollDuration(1));
  });

  it("gives each digit its own column, separators stay static, and reads as one value", () => {
    const el = mount(createElement(Odometer, { value: "1:30" }));
    const odo = el.querySelector(".odo")!;
    expect(odo.getAttribute("aria-label")).toBe("1:30");
    expect(el.querySelectorAll(".odo-col")).toHaveLength(3);
    expect(el.querySelectorAll(".odo-sep")).toHaveLength(1);
    expect(odo.textContent).toBe("1:30");
  });
});

describe("lattice loader", () => {
  it("formats the stopwatch like the reference", () => {
    expect(formatLatticeTime(42)).toBe("4.2s");
    expect(formatLatticeTime(630)).toBe("1m 3.0s");
  });

  it("drops the trailing ellipsis from a status word", () => {
    expect(latticeLabel("Thinking…")).toBe("Thinking");
    expect(latticeLabel("Looking that up...")).toBe("Looking that up");
    expect(latticeLabel(null)).toBe("Thinking");
  });

  it("falls back to the grid's default pattern", () => {
    expect(resolvePattern("sweep", 3).cells).toHaveLength(9);
    expect(resolvePattern("orbit", 4).cells).toHaveLength(16);
  });

  it("renders the grid, the word and a stopwatch, and marks done", () => {
    const el = mount(createElement(LatticeLoader, { label: "Mike is thinking" }));
    const root = el.querySelector(".ll-root")!;
    expect(root.getAttribute("role")).toBe("status");
    expect(root.getAttribute("data-status")).toBe("working");
    expect(el.querySelectorAll(".ll-run .ll-cell")).toHaveLength(9);
    expect(el.querySelector(".ll-timer")?.textContent).toBe("0.0s");
    expect(el.textContent).toContain("Mike is thinking");
  });
});

describe("ring meter", () => {
  it("hands each tick to the part that fills it, the rest to the track", () => {
    const owners = tickOwners([{ amount: 25 }, { amount: 25 }], 100);
    expect(owners).toHaveLength(RING_TICKS);
    expect(owners.filter((o) => o === 0)).toHaveLength(12);
    expect(owners.filter((o) => o === 1)).toHaveLength(12);
    expect(owners.filter((o) => o === -1)).toHaveLength(24);
  });

  it("shows an honest percentage", () => {
    expect(ringPercentText(1640, 2000)).toBe("82%");
    expect(ringPercentText(50000, 2000)).toBe("999%+");
    expect(ringPercentText(10, 0)).toBe("—");
  });
});

describe("set swipe", () => {
  it("opens on distance or a flick, deletes on a long swipe, and closes otherwise", () => {
    expect(swipeRelease(-10, 340, 0, false)).toBe("close");
    expect(swipeRelease(-SET_REVEAL_PX * 0.6, 340, 0, false)).toBe("open");
    // A fast flick opens once the row has really moved (a short slip is not a swipe: train-set-swipe-check.test.tsx).
    expect(swipeRelease(-32, 340, -0.8, false)).toBe("open");
    expect(swipeRelease(-SET_REVEAL_PX, 340, 0.8, true)).toBe("close");
    expect(swipeRelease(-200, 340, 0, false)).toBe("delete");
  });
});

describe("hub dock", () => {
  it("is docked far from its slot and inline at it", () => {
    expect(dockProgress(300)).toBe(0);
    expect(dockProgress(0)).toBe(1);
    expect(dockProgress(36)).toBeCloseTo(0.5);
    expect(dockProgress(-20)).toBe(1);
  });
});

describe("welcome back", () => {
  it("has no welcome-back line left to show on reopen", () => {
    expect("welcomeBack" in mascotCopy).toBe(false);
    expect(JSON.stringify(Object.values(mascotCopy))).not.toMatch(/welcome back/i);
  });
});

describe("macros meter centre", () => {
  const row = (id: "protein" | "carbohydrates" | "totalFat", label: string, g: number) => ({
    id, label, loggedGrams: g, loggedText: `${g} g`, sharePercent: 33, shareText: "33%", shareFillPercent: 33,
    suggestedGrams: null, suggestedText: "—", partial: false,
  });
  const split = (energySuggested: number | null) => ({
    rows: [row("protein", "Protein", 60), row("carbohydrates", "Carbs", 110), row("totalFat", "Fat", 35)],
    shares: null, energyLogged: 974, energyLoggedText: "974",
    energySuggested, energySuggestedText: energySuggested ? `${energySuggested} kcal` : "—",
    message: null, empty: false,
  }) as unknown as MacroSplitModel;
  const centre = () => host!.querySelector(".ring-meter-pct")?.textContent;

  it("reads kcal, not a fake 100%, when there is no calorie target", () => {
    mount(createElement(MacrosMeter, { split: split(null), hasEntries: true, onOpen: () => {} }));
    expect(centre()).toBe("974");
  });

  it("reads the share of the target when there is one", () => {
    mount(createElement(MacrosMeter, { split: split(2000), hasEntries: true, onOpen: () => {} }));
    expect(centre()).toMatch(/^\d+%$/);
    expect(centre()).not.toBe("100%");
  });
});
