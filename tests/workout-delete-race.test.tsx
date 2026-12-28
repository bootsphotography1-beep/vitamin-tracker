// @vitest-environment happy-dom
/**
 * Regression: set/exercise deletion was delayed 230 ms for the exit animation,
 * which let Finish race the delete, allowed double-delete, left empty lifts,
 * and posted a stale Undo after discard. Deletion is now instant against the
 * current draft; the eased collapse is a non-interactive ghost.
 *
 * The "batched save races" block covers the sibling race: snapshot-based
 * save/finish overwriting concurrent HR auto-logs, rest timers, deletes and
 * discards that land in the same React batch. Mutations now apply to the
 * latest draft inside the updater, and Finish decides against it too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import {
  equipment,
  initialTraining,
  newLift,
  newRow,
  type Draft,
  type Training,
} from "../src/lib/train/workout";
import type { ExerciseSlot, WorkoutSession } from "../src/lib/train/types";
import { mockHeartRate } from "../src/lib/train/heartRateMock";

const BENCH = "barbell-bench-press";
const SQUAT = "barbell-back-squat";

type LoggedSets = WorkoutSession["exercises"][number]["sets"];

function prevSession(sets?: LoggedSets): WorkoutSession {
  return {
    id: "prev-1",
    startedAt: "2026-12-01T09:00:00Z",
    endedAt: "2026-12-01T10:00:00Z",
    date: "2026-12-01",
    exercises: [{
      exerciseId: BENCH,
      sets: sets ?? [
        { id: "ps1", kind: "working", load: { amount: 30, unit: "kg" }, reps: 10, completedAt: "2026-12-01T09:10:00Z" },
      ],
    }],
    deload: false,
    updatedAt: "2026-12-01T10:00:00Z",
    editVersion: 1,
    deletedAt: null,
  };
}

function makeSlot(exerciseId: string, sets: number): ExerciseSlot {
  return {
    id: "slot-" + exerciseId, exerciseId, role: "main", sets,
    reps: { min: 8, max: 12 }, restSeconds: 90, targetRir: 2, progression: "double",
  };
}

function makeDraft(liftCount = 1, rowsPerLift = 2, timer?: Draft["timer"]): Draft {
  const lifts = Array.from({ length: liftCount }, (_, i) =>
    newLift(i === 0 ? BENCH : SQUAT, makeSlot(i === 0 ? BENCH : SQUAT, rowsPerLift)));
  return {
    id: "draft-1", name: "Full body A", unit: "kg", start: Date.now() - 60_000,
    lifts, timer,
  };
}

function seed(draft: Draft, opts?: { sessions?: WorkoutSession[]; heartRate?: Training["settings"]["heartRate"] }) {
  const training: Training = {
    ...initialTraining(),
    sessions: opts?.sessions ?? [prevSession()],
    draft,
    settings: { ...initialTraining().settings, unit: "kg", equipment: [...equipment], excludedExercises: [], restTimerSound: false,
      ...(opts?.heartRate ? { heartRate: opts.heartRate } : {}) },
  };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
}

function renderLogger(): { root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(createElement(PremiumProvider, null,
      createElement(AppStateProvider, null,
        createElement(UndoToastProvider, null,
          createElement(TrainingProvider, { suspended: false }, createElement("div"))))));
  });
  return { root, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

function readDraft(): Draft | undefined {
  const raw = localStorage.getItem(COACH_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Training).draft : undefined;
}

function byLabel<T extends Element = HTMLElement>(label: string): T | null {
  return document.querySelector<T>(`[aria-label="${label}"]`);
}

function click(el: Element | null) {
  expect(el, "element should exist").toBeTruthy();
  act(() => { (el as HTMLElement).click(); });
}

function sleep(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

/** The interactive element with this aria-label; leaving ghosts are inert. */
function byLabelLive<T extends Element = HTMLElement>(label: string): T | null {
  return [...document.querySelectorAll<T>(`[aria-label="${label}"]`)]
    .find(el => !el.closest("[inert]")) ?? null;
}

function addSetButton(): HTMLButtonElement | null {
  return [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.textContent?.includes("Add set")) ?? null;
}

/** Labels of the interactive set-action buttons, in display order. */
function interactiveSetLabels(): string[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button[aria-label$=" actions"]')]
    .filter(b => !b.closest("[inert]"))
    .map(b => b.getAttribute("aria-label")!);
}

/** Weight-input placeholder hints of the interactive rows, in display order. */
function interactiveWeightHints(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".tr-set")]
    .filter(el => !el.closest("[inert]"))
    .map(el => (el.querySelector("input") as HTMLInputElement | null)?.placeholder ?? "");
}

function openLogger() {
  const main = document.querySelector<HTMLButtonElement>(".tr-bubble-main");
  expect(main, "minimized bubble should be showing").toBeTruthy();
  act(() => main!.click());
}

/** Delete a set via its actions sheet (Set N actions → Delete set). */
function deleteSetViaSheet(setNumber: number) {
  click(byLabelLive(`Set ${setNumber} actions`));
  const del = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.textContent?.trim() === "Delete set");
  click(del ?? null);
}

/** Remove an exercise via its actions sheet (Options for X → Remove exercise). */
function removeExerciseViaSheet(exerciseName: string) {
  click(byLabel(`Options for ${exerciseName}`));
  const del = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.textContent?.trim() === "Remove exercise");
  click(del ?? null);
}

function undoToastAction(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]');
}

/** Type into a controlled input the way a user would: native setter + input event. */
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function readTrainingState(): Training {
  return JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!) as Training;
}

function finishButton(): HTMLButtonElement {
  const btn = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.textContent?.trim() === "Finish");
  expect(btn, "Finish button should exist").toBeTruthy();
  return btn!;
}

/** Capacitor health-plugin bridge tests can emit heart-rate readings into. */
function healthBridge() {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    addListener: (event: string, receive: (data: unknown) => void) => {
      const entries = listeners.get(event) ?? new Set<(data: unknown) => void>();
      entries.add(receive);
      listeners.set(event, entries);
      return Promise.resolve({ remove: () => entries.delete(receive) });
    },
    emit(event: string, data: unknown) { listeners.get(event)?.forEach(handler => handler(data)); },
    startHeartRate: () => Promise.resolve(),
    stopHeartRate: () => Promise.resolve(),
    startWatchHeartRate: () => Promise.resolve(),
    latestRestingHeartRate: () => Promise.resolve({ restingBpm: 68 }),
    heartRateStatus: () => Promise.resolve({ needsRequest: false }),
  };
}

function stubHealthPlugin(health: ReturnType<typeof healthBridge>) {
  vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: health } });
}

/** Emit one mock heart-rate set inside the current act so the detector auto-logs the target row. */
function emitHrSet(health: ReturnType<typeof healthBridge>) {
  const now = vi.spyOn(Date, "now");
  try {
    for (const reading of mockHeartRate({ start: Date.now(), sets: 1 })) {
      now.mockReturnValue(reading.t);
      health.emit("heartRate", reading);
    }
  } finally {
    now.mockRestore();
  }
}

/**
 * Invoke a React handler directly through the element's internal props instead
 * of dispatching a DOM event. A real dispatch flushes React's queue at dispatch
 * end inside act(), which would commit the batched HR updates before this
 * handler runs and serialize the race this block exists to prove. Calling the
 * handler directly queues its update in the same batch, behind the HR ones.
 */
function reactHandler<K extends string>(el: Element, name: K): (...args: unknown[]) => void {
  const key = Object.keys(el).find(k => k.startsWith("__reactProps$"));
  expect(key, "element should carry React props").toBeTruthy();
  const props = (el as unknown as Record<string, Record<string, unknown>>)[key!];
  const handler = props[name] as (...args: unknown[]) => void;
  expect(typeof handler, `handler ${name} should exist`).toBe("function");
  return handler;
}

describe("workout delete race conditions", () => {
  beforeEach(() => {
    localStorage.clear();
    // Full motion for every test in this file: the exit ghost and its 230 ms
    // timer are live, so the races below are exercised for real.
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    const proto = Element.prototype as unknown as Record<string, unknown>;
    if (typeof proto.animate !== "function") {
      proto.animate = () => ({ cancel() {}, finish() {}, onfinish: null });
    }
    if (typeof proto.getAnimations !== "function") proto.getAnimations = () => [];
  });
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("deletion is instant: the draft updates in the same tick, no 230 ms delay", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      expect(readDraft()!.lifts[0].rows).toHaveLength(2);
      deleteSetViaSheet(1);
      // Immediately after the click — no waiting — the row is gone from the draft.
      const draft = readDraft()!;
      expect(draft.lifts[0].rows).toHaveLength(1);
      expect(document.body.textContent).toContain("Set removed");
    } finally { view.unmount(); }
  });

  it("deleting the last row removes the whole lift (no empty lifts left behind)", () => {
    seed(makeDraft(1, 1));
    const view = renderLogger();
    try {
      openLogger();
      expect(readDraft()!.lifts).toHaveLength(1);
      deleteSetViaSheet(1);
      const draft = readDraft()!;
      expect(draft.lifts).toHaveLength(0);
      expect(document.body.textContent).toContain("Exercise removed");
    } finally { view.unmount(); }
  });

  it("double-delete guard: two rapid deletes remove only one row", () => {
    seed(makeDraft(1, 3));
    const view = renderLogger();
    try {
      openLogger();
      // Fire two deletes in the same tick (before re-render).
      const setBtn = byLabel("Set 1 actions");
      act(() => {
        (setBtn as HTMLElement).click();
      });
      const del = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Delete set");
      act(() => {
        (del as HTMLElement).click();
        (del as HTMLElement).click();
      });
      const draft = readDraft()!;
      expect(draft.lifts[0].rows).toHaveLength(2);
    } finally { view.unmount(); }
  });

  it("undo restores exactly once — a second undo is a no-op (no duplication)", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1);
      expect(readDraft()!.lifts[0].rows).toHaveLength(1);
      const undo = undoToastAction();
      expect(undo).toBeTruthy();
      act(() => undo!.click());
      expect(readDraft()!.lifts[0].rows).toHaveLength(2);
      // After undo the toast is closing/disabled — it cannot fire again.
      const after = undoToastAction();
      if (after) {
        expect(after.disabled).toBe(true);
      }
      // Data stays correct: still exactly 2 rows, no duplication.
      expect(readDraft()!.lifts[0].rows).toHaveLength(2);
    } finally { view.unmount(); }
  });

  it("undo after discard does not resurrect a stale pre-delete draft", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1);
      expect(readDraft()!.lifts[0].rows).toHaveLength(1);
      // Minimize the logger so the bubble (with its discard X) shows.
      const minimize = byLabel("Minimize");
      act(() => { (minimize as HTMLElement).click(); });
      // Discard the workout (bubble X).
      const x = document.querySelector<HTMLButtonElement>(".tr-bubble-x");
      expect(x).toBeTruthy();
      act(() => x!.click());
      expect(readDraft()).toBeUndefined();
      // The discard toast replaced the delete toast. Find the active (not
      // closing/disabled) undo button — the old toast may still be animating out.
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="undo-toast-action"]')];
      const undo = buttons.find(b => !b.disabled);
      expect(undo).toBeTruthy();
      act(() => undo!.click());
      const draft = readDraft()!;
      expect(draft).toBeTruthy();
      expect(draft.lifts[0].rows).toHaveLength(1);
    } finally { view.unmount(); }
  });

  it("deleting a row with an active rest timer clears the timer", () => {
    const draft = makeDraft(1, 2);
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: 90, endAt: Date.now() + 90_000 };
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      expect(readDraft()!.timer).toBeTruthy();
      deleteSetViaSheet(1);
      expect(readDraft()!.timer).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("finish after delete sees the current draft (no stale rows in the session)", () => {
    // Two rows, both completed so finishDraft succeeds.
    const draft = makeDraft(1, 2);
    const now = new Date().toISOString();
    draft.lifts[0].rows = draft.lifts[0].rows.map(r => ({
      ...r, weight: "30", reps: "10", done: now,
    }));
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      // Delete set 2, then immediately Finish.
      deleteSetViaSheet(2);
      expect(readDraft()!.lifts[0].rows).toHaveLength(1);
      const finishBtn = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Finish");
      act(() => finishBtn!.click());
      // The session should have been recorded with only the remaining row.
      const raw = localStorage.getItem(COACH_STORAGE_KEY);
      const training = JSON.parse(raw!) as Training;
      expect(training.draft).toBeUndefined();
      expect(training.sessions).toHaveLength(2); // prev + new
      const session = training.sessions[1];
      expect(session.exercises[0].sets).toHaveLength(1);
    } finally { view.unmount(); }
  });

  it("rapid double-finish records only one session", () => {
    const draft = makeDraft(1, 1);
    const now = new Date().toISOString();
    draft.lifts[0].rows = draft.lifts[0].rows.map(r => ({
      ...r, weight: "30", reps: "10", done: now,
    }));
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      const finishBtn = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Finish");
      act(() => {
        finishBtn!.click();
        finishBtn!.click();
      });
      const raw = localStorage.getItem(COACH_STORAGE_KEY);
      const training = JSON.parse(raw!) as Training;
      // prev + exactly one new session
      expect(training.sessions).toHaveLength(2);
    } finally { view.unmount(); }
  });

  it("rest-is-up state clears when a new rest timer starts", () => {
    // Start with a timer that has already ended.
    const draft = makeDraft(1, 2);
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: 1, endAt: Date.now() - 100 };
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      // Wait for the rest-end effect to fire and set restEndedFor.
      act(() => { /* let effects flush */ });
      // The rest bar should show "Rest is up".
      expect(document.querySelector("[data-testid='workout-rest-bar']")!.textContent).toContain("Rest is up");
      // Now complete a set, which starts a new rest timer.
      const check = byLabel("Complete set 2");
      act(() => { (check as HTMLElement).click(); });
      // "Rest is up" should be cleared — a new timer is running.
      expect(document.querySelector("[data-testid='workout-rest-bar']")!.textContent).toMatch(/\d:\d\d/);
      expect(document.querySelector(".tr-logger")!.textContent).not.toContain("Rest is up");
    } finally { view.unmount(); }
  });

  it("leaving ghost is non-interactive: pointer-events none via data-leaving", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1);
      // The ghost may still be mounted for the collapse animation.
      const leaving = document.querySelector("[data-leaving]");
      if (leaving) {
        expect(leaving.getAttribute("inert")).toBe("");
        expect(leaving.getAttribute("aria-hidden")).toBe("true");
      }
      // The data already reflects the deletion regardless of the ghost.
      expect(readDraft()!.lifts[0].rows).toHaveLength(1);
    } finally { view.unmount(); }
  });

  it("removing an exercise via the actions sheet is instant and undoable", () => {
    seed(makeDraft(2, 2));
    const view = renderLogger();
    try {
      openLogger();
      expect(readDraft()!.lifts).toHaveLength(2);
      removeExerciseViaSheet("Barbell bench press");
      expect(readDraft()!.lifts).toHaveLength(1);
      expect(document.body.textContent).toContain("Exercise removed");
      const undo = undoToastAction();
      act(() => undo!.click());
      expect(readDraft()!.lifts).toHaveLength(2);
    } finally { view.unmount(); }
  });

  it("delete then Add set immediately never resurrects the deleted row", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      const before = readDraft()!;
      const deletedId = before.lifts[0].rows[0].id;
      const survivorId = before.lifts[0].rows[1].id;
      deleteSetViaSheet(1);
      // Still inside the 230 ms exit window: the ghost row is on screen.
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      click(addSetButton());
      const rows = readDraft()!.lifts[0].rows;
      expect(rows).toHaveLength(2);
      expect(rows[0].id).toBe(survivorId);
      expect(rows[1].id).not.toBe(deletedId);
      expect(rows[1].id).not.toBe(survivorId);
      // Interactive rows renumber from the real lift, ghost excluded.
      expect(interactiveSetLabels()).toEqual(["Set 1 actions", "Set 2 actions"]);
    } finally { view.unmount(); }
  });

  it("completing the surviving set during the exit writes only real rows", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      const survivorId = readDraft()!.lifts[0].rows[1].id;
      deleteSetViaSheet(1);
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      click(byLabelLive("Complete set 1"));
      const draft = readDraft()!;
      expect(draft.lifts[0].rows).toHaveLength(1);
      expect(draft.lifts[0].rows[0].id).toBe(survivorId);
      expect(draft.lifts[0].rows[0].done).toBeTruthy();
      expect(draft.timer?.id).toBe(survivorId);
    } finally { view.unmount(); }
  });

  it("row labels and hint placeholders do not jump during the exit", async () => {
    const history: LoggedSets = [
      { id: "ps1", kind: "working", load: { amount: 40, unit: "kg" }, reps: 12, completedAt: "2026-12-01T09:05:00Z" },
      { id: "ps2", kind: "working", load: { amount: 35, unit: "kg" }, reps: 10, completedAt: "2026-12-01T09:10:00Z" },
      { id: "ps3", kind: "working", load: { amount: 30, unit: "kg" }, reps: 8, completedAt: "2026-12-01T09:15:00Z" },
    ];
    seed(makeDraft(1, 3), { sessions: [prevSession(history)] });
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1);
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      const duringLabels = interactiveSetLabels();
      const duringHints = interactiveWeightHints();
      await act(async () => { await sleep(350); });
      expect(document.querySelector("[data-leaving]")).toBeFalsy();
      // What the exit showed must be exactly what the settled list shows.
      expect(interactiveSetLabels()).toEqual(duringLabels);
      expect(interactiveWeightHints()).toEqual(duringHints);
      expect(duringLabels).toEqual(["Set 1 actions", "Set 2 actions"]);
    } finally { view.unmount(); }
  });

  it("heart-rate target identity stays pressed while a row exits", async () => {
    const draft = makeDraft(1, 2);
    draft.activeLiftId = draft.lifts[0].id;
    seed(draft, { heartRate: { source: "watch" } });
    const view = renderLogger();
    try {
      openLogger();
      const label = "Auto-log sets for Barbell bench press";
      expect(byLabel(label)?.getAttribute("aria-pressed")).toBe("true");
      deleteSetViaSheet(1);
      // The display lift is a copy during the exit; identity must not blink.
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      expect(byLabel(label)?.getAttribute("aria-pressed")).toBe("true");
      await act(async () => { await sleep(350); });
      expect(byLabel(label)?.getAttribute("aria-pressed")).toBe("true");
    } finally { view.unmount(); }
  });

  it("deleting the final row collapses the whole lift, parent included", async () => {
    seed(makeDraft(1, 1));
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1);
      expect(readDraft()!.lifts).toHaveLength(0);
      // The whole lift is the ghost now: its Add set button sits inside an
      // inert, collapsing container — the parent is not left interactive.
      const add = addSetButton();
      expect(add).toBeTruthy();
      const ghost = add!.closest("[data-leaving]");
      expect(ghost).toBeTruthy();
      expect(ghost!.getAttribute("inert")).toBe("");
      expect(ghost!.getAttribute("data-open")).toBe("false");
      await act(async () => { await sleep(350); });
      expect(document.querySelector("[data-leaving]")).toBeFalsy();
      expect(addSetButton()).toBeFalsy();
      // An empty workout is just its header and Add exercise.
      expect(document.body.textContent).not.toContain("Ready when you are");
      expect(document.querySelector("[data-testid='workout-add-exercise']")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("a stale exit timer never clears a subsequent exit's ghost", async () => {
    seed(makeDraft(1, 3));
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1); // exit A, timer due at +230 ms
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      await act(async () => { await sleep(160); });
      deleteSetViaSheet(1); // exit B; A's timer must be disarmed
      await act(async () => { await sleep(140); }); // ~300 ms since A
      // B's ghost is still mounted — A's stale timer must not have cleared it.
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      expect(readDraft()!.lifts[0].rows).toHaveLength(1);
      await act(async () => { await sleep(300); }); // past B's own 230 ms
      expect(document.querySelector("[data-leaving]")).toBeFalsy();
    } finally { view.unmount(); }
  });

  it("undo during the exit restores the row interactive immediately", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      deleteSetViaSheet(1);
      expect(document.querySelector("[data-leaving]")).toBeTruthy();
      const undo = undoToastAction();
      expect(undo).toBeTruthy();
      act(() => undo!.click());
      // Data restored and the ghost gone at once — no inert row left behind.
      expect(readDraft()!.lifts[0].rows).toHaveLength(2);
      expect(document.querySelector("[data-leaving]")).toBeFalsy();
      expect(byLabelLive("Set 1 actions")).toBeTruthy();
      // The restored row is fully live: completing it works through the UI.
      click(byLabelLive("Complete set 1"));
      const rows = readDraft()!.lifts[0].rows;
      expect(rows).toHaveLength(2);
      expect(rows[0].done).toBeTruthy();
    } finally { view.unmount(); }
  });
});

describe("workout batched save races", () => {
  // Same full-motion environment as the delete-race block above: several of
  // these races batch a delete (and its exit ghost) with another action.
  beforeEach(() => {
    localStorage.clear();
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    const proto = Element.prototype as unknown as Record<string, unknown>;
    if (typeof proto.animate !== "function") {
      proto.animate = () => ({ cancel() {}, finish() {}, onfinish: null });
    }
    if (typeof proto.getAnimations !== "function") proto.getAnimations = () => [];
  });
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("a same-act edit never resurrects a discarded draft", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      click(byLabel("Minimize"));
      const input = byLabel<HTMLInputElement>("Barbell bench press weight 1")!;
      // Control: edits still dispatch while the logger is minimized, so the
      // race below exercises updater ordering, not a dead handler.
      act(() => typeInto(input, "20"));
      expect(readDraft()!.lifts[0].rows[0].weight).toBe("20");
      act(() => {
        // Discard and the edit land in one batch; the discard is queued first.
        (document.querySelector(".tr-bubble-x") as HTMLElement).click();
        typeInto(input, "40");
      });
      expect(document.body.textContent).toContain("Workout discarded");
      expect(readDraft()).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("a same-act edit builds on a concurrent HR auto-log instead of overwriting it", () => {
    const health = healthBridge();
    stubHealthPlugin(health);
    seed(makeDraft(1, 2), { heartRate: { source: "health" } });
    const view = renderLogger();
    try {
      openLogger();
      const input = byLabel<HTMLInputElement>("Barbell bench press weight 2")!;
      act(() => {
        emitHrSet(health); // auto-logs set 1 and starts its rest timer
        // Same batch, behind the HR updates: the edit handler still holds the
        // pre-HR render snapshot, so only a functional updater preserves both.
        reactHandler(input, "onChange")({ target: { value: "40" } });
      });
      const draft = readDraft()!;
      const [first, second] = draft.lifts[0].rows;
      expect(first.autoLogged).toBe(true);
      expect(first.done).toBeTruthy();
      expect(second.weight).toBe("40");
      expect(draft.timer?.id).toBe(first.id);
    } finally { view.unmount(); }
  });

  it("a same-act edit keeps the completion and rest timer of a concurrent set check", () => {
    const draft = makeDraft(1, 2);
    draft.lifts[0].rows[0] = { ...draft.lifts[0].rows[0], weight: "30", reps: "10" };
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      const input = byLabel<HTMLInputElement>("Barbell bench press weight 2")!;
      act(() => {
        (byLabel("Complete set 1") as HTMLElement).click();
        typeInto(input, "40");
      });
      const d = readDraft()!;
      const [first, second] = d.lifts[0].rows;
      expect(first.done).toBeTruthy();
      expect(second.weight).toBe("40");
      expect(d.timer?.id).toBe(first.id);
    } finally { view.unmount(); }
  });

  it("a same-act edit never resurrects a row deleted in the same batch", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger();
    try {
      openLogger();
      const survivorId = readDraft()!.lifts[0].rows[1].id;
      click(byLabelLive("Set 1 actions"));
      const input = byLabel<HTMLInputElement>("Barbell bench press weight 2")!;
      act(() => {
        const del = [...document.querySelectorAll<HTMLButtonElement>("button")]
          .find(b => b.textContent?.trim() === "Delete set")!;
        del.click();
        typeInto(input, "40");
      });
      const rows = readDraft()!.lifts[0].rows;
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(survivorId);
      expect(rows[0].weight).toBe("40");
    } finally { view.unmount(); }
  });

  it("an Add set in the same act as an HR auto-log keeps both changes", () => {
    const health = healthBridge();
    stubHealthPlugin(health);
    seed(makeDraft(1, 2), { heartRate: { source: "health" } });
    const view = renderLogger();
    try {
      openLogger();
      act(() => {
        emitHrSet(health);
        // Direct handler call keeps the add in the same batch as the HR log.
        reactHandler(addSetButton()!, "onClick")();
      });
      const rows = readDraft()!.lifts[0].rows;
      expect(rows).toHaveLength(3);
      expect(rows[0].autoLogged).toBe(true);
      expect(rows[0].done).toBeTruthy();
      expect(rows[2].id).not.toBe(rows[0].id);
      expect(rows[2].id).not.toBe(rows[1].id);
    } finally { view.unmount(); }
  });

  it("finish in the same act as an HR auto-log records the latest draft and shows the summary", () => {
    const health = healthBridge();
    stubHealthPlugin(health);
    seed(makeDraft(1, 1), { heartRate: { source: "health" } });
    const view = renderLogger();
    try {
      openLogger();
      const finish = finishButton();
      act(() => {
        emitHrSet(health); // auto-logs the only row with hint values
        finish.click();    // same batch: finish must see the HR-logged row
      });
      const training = readTrainingState();
      expect(training.draft).toBeUndefined();
      expect(training.sessions).toHaveLength(2);
      const sets = training.sessions[1].exercises[0].sets;
      expect(sets).toHaveLength(1);
      expect(sets[0].reps).toBe(10);
      expect(sets[0].load).toEqual({ amount: 30, unit: "kg" });
      expect(document.querySelector(".tr-completion")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("finish in the same act as a delete records nothing and offers Add exercise, not a summary", () => {
    const draft = makeDraft(1, 1);
    const now = new Date().toISOString();
    draft.lifts[0].rows = draft.lifts[0].rows.map(r => ({ ...r, weight: "30", reps: "10", done: now }));
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      click(byLabelLive("Set 1 actions"));
      const finish = finishButton();
      act(() => {
        const del = [...document.querySelectorAll<HTMLButtonElement>("button")]
          .find(b => b.textContent?.trim() === "Delete set")!;
        del.click();   // removes the final row, then the whole lift
        finish.click(); // same batch: finish must see the empty draft
      });
      const training = readTrainingState();
      expect(training.sessions).toHaveLength(1);
      expect(training.draft).toBeTruthy();
      expect(training.draft!.lifts).toHaveLength(0);
      expect(document.querySelector(".tr-completion")).toBeFalsy();
      // The rejected finish took the invalid path: the Add exercise sheet opened.
      expect(document.querySelector(".tr-picker")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("a finish rejected by a same-act discard records nothing and shows no summary", () => {
    const draft = makeDraft(1, 1);
    const now = new Date().toISOString();
    draft.lifts[0].rows = draft.lifts[0].rows.map(r => ({ ...r, weight: "30", reps: "10", done: now }));
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      click(byLabel("Minimize"));
      act(() => {
        (document.querySelector(".tr-bubble-x") as HTMLElement).click();
        finishButton().click();
      });
      const training = readTrainingState();
      expect(training.draft).toBeUndefined();
      expect(training.sessions).toHaveLength(1);
      expect(document.querySelector(".tr-completion")).toBeFalsy();
      // Control: undoing the discard restores the draft, and Finish then works —
      // so the rejection above came from the discard winning the batch.
      const undo = undoToastAction();
      expect(undo).toBeTruthy();
      act(() => undo!.click());
      expect(readDraft()).toBeTruthy();
      act(() => finishButton().click());
      const after = readTrainingState();
      expect(after.draft).toBeUndefined();
      expect(after.sessions).toHaveLength(2);
      expect(document.querySelector(".tr-completion")).toBeTruthy();
    } finally { view.unmount(); }
  });
});
