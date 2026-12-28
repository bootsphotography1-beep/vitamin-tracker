// @vitest-environment happy-dom
/**
 * Notes are written on the page, in a line under the lift's title, and save
 * with every key. Leaving the field trims them. These tests render the actual
 * Workout through the provider tree and check the persisted draft, also under
 * StrictMode and with another edit queued in the same act.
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

/** The note line of a lift. */
function notesTextarea(liftIndex = 0): HTMLTextAreaElement | null {
  return document.querySelectorAll(".tr-lift")[liftIndex]?.querySelector<HTMLTextAreaElement>('textarea[name="note"]') ?? null;
}

/** While a note is being typed, its button reads Done. */
function notesDoneButton(): HTMLButtonElement | null {
  return [...document.querySelectorAll<HTMLButtonElement>(".tr-lift-tools button")].find(b => b.textContent === "Done") ?? null;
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
  const textarea = notesTextarea(liftIndex);
  expect(textarea, "note line should be on the page").toBeTruthy();
  expect(document.querySelector(".tr-sheet")).toBeNull();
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

      // Reopen Notes: the line holds the persisted draft.
      const reopened = openNotes(0);
      expect(reopened.value).toBe("felt strong today");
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
      // second lift) and then leave the note, which trims it. React batches both.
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

      // Reopen confirms the persisted value round-trips.
      const reopened = openNotes(0);
      expect(reopened.value).toBe("deferred note");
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
      expect(reopened.value).toBe("strict only");
    } finally { view.unmount(); }
  });

  it("going straight from one lift's note to another keeps both, each on its own lift", () => {
    const draft = makeDraft(2, 2);
    draft.lifts[1].note = "squat cue";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      const first = openNotes(0);
      act(() => typeIntoTextarea(first, "bench text "));
      const second = openNotes(1);
      expect(document.activeElement).toBe(second);
      expect(second.value).toBe("squat cue");
      const after = readDraft()!;
      expect(after.lifts[0].note).toBe("bench text");
      expect(after.lifts[1].note).toBe("squat cue");
    } finally { view.unmount(); }
  });
});
