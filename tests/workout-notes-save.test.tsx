// @vitest-environment happy-dom
/**
 * Regression: the Notes form read `new FormData(e.currentTarget)` inside the
 * deferred `patch` → `save` → `setData` updater. React clears `currentTarget`
 * after dispatch and may replay an updater (StrictMode double-invoke, batched
 * re-render), so the read lands on `null` and the note is lost or corrupted.
 *
 * These tests render the actual Workout through the provider tree, open the
 * Notes sheet, type a padded note, submit, and assert the trimmed value is
 * persisted in the draft with surrounding rows intact. The deferred case wraps
 * the tree in StrictMode and queues a separate state update in the same act
 * before the form submit, forcing the updater to run after event dispatch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, StrictMode } from "react";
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
  type Draft,
  type Training,
} from "../src/lib/train/workout";
import type { ExerciseSlot, WorkoutSession } from "../src/lib/train/types";

const BENCH = "barbell-bench-press";
const SQUAT = "barbell-back-squat";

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

function makeDraft(liftCount = 1, rowsPerLift = 2): Draft {
  const lifts = Array.from({ length: liftCount }, (_, i) =>
    newLift(i === 0 ? BENCH : SQUAT, makeSlot(i === 0 ? BENCH : SQUAT, rowsPerLift)));
  return {
    id: "draft-1", name: "Full body A", unit: "kg", start: Date.now() - 60_000,
    lifts,
  };
}

function seed(draft: Draft) {
  const training: Training = {
    ...initialTraining(),
    sessions: [prevSession()],
    draft,
    settings: { ...initialTraining().settings, unit: "kg", equipment: [...equipment], excludedExercises: [], restTimerSound: false },
  };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
}

function renderLogger(strict = false): { root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const tree = createElement(PremiumProvider, null,
    createElement(AppStateProvider, null,
      createElement(UndoToastProvider, null,
        createElement(TrainingProvider, { suspended: false }, createElement("div")))));
  act(() => {
    root.render(strict ? createElement(StrictMode, null, tree) : tree);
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

function openLogger() {
  const main = document.querySelector<HTMLButtonElement>(".tr-bubble-main");
  expect(main, "minimized bubble should be showing").toBeTruthy();
  act(() => main!.click());
}

/** The Notes button inside a lift's action row. */
function notesButton(liftIndex = 0): HTMLButtonElement | null {
  const cards = [...document.querySelectorAll<HTMLElement>(".tr-lift")];
  const card = cards[liftIndex];
  if (!card) return null;
  return [...card.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.textContent?.includes("Notes")) ?? null;
}

/** The textarea inside the open Notes sheet. */
function notesTextarea(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>('.tr-sheet textarea[name="note"]');
}

/** The Done (submit) button inside the Notes sheet form. */
function notesDoneButton(): HTMLButtonElement | null {
  const form = document.querySelector<HTMLFormElement>(".tr-sheet form");
  if (!form) return null;
  return form.querySelector<HTMLButtonElement>('button[type="submit"], button.tr-primary');
}

/** Type into a textarea the way a user would: native setter + input event. */
function typeIntoTextarea(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Type into a controlled input the way a user would: native setter + input event. */
function typeIntoInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function openNotes(liftIndex = 0) {
  click(notesButton(liftIndex));
  const textarea = notesTextarea();
  expect(textarea, "Notes sheet textarea should be visible").toBeTruthy();
  return textarea!;
}

describe("workout notes save", () => {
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

  it("saves a trimmed note to the persisted draft and reopens with it, rows intact", () => {
    seed(makeDraft(2, 3));
    const view = renderLogger();
    try {
      openLogger();
      const before = readDraft()!;
      const benchRowIds = before.lifts[0].rows.map(r => r.id);
      const squatRowIds = before.lifts[1].rows.map(r => r.id);

      // Open Notes for the first lift, type a padded note, submit.
      const textarea = openNotes(0);
      act(() => typeIntoTextarea(textarea, "  felt strong today  "));
      click(notesDoneButton());

      // The persisted draft has the trimmed note on the first lift only.
      const after = readDraft()!;
      expect(after.lifts[0].note).toBe("felt strong today");
      expect(after.lifts[1].note).toBeUndefined();

      // Surrounding rows are untouched: same ids, same count, same order.
      expect(after.lifts[0].rows.map(r => r.id)).toEqual(benchRowIds);
      expect(after.lifts[1].rows.map(r => r.id)).toEqual(squatRowIds);
      expect(after.lifts).toHaveLength(2);

      // Reopen Notes: the textarea's defaultValue reflects the persisted draft.
      const reopened = openNotes(0);
      expect(reopened.defaultValue).toBe("felt strong today");
    } finally { view.unmount(); }
  });

  it("saves an empty note as an empty string (clearing a previous note)", () => {
    const draft = makeDraft(1, 2);
    draft.lifts[0].note = "old note";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      const textarea = openNotes(0);
      expect(textarea.value).toBe("old note");
      act(() => typeIntoTextarea(textarea, "   "));
      click(notesDoneButton());
      expect(readDraft()!.lifts[0].note).toBe("");
    } finally { view.unmount(); }
  });

  it("StrictMode + same-act queued state update before submit still persists the trimmed note", () => {
    seed(makeDraft(2, 2));
    const view = renderLogger(true);
    try {
      openLogger();
      const before = readDraft()!;
      const benchRowIds = before.lifts[0].rows.map(r => r.id);
      const squatRowIds = before.lifts[1].rows.map(r => r.id);

      // Open Notes for the first lift and type a padded note.
      const textarea = openNotes(0);
      act(() => typeIntoTextarea(textarea, "  deferred note  "));

      // In a single act: queue an unrelated state update (edit a weight on the
      // second lift) and then submit the Notes form. React batches both; the
      // setData updater for the note runs after event dispatch, when
      // e.currentTarget has already been cleared.
      const squatWeight = byLabel<HTMLInputElement>("Barbell back squat weight 1")!;
      const done = notesDoneButton()!;
      act(() => {
        typeIntoInput(squatWeight, "60");
        done.click();
      });

      const after = readDraft()!;
      // The note survived the deferred updater: trimmed, on the right lift.
      expect(after.lifts[0].note).toBe("deferred note");
      // The concurrently-queued weight edit also landed.
      expect(after.lifts[1].rows[0].weight).toBe("60");
      // Surrounding rows intact.
      expect(after.lifts[0].rows.map(r => r.id)).toEqual(benchRowIds);
      expect(after.lifts[1].rows.map(r => r.id)).toEqual(squatRowIds);

      // Reopen confirms the persisted value round-trips via defaultValue.
      const reopened = openNotes(0);
      expect(reopened.defaultValue).toBe("deferred note");
    } finally { view.unmount(); }
  });

  it("StrictMode alone (no concurrent update) still persists the trimmed note", () => {
    seed(makeDraft(1, 2));
    const view = renderLogger(true);
    try {
      openLogger();
      const textarea = openNotes(0);
      act(() => typeIntoTextarea(textarea, "  strict only  "));
      click(notesDoneButton());
      expect(readDraft()!.lifts[0].note).toBe("strict only");
      const reopened = openNotes(0);
      expect(reopened.defaultValue).toBe("strict only");
    } finally { view.unmount(); }
  });

  it("rapid close and reopen for another lift shows that lift's note, never stale text", () => {
    const draft = makeDraft(2, 2);
    draft.lifts[1].note = "squat cue";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      // Open Notes for the first lift and type without submitting.
      const textarea = openNotes(0);
      act(() => typeIntoTextarea(textarea, "unsaved bench text"));

      // Rapid reopen: the backdrop tap (close) and the second lift's Notes
      // button land back-to-back, so the sheet swaps straight from the first
      // lift's form to the second's. The Sheet keeps the outgoing children
      // mounted during its exit animation, so without a key on the form React
      // reuses the uncontrolled textarea and the first lift's typed text
      // shows through for the second lift.
      const backdrop = document.querySelector<HTMLElement>('[data-testid="motion-sheet-backdrop"]');
      const secondNotes = notesButton(1);
      expect(backdrop, "sheet backdrop should exist").toBeTruthy();
      expect(secondNotes, "second lift Notes button should exist").toBeTruthy();
      act(() => {
        backdrop!.click();
        secondNotes!.click();
      });

      // The reopened sheet belongs to the second lift: its own note, not the
      // first lift's unsubmitted text.
      const reopened = notesTextarea();
      expect(reopened, "Notes sheet should reopen for the second lift").toBeTruthy();
      expect(reopened!.value).toBe("squat cue");

      // Notes save as they are typed, so closing without Done keeps the text.
      const after = readDraft()!;
      expect(after.lifts[0].note).toBe("unsaved bench text");
      expect(after.lifts[1].note).toBe("squat cue");
    } finally { view.unmount(); }
  });
});
