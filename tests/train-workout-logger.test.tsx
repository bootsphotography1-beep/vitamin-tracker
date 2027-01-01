// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { trainingInUnit } from "../src/components/train/unitSwitchModel";
import { setRecords } from "../src/components/train/useSetRecord";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import {
  equipment,
  initialTraining,
  newLift,
  type Draft,
  type Training,
} from "../src/lib/train/workout";
import { draftVolume, withHints } from "../src/lib/train/suggestions";
import type { ExerciseSlot, WeightUnit, WorkoutSession } from "../src/lib/train/types";

const BENCH = "barbell-bench-press";

function prevSession(): WorkoutSession {
  return {
    id: "prev-1",
    startedAt: "2026-12-01T09:00:00Z",
    endedAt: "2026-12-01T10:00:00Z",
    date: "2026-12-01",
    exercises: [{
      exerciseId: BENCH,
      sets: [
        { id: "ps1", kind: "working", load: { amount: 30, unit: "kg" }, reps: 10, completedAt: "2026-12-01T09:10:00Z" },
        { id: "ps2", kind: "working", load: { amount: 28, unit: "kg" }, reps: 8, completedAt: "2026-12-01T09:20:00Z" },
      ],
    }],
    deload: false,
    updatedAt: "2026-12-01T10:00:00Z",
    editVersion: 1,
    deletedAt: null,
  };
}

function makeDraft(timer?: Draft["timer"]): Draft {
  const slot: ExerciseSlot = {
    id: "slot-bench", exerciseId: BENCH, role: "main", sets: 2,
    reps: { min: 8, max: 12 }, restSeconds: 90, targetRir: 2, progression: "double",
  };
  const lift = withHints(newLift(BENCH, slot), [prevSession()], "kg");
  return {
    id: "draft-1", name: "Full body A", unit: "kg", start: Date.now() - 60_000,
    lifts: [lift], timer,
  };
}

function seed(restSeconds?: number) {
  const draft = makeDraft();
  if (restSeconds) {
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: restSeconds, endAt: Date.now() + restSeconds * 1000 };
  }
  const training: Training = {
    ...initialTraining(),
    sessions: [prevSession()],
    draft,
    settings: { ...initialTraining().settings, unit: "kg", equipment: [...equipment], excludedExercises: [], restTimerSound: true },
  };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
  return draft;
}

/** Stands in for Settings: the unit is a preference now, not a logger control. */
let setUnitPreference: (unit: WeightUnit) => void;
function UnitPreference() {
  const { setData } = useTraining();
  const { state } = useAppState();
  setUnitPreference = unit => setData(old => trainingInUnit(old, unit));
  return createElement("div", { "data-view": state.view });
}

function renderLogger(): { host: HTMLElement; root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(createElement(PremiumProvider, null,
      createElement(AppStateProvider, null,
        createElement(UndoToastProvider, null,
          createElement(TrainingProvider, { suspended: false }, createElement(UnitPreference))))));
  });
  return {
    host, root,
    unmount: () => { act(() => root.unmount()); host.remove(); },
  };
}

function byLabel<T extends Element = HTMLElement>(label: string): T | null {
  return document.querySelector<T>(`[aria-label="${label}"]`);
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function openLogger() {
  const main = document.querySelector<HTMLButtonElement>(".tr-bubble-main");
  expect(main, "minimized bubble should be showing").toBeTruthy();
  act(() => main!.click());
}

/** Rolls the rest wheel to a length, as a finger would. */
function turnWheel(length: string) {
  const list = document.querySelector<HTMLElement>(".tr-wheel > div")!;
  const at = [...list.querySelectorAll("span")].findIndex(s => s.textContent === length);
  act(() => { list.scrollTop = at * 44; list.dispatchEvent(new Event("scroll")); });
}

describe("workout logger", () => {
  beforeEach(() => {
    localStorage.clear();
    const proto = Element.prototype as unknown as Record<string, unknown>;
    if (typeof proto.animate !== "function") {
      proto.animate = () => ({ cancel() {}, finish() {}, onfinish: null });
    }
    if (typeof proto.getAnimations !== "function") proto.getAnimations = () => [];
  });
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("keeps PR gold after another check and on restore, cancels just the glint and clears gold on undo", () => {
    const draft = seed();
    const [first, second] = draft.lifts[0].rows;
    Object.assign(first, { weight: "50", reps: "8" });
    Object.assign(second, { weight: "28", reps: "8" });
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), sessions: [prevSession()], draft }));
    const check = (i: number) => act(() => byLabel(`Complete set ${i}`)!.click());
    const view = renderLogger();
    try {
      openLogger();
      check(1);
      expect(document.querySelector(".tr-pr")?.textContent).toBe("PR");
      expect(document.getElementById(first.id)?.querySelector(".tr-row-fill[data-glint]")).toBeTruthy();
      expect(document.getElementById(second.id)?.hasAttribute("data-pr")).toBe(false);
      check(1);
      expect(document.querySelector(".tr-pr")).toBeNull();
      check(1);
      check(2);
      expect(document.getElementById(first.id)?.querySelector(".tr-pr")).toBeTruthy();
      expect(document.querySelector("[data-glint]")).toBeNull();
      check(1);
      check(1);
      expect(document.querySelector(".tr-pr")).toBeTruthy();
    } finally { view.unmount(); }
    const resumed = renderLogger();
    try {
      openLogger();
      expect(document.getElementById(first.id)?.querySelector(".tr-pr")).toBeTruthy();
      expect(document.querySelector("[data-glint]")).toBeNull();
      expect(document.querySelectorAll(".tr-set[data-done=true] .tr-row-fill")).toHaveLength(2);
    } finally { resumed.unmount(); }
  });

  it("keeps each record in completion order when the same exercise sets a higher PR", () => {
    const draft = makeDraft();
    const [later, earlier] = draft.lifts[0].rows;
    Object.assign(earlier, { weight: "40", reps: "8", done: "2026-12-02T09:01:00Z" });
    Object.assign(later, { weight: "50", reps: "8", done: "2026-12-02T09:03:00Z" });
    expect([...setRecords(draft, [prevSession()])]).toEqual([[earlier.id, 0], [later.id, 1]]);
    earlier.done = undefined;
    expect([...setRecords(draft, [prevSession()])]).toEqual([[later.id, 0]]);
    later.weight = "20";
    expect(setRecords(draft, [prevSession()]).size).toBe(0);
  });

  it("does not celebrate a first workout, a warmup or a tie", () => {
    const draft = seed();
    const [first, second] = draft.lifts[0].rows;
    Object.assign(first, { weight: "50", reps: "8", kind: "warmup" });
    Object.assign(second, { weight: "30", reps: "10" });
    for (const sessions of [[], [prevSession()]]) {
      localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), sessions, draft }));
      const view = renderLogger();
      try {
        openLogger();
        for (const i of [1, 2]) {
          act(() => byLabel(`Complete set ${i}`)!.click());
          expect(document.querySelector(".tr-pr")).toBeNull();
        }
      } finally { view.unmount(); }
    }
  });

  it("retags a checked row without losing its values or restarting rest", () => {
    const draft = seed(90);
    const row = draft.lifts[0].rows[0];
    Object.assign(row, { weight: "50", reps: "8", done: new Date().toISOString() });
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      for (const kind of ["warmup", "drop", "failure", "myo-reps", "rest-pause", "working"]) {
        const trigger = byLabel("Set 1 actions")!;
        act(() => trigger.click());
        const button = document.querySelector<HTMLButtonElement>(`.tr-kind-menu button[data-kind="${kind}"]`)!;
        act(() => button.click());
        const saved = JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft;
        expect(saved.lifts[0].rows[0]).toMatchObject({ kind, weight: "50", reps: "8", done: row.done });
        expect(saved.timer).toEqual(draft.timer);
        if (kind === "working") expect(trigger.textContent).toBe("1");
        else expect(trigger.querySelector(`[data-kind="${kind}"] svg`)).toBeTruthy();
      }
    } finally { view.unmount(); }
  });

  it.each(["summary", "records"])("keeps %s mounted until Done finishes over Train", page => {
    const draft = seed();
    for (const row of draft.lifts[0].rows) {
      Object.assign(row, { weight: "50", reps: "8", done: new Date().toISOString() });
    }
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      expect(view.host.querySelector("[data-view]")?.getAttribute("data-view")).toBe("diary");
      act(() => document.querySelector<HTMLButtonElement>(".tr-logger .tr-primary")!.click());
      const modal = document.querySelector<HTMLElement>(".tr-completion")!;
      if (page === "records") {
        act(() => modal.querySelector<HTMLButtonElement>("button.tr-card")!.click());
        expect(modal.getAttribute("aria-label")).toContain("new records");
      }
      const done = modal.querySelector<HTMLButtonElement>(".tr-primary")!;
      expect(done.textContent).toBe("Done");
      act(() => done.click());
      expect(modal.dataset.state).toBe("closing");
      expect(modal.isConnected).toBe(true);
      expect(view.host.querySelector("[data-view]")?.getAttribute("data-view")).toBe("recommendations");
      act(() => { modal.dispatchEvent(Object.assign(new Event("transitionend"), { propertyName: "transform" })); });
      expect(modal.isConnected).toBe(false);
      expect(view.host.querySelector("[data-view]")?.getAttribute("data-view")).toBe("recommendations");
    } finally { view.unmount(); }
  });

  it("only offers reordering when there is another exercise to move past", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      expect(byLabel("Reorder exercises")).toBeNull();
    } finally { view.unmount(); }
  });

  it("reorders in place: every lift folds into a bar, moves without a drag and opens on Done", () => {
    const draft = seed(90);
    const other = newLift("push-up");
    draft.lifts.push(other);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      const list = document.querySelector<HTMLElement>(".tr-logger .tr-scroll")!;
      act(() => byLabel("Reorder exercises")!.click());
      expect(document.querySelector(".tr-sheet")).toBeNull();
      expect(list.dataset.folded).toBeTruthy();
      expect([...list.querySelectorAll(".tr-lift-bar")].map(bar => bar.firstChild!.textContent))
        .toEqual(draft.lifts.map(l => `${l.rows.length} set${l.rows.length === 1 ? "" : "s"}`));
      const down = byLabel("Move down, Barbell bench press")!;
      expect(byLabel("Move up, Barbell bench press")!.getAttribute("aria-disabled")).toBe("true");
      act(() => down.click());
      expect(byLabel("Move down, Barbell bench press")!.getAttribute("aria-disabled")).toBe("true");
      expect([...list.querySelectorAll("[role=status]")].map(s => s.textContent).join()).toContain("position 2 of 2");
      const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft as Draft;
      expect(stored().lifts[0].id).toBe(other.id);
      expect(stored().timer).toEqual(draft.timer);
      expect(document.querySelector(".tr-logger .tr-title")!.textContent).toBe("Push-up");
      act(() => byLabel("Move up, Barbell bench press")!.click());
      expect(stored().lifts[0].id).toBe(draft.lifts[0].id);
      act(() => [...list.querySelectorAll("button")].find(b => b.textContent === "Done")!.click());
      expect(list.dataset.folded).toBeUndefined();
      expect(byLabel("Move up, Barbell bench press")).toBeNull();
    } finally { view.unmount(); }
  });

  it("lets a swipe scroll, cancels interrupted holds and persists a drop directly from a workout title", () => {
    vi.useFakeTimers();
    const draft = seed(90);
    const other = newLift("push-up");
    draft.lifts.push(other);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      const list = document.querySelector<HTMLElement>(".tr-logger .tr-scroll")!;
      const title = list.querySelector<HTMLElement>(".tr-title")!;
      const cards = list.querySelectorAll<HTMLElement>("[data-order-id]");
      cards.forEach((card, i) => { card.getBoundingClientRect = () => new DOMRect(0, i * 180, 300, i ? 240 : 180); });
      const touch = (type: string, clientY: number) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "touches", { value: /end|cancel/.test(type) ? [] : [{ clientX: 30, clientY, identifier: 2 }] });
        act(() => { title.dispatchEvent(event); });
        return event.defaultPrevented;
      };
      const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft as Draft;
      touch("touchstart", 30);
      expect(touch("touchmove", 60)).toBe(false);
      act(() => vi.advanceTimersByTime(350));
      expect(list.dataset.dragging).toBeUndefined();
      touch("touchend", 60);
      for (const end of ["touchcancel", "touchend"]) {
        touch("touchstart", 30);
        act(() => vi.advanceTimersByTime(319));
        expect(list.dataset.dragging).toBeUndefined();
        act(() => vi.advanceTimersByTime(1));
        expect(cards[0].dataset.lifted).toBe("true");
        expect(list.dataset.folded).toBeTruthy();
        expect(touch("touchmove", 190)).toBe(true);
        expect(cards[1].style.transform).toBe("translateY(-180px)");
        expect(stored().lifts[0].id).toBe(draft.lifts[0].id);
        touch(end, 190);
        expect(list.dataset.dragging).toBeUndefined();
        expect(cards[0].style.transform).toBe("");
        expect(list.dataset.folded).toBeUndefined();
      }
      expect(stored().lifts.map(l => l.id)).toEqual([other.id, draft.lifts[0].id]);
      expect(stored().timer).toEqual(draft.timer);
    } finally { view.unmount(); vi.useRealTimers(); }
  });

  it("previews touch drags without saving a cancelled move, then commits a drop", () => {
    const draft = seed(90);
    const other = newLift("push-up");
    draft.lifts.push(other);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      act(() => byLabel("Reorder exercises")!.click());
      const list = document.querySelector<HTMLElement>(".tr-logger .tr-scroll")!;
      // happy-dom has no layout or native pointer capture.
      Object.defineProperty(list, "scrollHeight", { value: 140 });
      list.querySelectorAll<HTMLElement>("[data-order-id]").forEach((li, i) => {
        li.getBoundingClientRect = () => new DOMRect(0, i * 70, 300, 70);
      });
      const grip = list.querySelector<HTMLElement>(".tr-order-grip")!;
      grip.setPointerCapture = () => {};
      const send = (type: string, clientY: number) => act(() => {
        grip.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch", isPrimary: true,
          pointerId: 3, button: 0, clientY }));
      });
      const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft as Draft;
      send("pointerdown", 35);
      send("pointermove", 105);
      expect(grip.closest<HTMLElement>("[data-order-id]")!.style.transform).toBe("translateY(70px)");
      expect(stored().lifts[0].id).toBe(draft.lifts[0].id);
      send("pointercancel", 105);
      expect(grip.closest<HTMLElement>("[data-order-id]")!.style.transform).toBe("");
      expect(stored().lifts[0].id).toBe(draft.lifts[0].id);
      send("pointerdown", 35);
      send("pointermove", 105);
      send("pointerup", 105);
      expect(stored().lifts.map(l => l.id)).toEqual([other.id, draft.lifts[0].id]);
      expect(stored().timer).toEqual(draft.timer);
      // Still folded, ready for the next move.
      expect(list.dataset.folded).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("shows hints as grey placeholders, does not count them, and has no Last time column or Discard button in the logger", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      const logger = document.querySelector(".tr-logger");
      expect(logger?.getAttribute("data-open")).toBe("true");
      const weight = byLabel<HTMLInputElement>(`${"Barbell bench press"} weight 1`)!;
      const reps = byLabel<HTMLInputElement>("Barbell bench press reps 1")!;
      expect(weight.placeholder).toBe("30");
      expect(reps.placeholder).toBe("10");
      expect(weight.value).toBe("");
      expect(reps.value).toBe("");
      // Placeholders never count toward the header tally.
      expect(logger!.textContent).toContain("0 of 2 sets");
      expect(document.body.textContent).not.toContain("Last time");
      const discardButtons = [...document.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Discard workout");
      expect(discardButtons).toHaveLength(0);
    } finally { view.unmount(); }
  });

  it("tapping ✓ on an empty row fills both fields from the hint and completes it", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      act(() => byLabel("Complete set 1")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      const weight = byLabel<HTMLInputElement>("Barbell bench press weight 1")!;
      const reps = byLabel<HTMLInputElement>("Barbell bench press reps 1")!;
      expect(weight.value).toBe("30");
      expect(reps.value).toBe("10");
      expect(document.querySelector('.tr-set[data-done="true"]')).toBeTruthy();
      expect(document.querySelector(".tr-logger")!.textContent).toContain("1 of 2 sets");
    } finally { view.unmount(); }
  });

  it("typed weight wins over the hint while hinted reps are accepted on ✓", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      const weight = byLabel<HTMLInputElement>("Barbell bench press weight 1")!;
      typeInto(weight, "32.5");
      expect(weight.value).toBe("32.5");
      act(() => byLabel("Complete set 1")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 1")!.value).toBe("32.5");
      expect(byLabel<HTMLInputElement>("Barbell bench press reps 1")!.value).toBe("10");
      expect(document.querySelector('.tr-set[data-done="true"]')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("bubble X discards instantly and Undo restores the draft and reopens the logger", () => {
    seed();
    const view = renderLogger();
    try {
      expect(document.querySelector(".tr-bubble")).toBeTruthy();
      const x = document.querySelector<HTMLButtonElement>(".tr-bubble-x");
      expect(x?.getAttribute("aria-label")).toBe("Discard workout");
      act(() => x!.click());
      expect(document.querySelector(".tr-bubble")).toBeNull();
      expect(document.body.textContent).toContain("Workout discarded");
      const undo = document.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]');
      expect(undo).toBeTruthy();
      act(() => undo!.click());
      const logger = document.querySelector(".tr-logger");
      expect(logger).toBeTruthy();
      expect(logger!.getAttribute("data-open")).toBe("true");
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 1")!.placeholder).toBe("30");
    } finally { view.unmount(); }
  });

  it("a running rest counts down on the floating timer, where Skip ends it", () => {
    seed(90);
    const view = renderLogger();
    try {
      openLogger();
      const bar = document.querySelector("[data-testid='workout-rest-bar']")!;
      expect(bar.querySelector('[role="timer"] [data-testid="rest-odometer"]')!.textContent).toMatch(/^1:(3[01]|2\d)$/);
      expect(document.querySelector(".tr-rest-pick")).toBeNull();
      act(() => bar.querySelector<HTMLButtonElement>('[aria-label="Skip rest"]')!.click());
      expect((JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft as Draft).timer).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("add picker multi-selects and the added exercise shows planned rows without an Added line", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      const addBtn = document.querySelector<HTMLButtonElement>("[data-testid='workout-add-exercise']");
      expect(addBtn).toBeTruthy();
      // Build 158: Add exercise is the last item of the scroll list, not part of the floating rest bar.
      expect(addBtn!.closest(".tr-scroll")).toBeTruthy();
      expect(addBtn!.closest(".tr-glassbar")).toBeNull();
      expect(addBtn!.parentElement!.lastElementChild).toBe(addBtn);
      act(() => addBtn!.click());
      const picker = document.querySelector(".tr-picker");
      expect(picker).toBeTruthy();
      expect(picker!.textContent).toMatch(/\d+ exercises · 0 selected/);
      const rowBtn = [...document.querySelectorAll<HTMLButtonElement>(".tr-picker-row")]
        .find(b => b.getAttribute("aria-label") === "Cable chest fly");
      expect(rowBtn).toBeTruthy();
      act(() => rowBtn!.click());
      const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Add 1 exercise");
      expect(confirm).toBeTruthy();
      act(() => confirm!.click());
      expect(document.body.textContent).toContain("Cable chest fly");
      expect(document.body.textContent).not.toContain("Added to this workout");
      expect(byLabel("Cable chest fly weight 1")).toBeTruthy();
      expect(byLabel("Cable chest fly reps 1")).toBeTruthy();
    } finally { view.unmount(); }
  });

  const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft;
  const done = () => document.querySelector<HTMLButtonElement>('[data-testid="keypad-done"]')!;

  it("edits a logged set in place, and never leaves it without its numbers", () => {
    const draft = seed(90);
    const row = draft.lifts[0].rows[0];
    Object.assign(row, { weight: "50", reps: "8", done: new Date().toISOString() });
    draft.timer = { id: row.id, seconds: 90, endAt: Date.now() + 60_000 };
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      const weight = byLabel<HTMLInputElement>("Barbell bench press weight 1")!, reps = byLabel<HTMLInputElement>("Barbell bench press reps 1")!;
      act(() => weight.focus());
      typeInto(weight, "52.5");
      act(() => reps.focus());
      typeInto(reps, "");
      act(() => done().click());
      expect(stored().lifts[0].rows[0]).toMatchObject({ weight: "52.5", reps: "8", done: row.done });
      expect(stored().timer).toEqual(draft.timer);
    } finally { view.unmount(); }
  });

  it("raises its own number pad for a set field, with Next and Done", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      const pad = document.querySelector<HTMLElement>('[data-testid="workout-keypad"]')!;
      const next = pad.querySelector<HTMLButtonElement>('[data-testid="keypad-next"]')!;
      const done = pad.querySelector<HTMLButtonElement>('[data-testid="keypad-done"]')!;
      const weight = byLabel<HTMLInputElement>("Barbell bench press weight 1")!;
      expect(pad.dataset.open).toBe("false");
      // inputmode="none" is what keeps the iPhone's own keyboard down.
      expect(weight.getAttribute("inputmode")).toBe("none");
      expect(byLabel("Barbell bench press reps 1")!.getAttribute("inputmode")).toBe("none");
      act(() => weight.focus());
      expect(pad.dataset.open).toBe("true");
      act(() => next.click());
      expect(document.activeElement).toBe(byLabel("Barbell bench press reps 1"));
      act(() => byLabel<HTMLInputElement>("Barbell bench press reps 2")!.focus());
      expect(next.disabled).toBe(true);
      act(() => done.click());
      expect(document.activeElement).toBe(document.body);
      expect(pad.dataset.open).toBe("false");
    } finally { view.unmount(); }
  });

  it("has no lbs/kg switch and no workout-wide notes, only notes per exercise", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      expect(byLabel("Workout notes")).toBeNull();
      const cards = document.querySelectorAll("[data-testid='workout-add-exercise']")[0].closest(".tr-logger")!;
      const notes = [...cards.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Notes");
      expect(notes.length).toBeGreaterThan(0);
      expect(notes.every(b => b.closest(".tr-logger-head, .tr-logger-tools") === null)).toBe(true);
      expect(document.querySelector(".tr-unitswitch")).toBeNull();
      expect(byLabel("Pounds")).toBeNull();
      expect(byLabel("Kilograms")).toBeNull();
    } finally { view.unmount(); }
  });

  it("changing the unit in Settings converts typed, accepted and hinted weights, and returns exactly", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      typeInto(byLabel<HTMLInputElement>("Barbell bench press weight 1")!, "31");
      act(() => setUnitPreference("lb"));
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 1")!.value).toBe("68.5");
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 2")!.placeholder).toBe("61.5");
      // Accept the hint while in lbs: that row must follow the next switch too.
      act(() => byLabel("Complete set 2")!.click());
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 2")!.value).toBe("61.5");
      act(() => setUnitPreference("kg"));
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 1")!.value).toBe("31");
      expect(byLabel<HTMLInputElement>("Barbell bench press weight 2")!.value).toBe("28");
      const draft = (JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as Training).draft!;
      expect(draft.unit).toBe("kg");
      expect(draft.lifts[0].rows.every(r => r.unit === undefined || r.unit === "kg")).toBe(true);
    } finally { view.unmount(); }
  });

  it("undoing a set removal after a unit switch restores it in the new unit", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      typeInto(byLabel<HTMLInputElement>("Barbell bench press weight 1")!, "100");
      act(() => byLabel("Delete set 1")!.click());
      act(() => setUnitPreference("lb"));
      act(() => document.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]')!.click());
      const draft = (JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as Training).draft!;
      expect(draft.unit).toBe("lb");
      expect(draft.lifts[0].rows).toHaveLength(2);
      expect(draft.lifts[0].rows[0].weight).toBe("220.5");
      expect(draft.lifts[0].rows[0].unit ?? draft.unit).toBe("lb");
    } finally { view.unmount(); }
  });

  it("the header strip counts duration, volume and sets, and leaves warm-ups out of the volume", () => {
    const draft = seed();
    const [first, second] = draft.lifts[0].rows;
    Object.assign(first, { kind: "warmup", weight: "20", reps: "10", done: new Date().toISOString() });
    Object.assign(second, { weight: "50", reps: "8", done: new Date().toISOString() });
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      const stats = [...document.querySelectorAll(".tr-stats > div")];
      expect(stats.map(s => s.querySelector("dt")!.textContent)).toEqual(["Duration", "Volume", "Sets"]);
      expect(stats[0].querySelector("dd")!.textContent).toMatch(/^1:0\d$/);
      expect(stats[2].querySelector(".sr-only")!.textContent).toBe("2 of 2 sets");
      expect(draftVolume(draft)).toBe(400);
    } finally { view.unmount(); }
  });

  it("each row shows the same set from last time, and a dash when last time had fewer sets", () => {
    const draft = seed();
    draft.lifts[0].rows.push({ ...draft.lifts[0].rows[1], id: "third" });
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), sessions: [prevSession()], draft }));
    const view = renderLogger();
    try {
      openLogger();
      expect([...document.querySelectorAll(".tr-prev")].map(p => p.textContent)).toEqual(["30 × 10", "28 × 8", "–"]);
    } finally { view.unmount(); }
  });

  it("rest is set for the whole exercise, and one set can still have its own", () => {
    seed();
    const view = renderLogger();
    try {
      openLogger();
      const rest = () => document.querySelector(".tr-lift-rest")!;
      expect(document.querySelectorAll(".tr-lift-rest")).toHaveLength(1);
      expect(rest().textContent).toBe("Rest timer1:30");
      act(() => byLabel("Set 2 actions")!.click());
      act(() => document.querySelector<HTMLButtonElement>('.tr-kind-menu [data-kind="rest"]')!.click());
      typeInto(document.querySelector<HTMLInputElement>(".tr-rest-pick .tr-rest-input")!, "300");
      act(() => { document.querySelector(".tr-rest-pick form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      const saved = JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft.lifts[0].rows;
      expect(saved.map((r: { rest: number }) => r.rest)).toEqual([90, 180]);
      expect(rest().textContent).toBe("Rest timer1:30–3:00");
    } finally { view.unmount(); }
  });

  it("a length sets every set at once on the wheel and leaves the running rest alone", async () => {
    const draft = seed(90);
    const view = renderLogger();
    try {
      openLogger();
      const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft as Draft;
      const rests = () => stored().lifts[0].rows.map(r => r.rest);
      act(() => document.querySelector<HTMLButtonElement>(".tr-lift-rest")!.click());
      turnWheel("3:00");
      expect(rests()).toEqual([90, 90]);
      await act(() => new Promise(done => setTimeout(done, 220)));
      expect(rests()).toEqual([180, 180]);
      const every = document.querySelector<HTMLButtonElement>(".tr-rest-every")!;
      act(() => every.click());
      expect(every.getAttribute("aria-checked")).toBe("false");
      turnWheel("3:15");
      await act(() => new Promise(done => setTimeout(done, 220)));
      expect([...rests()].sort()).toEqual([180, 195]);
      act(() => every.click());
      expect(rests()).toEqual([195, 195]);
      expect(stored().timer).toEqual(draft.timer);
    } finally { view.unmount(); }
  });

  it("opening the wheel keeps an odd length, and Done takes the length it shows", async () => {
    const draft = seed();
    draft.lifts[0].rows = draft.lifts[0].rows.map(r => ({ ...r, rest: 140 }));
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      const stored = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).draft as Draft;
      act(() => document.querySelector<HTMLButtonElement>(".tr-lift-rest")!.click());
      expect(document.querySelector(".tr-wheel [data-on]")!.textContent).toBe("2:20");
      act(() => { document.querySelector(".tr-wheel > div")!.dispatchEvent(new Event("scroll")); });
      await act(() => new Promise(done => setTimeout(done, 220)));
      expect(stored().lifts[0].rows.map(r => r.rest)).toEqual([140, 140]);
      // Done does not wait for the wheel to settle, and a wheel still rolling changes nothing after it.
      turnWheel("2:45");
      act(() => { document.querySelector(".tr-rest-pick form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      if (document.querySelector(".tr-wheel")) turnWheel("1:00");
      await act(() => new Promise(done => setTimeout(done, 220)));
      expect(stored().lifts[0].rows.map(r => r.rest)).toEqual([165, 165]);
      expect(stored().timer).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("the plates line is there only while there is a weight to load", () => {
    const draft = seed();
    draft.lifts[0].rows = draft.lifts[0].rows.map(r => ({ id: r.id, kind: r.kind, rest: r.rest, weight: "", reps: "" }));
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    const view = renderLogger();
    try {
      openLogger();
      expect(document.querySelector(".tr-load")).toBeNull();
      typeInto(byLabel<HTMLInputElement>("Barbell bench press weight 1")!, "60");
      expect(document.querySelector(".tr-load")!.textContent).toContain("per side");
    } finally { view.unmount(); }
  });
});
