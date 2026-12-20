// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining } from "../src/lib/train/workout";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";
import { TrainNavContext, type TrainNav } from "../src/components/train/nav";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training; setData: (u: Training | ((o: Training) => Training)) => void;
  show: (p: string) => void; page: null;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { PastLiftsPage, SessionPage } from "../src/components/train/PastLifts";

let setCount = 0;
function loggedSet(amount: number | null, unit: WeightUnit, reps: number, at: string): LoggedSet {
  setCount += 1;
  return {
    id: "set-" + setCount + "-" + at,
    kind: "working",
    load: amount === null ? null : { amount, unit },
    reps,
    completedAt: at,
  };
}

function session(over: Partial<WorkoutSession> & { id: string; date: string }): WorkoutSession {
  const endedAt = over.date + "T10:52:00.000Z";
  return {
    startedAt: over.date + "T10:00:00.000Z",
    endedAt,
    deload: false,
    updatedAt: endedAt,
    editVersion: 1,
    deletedAt: null,
    exercises: over.exercises ?? [],
    ...over,
  };
}

function legSession(id: string, date: string, load: number, unit: WeightUnit = "kg"): WorkoutSession {
  const at = date + "T10:30:00.000Z";
  return session({
    id, date,
    exercises: [
      { exerciseId: "leg-press", sets: [loggedSet(load, unit, 6, at), loggedSet(load - 5, unit, 6, at)] },
      { exerciseId: "plank", sets: [loggedSet(null, unit, 12, at)] },
    ],
  });
}

function dataWith(sessions: WorkoutSession[], unit: WeightUnit = "kg", draft?: Training["draft"]): Training {
  const base = initialTraining();
  return { ...base, sessions, draft, settings: { ...base.settings, unit } };
}

const nav: TrainNav = {
  route: { name: "history" },
  push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn(),
};

const showSpy = vi.fn();

function renderPage(initial: Training, Page: () => ReactNode = PastLiftsPage, route: TrainNav["route"] = { name: "history" }): { host: HTMLElement; data: () => Training; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const pageNav: TrainNav = { ...nav, route };

  function Harness() {
    const [data, setData] = useState(initial);
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: showSpy,
      page: null,
    };
    return <TrainNavContext.Provider value={pageNav}>
      <UndoToastProvider><Page /></UndoToastProvider>
    </TrainNavContext.Provider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    data: () => training.current.data,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent?.includes(text));
  if (!button) throw new Error("No button containing: " + text);
  return button;
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

function keydown(key: string, target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(event); });
  return event;
}

describe("SessionMenu keyboard and motion", () => {
  beforeEach(() => { setCount = 0; vi.clearAllMocks(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("focuses the first menu item when the menu opens", async () => {
    const view = renderPage(dataWith([legSession("s-kb", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      const firstItem = document.body.querySelector('[role="menuitem"]');
      expect(document.activeElement).toBe(firstItem);
    } finally { view.unmount(); }
  });

  it("ArrowDown and ArrowUp cycle focus through menu items", async () => {
    const view = renderPage(dataWith([legSession("s-arrows", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      const items = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      expect(items.length).toBe(4);
      expect(document.activeElement).toBe(items[0]);

      keydown("ArrowDown");
      expect(document.activeElement).toBe(items[1]);
      keydown("ArrowDown");
      expect(document.activeElement).toBe(items[2]);
      keydown("ArrowDown");
      expect(document.activeElement).toBe(items[3]);
      // Wraps around.
      keydown("ArrowDown");
      expect(document.activeElement).toBe(items[0]);
      keydown("ArrowUp");
      expect(document.activeElement).toBe(items[3]);
    } finally { view.unmount(); }
  });

  it("Escape closes the menu and does not bubble to window listeners", async () => {
    const view = renderPage(dataWith([legSession("s-esc", "2026-12-13", 95)]));
    const bubbled = vi.fn();
    window.addEventListener("keydown", bubbled);
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      expect(document.body.querySelector('[role="menu"]')).toBeTruthy();

      const event = keydown("Escape");
      await flush(200);
      expect(document.body.querySelector('[role="menu"]')).toBeFalsy();
      // The menu's capture-phase listener stops propagation.
      expect(bubbled).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    } finally {
      window.removeEventListener("keydown", bubbled);
      view.unmount();
    }
  });

  it("Tab closes the menu", async () => {
    const view = renderPage(dataWith([legSession("s-tab", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      expect(document.body.querySelector('[role="menu"]')).toBeTruthy();
      keydown("Tab");
      await flush(200);
      expect(document.body.querySelector('[role="menu"]')).toBeFalsy();
    } finally { view.unmount(); }
  });

  it("returns focus to the trigger button after closing", async () => {
    const view = renderPage(dataWith([legSession("s-focus", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      keydown("Escape");
      await flush(200);
      expect(document.activeElement).toBe(more);
    } finally { view.unmount(); }
  });

  it("edit action commits immediately without a stale 130ms delay", async () => {
    const view = renderPage(dataWith([legSession("s-edit", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Edit workout").click(); });
      // No flush — the navigation push happens synchronously.
      expect(nav.push).toHaveBeenCalledWith({ name: "edit-session", id: "s-edit" });
    } finally { view.unmount(); }
  });

  it("ignores a second action click while the exit is playing", async () => {
    const view = renderPage(dataWith([legSession("s-double", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      const copyBtn = buttonByText(document.body, "Copy and start");
      const deleteBtn = buttonByText(document.body, "Delete workout");
      // Click copy, then immediately click delete before the exit completes.
      act(() => { copyBtn.click(); });
      act(() => { deleteBtn.click(); });
      await flush(200);
      // Copy ran (draft was created), but delete did not (session not deleted).
      expect(view.data().draft).toBeTruthy();
      const stored = view.data().sessions.find(s => s.id === "s-double");
      expect(stored?.deletedAt).toBeNull();
    } finally { view.unmount(); }
  });

  it("detail page menu also supports Escape and focus return", async () => {
    const view = renderPage(dataWith([legSession("s-detail-menu", "2026-12-13", 95)]), SessionPage, { name: "session", id: "s-detail-menu" });
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      expect(document.body.querySelector('[role="menu"]')).toBeTruthy();
      const firstItem = document.body.querySelector('[role="menuitem"]');
      expect(document.activeElement).toBe(firstItem);

      keydown("Escape");
      await flush(200);
      expect(document.body.querySelector('[role="menu"]')).toBeFalsy();
      expect(document.activeElement).toBe(more);
    } finally { view.unmount(); }
  });

  it("Tab closes the menu without yanking focus back to the trigger", async () => {
    const view = renderPage(dataWith([legSession("s-tab-focus", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      const firstItem = document.body.querySelector('[role="menuitem"]');
      expect(document.activeElement).toBe(firstItem);

      keydown("Tab");
      await flush(200);
      expect(document.body.querySelector('[role="menu"]')).toBeFalsy();
      // Tab preserves natural focus movement — focus must NOT return to the trigger.
      expect(document.activeElement).not.toBe(more);
    } finally { view.unmount(); }
  });

  it("action click does not restore focus to the trigger", async () => {
    const view = renderPage(dataWith([legSession("s-action-focus", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Edit workout").click(); });
      await flush(200);
      expect(document.body.querySelector('[role="menu"]')).toBeFalsy();
      // Edit pushes a navigation; focus must not be stolen back to the trigger.
      expect(document.activeElement).not.toBe(more);
      expect(nav.push).toHaveBeenCalledWith({ name: "edit-session", id: "s-action-focus" });
    } finally { view.unmount(); }
  });

  it("cancels a pending exit callback when the menu unmounts mid-exit", async () => {
    const view = renderPage(dataWith([legSession("s-interrupt", "2026-12-13", 95)]));
    await flush();
    const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
    act(() => { more!.click(); });
    await flush();
    keydown("Escape");
    // Unmount immediately, before the bounded 180ms timeout fires.
    // The effect cleanup must cancel the pending callback.
    view.unmount();
    // Wait well past the timeout; no stale setState or focus steal should occur.
    await new Promise(r => setTimeout(r, 250));
    // Reaching here without errors means the cleanup worked.
  });

  it("a stale timeout from a closing menu does not close a newer menu", async () => {
    const view = renderPage(dataWith([
      legSession("s-stale-a", "2026-12-13", 95),
      legSession("s-stale-b", "2026-12-12", 90),
    ]));
    try {
      await flush();
      const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Workout options"]')];
      expect(buttons.length).toBe(2);
      // Open menu on session A.
      act(() => { buttons[0]!.click(); });
      await flush();
      expect(document.body.querySelector('[role="menu"]')).toBeTruthy();

      // Start closing menu A with Escape, then immediately open menu B
      // before A's bounded exit timeout fires.
      keydown("Escape");
      act(() => { buttons[1]!.click(); });
      await flush();

      // Wait past A's 180ms bounded timeout.
      await flush(250);

      // Menu B must still be open — A's stale timeout was cancelled on unmount.
      expect(document.body.querySelector('[role="menu"]')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("deleted history card is inert and aria-hidden during its cosmetic exit", async () => {
    // happy-dom may not implement Element.animate or matchMedia; stub both
    // so the cosmetic exit path (which keeps the card mounted briefly) runs.
    const originalAnimate = Element.prototype.animate;
    Element.prototype.animate = vi.fn().mockReturnValue({
      finished: Promise.resolve(),
      cancel: vi.fn(),
      finish: vi.fn(),
    } as unknown as Animation);
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));

    // Two sessions so deleting one still leaves a live session — otherwise
    // the empty-state early return replaces the list before the exit plays.
    const view = renderPage(dataWith([
      legSession("s-inert", "2026-12-13", 95),
      legSession("s-inert-keep", "2026-12-12", 90),
    ]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      // Click delete and check synchronously — act() flushes the state update.
      act(() => { buttonByText(document.body, "Delete workout").click(); });

      const leavingCard = view.host.querySelector(".tr-hist-card.tr-hist-leaving");
      expect(leavingCard).toBeTruthy();
      expect(leavingCard!.getAttribute("aria-hidden")).toBe("true");
      expect(leavingCard!.hasAttribute("inert")).toBe(true);
    } finally {
      Element.prototype.animate = originalAnimate;
      window.matchMedia = originalMatchMedia;
      view.unmount();
    }
  });
});
