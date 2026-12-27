// @vitest-environment happy-dom
/**
 * Behaviour tests for the workout live polish: quick −15/+15 s on a running
 * rest, the chime moved into a provider hook, workout and exercise notes that
 * save while typing, the Live Activity snapshot, and the native iOS wiring.
 *
 * Renders the actual Workout through the full provider tree, the same way
 * tests/workout-notes-save.test.tsx and tests/train-workout-logger.test.tsx do.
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
  readTraining,
  type Draft,
  type Training,
} from "../src/lib/train/workout";
import type { ExerciseSlot, WorkoutSession } from "../src/lib/train/types";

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
      ],
    }],
    deload: false,
    updatedAt: "2026-12-01T10:00:00Z",
    editVersion: 1,
    deletedAt: null,
  };
}

function makeSlot(exerciseId: string, sets: number, restSeconds = 90): ExerciseSlot {
  return {
    id: "slot-" + exerciseId, exerciseId, role: "main", sets,
    reps: { min: 8, max: 12 }, restSeconds, targetRir: 2, progression: "double",
  };
}

function makeDraft(rowsPerLift = 2, restSeconds = 90): Draft {
  const lift = newLift(BENCH, makeSlot(BENCH, rowsPerLift, restSeconds));
  return {
    id: "draft-1", name: "Full body A", unit: "kg", start: Date.now() - 60_000,
    lifts: [lift],
  };
}

function seed(draft: Draft, opts: { restTimerSound?: boolean } = {}) {
  const training: Training = {
    ...initialTraining(),
    sessions: [prevSession()],
    draft,
    settings: {
      ...initialTraining().settings, unit: "kg", equipment: [...equipment],
      excludedExercises: [], restTimerSound: opts.restTimerSound ?? true,
    },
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

function readTraining_(): Training {
  const raw = localStorage.getItem(COACH_STORAGE_KEY);
  return raw ? JSON.parse(raw) as Training : initialTraining();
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

function typeIntoInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function typeIntoTextarea(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Complete set 1 by clicking its check button (accepts the hint). */
function completeSet1() {
  const btn = byLabel("Complete set 1");
  expect(btn, "Complete set 1 button should exist").toBeTruthy();
  act(() => { btn!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}

// ─── Capacitor mock ────────────────────────────────────────────────────────

interface CapacitorMock {
  syncActivity: ReturnType<typeof vi.fn>;
  playRestChime: ReturnType<typeof vi.fn>;
  setRestEnd: ReturnType<typeof vi.fn>;
  getNotificationAccessStatus: ReturnType<typeof vi.fn>;
  requestNotificationAccess: ReturnType<typeof vi.fn>;
}

function installCapacitor(opts: {
  accessStatus?: "not_determined" | "authorized" | "denied" | "provisional";
  accessSupported?: boolean;
} = {}): CapacitorMock {
  const mock: CapacitorMock = {
    syncActivity: vi.fn().mockResolvedValue(undefined),
    playRestChime: vi.fn().mockResolvedValue(undefined),
    setRestEnd: vi.fn().mockResolvedValue(undefined),
    getNotificationAccessStatus: vi.fn().mockResolvedValue({
      supported: opts.accessSupported ?? true,
      status: opts.accessStatus ?? "not_determined",
      widgetKitAvailable: true,
    }),
    requestNotificationAccess: vi.fn().mockResolvedValue({
      supported: true,
      status: "authorized",
      widgetKitAvailable: true,
    }),
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    Plugins: {
      MikeWorkout: {
        syncActivity: mock.syncActivity,
        playRestChime: mock.playRestChime,
      },
      MikeNotifications: {
        setRestEnd: mock.setRestEnd,
        getNotificationAccessStatus: mock.getNotificationAccessStatus,
        requestNotificationAccess: mock.requestNotificationAccess,
      },
    },
  };
  return mock;
}

function removeCapacitor() {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

/** Flush pending promises (async effects like syncWorkoutActivity). */
async function flush() {
  await act(async () => { await Promise.resolve(); });
}

// ─── Shared setup ──────────────────────────────────────────────────────────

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
  removeCapacitor();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ─── Rest step buttons ─────────────────────────────────────────────────────

describe("rest step buttons", () => {
  it("completing a set shows the rest bar with both step buttons; tapping them moves endAt by exactly 15 s and leaves row.rest unchanged", () => {
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      completeSet1();

      // The rest bar is showing with both step buttons.
      const bar = document.querySelector("[data-testid='workout-rest-bar']");
      expect(bar, "rest bar should be visible").toBeTruthy();
      const minus = byLabel("Take off 15 seconds");
      const plus = byLabel("Add 15 seconds");
      expect(minus, "−15 button should exist").toBeTruthy();
      expect(plus, "+15 button should exist").toBeTruthy();

      const before = readDraft()!;
      expect(before.timer, "timer should be running").toBeTruthy();
      const endAtBefore = before.timer!.endAt;
      const rowRestBefore = before.lifts[0].rows.map(r => r.rest);

      // +15 moves endAt forward by exactly 15 s.
      click(plus);
      const afterPlus = readDraft()!;
      expect(afterPlus.timer!.endAt).toBe(endAtBefore + 15_000);
      expect(afterPlus.lifts[0].rows.map(r => r.rest)).toEqual(rowRestBefore);

      // −15 moves it back by exactly 15 s.
      click(minus);
      const afterMinus = readDraft()!;
      expect(afterMinus.timer!.endAt).toBe(endAtBefore);
      expect(afterMinus.lifts[0].rows.map(r => r.rest)).toEqual(rowRestBefore);
    } finally { view.unmount(); }
  });

  it("the same step buttons work from the open rest sheet", () => {
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      completeSet1();

      // Open the rest sheet via the rest chip on the completed row.
      const chip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => (b.getAttribute("aria-label") ?? "").startsWith("Rest after set 1"));
      expect(chip, "rest chip should exist").toBeTruthy();
      act(() => chip!.click());

      const sheet = document.querySelector(".tr-sheet");
      expect(sheet, "rest sheet should be open").toBeTruthy();
      const minus = byLabel("Take off 15 seconds");
      const plus = byLabel("Add 15 seconds");
      expect(minus, "−15 button should exist in sheet").toBeTruthy();
      expect(plus, "+15 button should exist in sheet").toBeTruthy();

      const endAtBefore = readDraft()!.timer!.endAt;
      click(plus);
      expect(readDraft()!.timer!.endAt).toBe(endAtBefore + 15_000);
      click(minus);
      expect(readDraft()!.timer!.endAt).toBe(endAtBefore);
    } finally { view.unmount(); }
  });

  it("−15 with under 15 s left ends the rest: timer gone, 'Rest is up' shown", () => {
    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    // Seed a timer with only 10 s left.
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: 90, endAt: Date.now() + 10_000 };
    // Mark the row as done so the rest is associated with a completed set.
    draft.lifts[0].rows[0].done = new Date().toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();

      const minus = byLabel("Take off 15 seconds");
      expect(minus, "−15 button should exist").toBeTruthy();
      click(minus);

      // The timer is gone from the draft.
      expect(readDraft()!.timer).toBeUndefined();
      // "Rest is up" is shown in the rest bar.
      const bar = document.querySelector("[data-testid='workout-rest-bar']");
      expect(bar, "rest bar should still be visible").toBeTruthy();
      expect(bar!.textContent).toContain("Rest is up");
      expect(cap.playRestChime).toHaveBeenCalledTimes(1);
    } finally { view.unmount(); }
  });
});

// ─── Native Live Activity sync ─────────────────────────────────────────────

describe("native live activity sync", () => {
  it("completing a set sends syncActivity with restEnd equal to the draft timer", async () => {
    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      await flush();
      cap.syncActivity.mockClear();

      openLogger();
      completeSet1();
      await flush();

      expect(cap.syncActivity).toHaveBeenCalled();
      const lastCall = cap.syncActivity.mock.calls.at(-1)![0];
      const stored = readDraft()!;
      expect(stored.timer).toBeTruthy();
      expect(lastCall.workout).toBeTruthy();
      expect(lastCall.workout.restEnd).toBe(stored.timer!.endAt);
      expect(lastCall.workout.draftId).toBe(stored.id);
    } finally { view.unmount(); }
  });

  it("an adjustment sends the new restEnd to BOTH syncActivity and setRestEnd", async () => {
    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      await flush();
      openLogger();
      completeSet1();
      await flush();
      cap.syncActivity.mockClear();
      cap.setRestEnd.mockClear();

      click(byLabel("Add 15 seconds"));
      await flush();

      const stored = readDraft()!;
      const newEndAt = stored.timer!.endAt;

      // syncActivity received the new restEnd.
      expect(cap.syncActivity).toHaveBeenCalled();
      const syncCall = cap.syncActivity.mock.calls.at(-1)![0];
      expect(syncCall.workout.restEnd).toBe(newEndAt);

      // setRestEnd also received the new endAt.
      expect(cap.setRestEnd).toHaveBeenCalled();
      const restCall = cap.setRestEnd.mock.calls.at(-1)![0];
      expect(restCall.endAt).toBe(newEndAt);
      // The alert says how long the rest was, the 15 added seconds included.
      expect(restCall.title).toBe("Rest is up");
      expect(restCall.body).toBe("1:45 of rest done. Time for your next set.");
      expect(restCall.template).toBe("{time} of rest done. Time for your next set.");
      click(byLabel("Take off 15 seconds"));
      await flush();
      expect(cap.setRestEnd.mock.calls.at(-1)![0].endAt).toBe(newEndAt - 15_000);
    } finally { view.unmount(); }
  });

  it("Skip rest sends restEnd 0", async () => {
    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      await flush();
      openLogger();
      completeSet1();
      await flush();
      cap.syncActivity.mockClear();

      // Open the rest sheet and skip.
      const chip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => (b.getAttribute("aria-label") ?? "").startsWith("Rest after set 1"));
      act(() => chip!.click());
      const skip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Skip rest");
      expect(skip, "Skip rest button should exist").toBeTruthy();
      act(() => skip!.click());
      await flush();

      expect(readDraft()!.timer).toBeUndefined();
      expect(cap.syncActivity).toHaveBeenCalled();
      const lastCall = cap.syncActivity.mock.calls.at(-1)![0];
      expect(lastCall.workout).toBeTruthy();
      expect(lastCall.workout.restEnd).toBe(0);
      expect(cap.setRestEnd.mock.calls.at(-1)![0].endAt).toBe(0);
    } finally { view.unmount(); }
  });

  it("discarding the workout sends { workout: null }", async () => {
    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      await flush();
      cap.syncActivity.mockClear();

      // The bubble X discards without opening the logger.
      const x = document.querySelector<HTMLButtonElement>(".tr-bubble-x");
      expect(x, "discard button should exist").toBeTruthy();
      act(() => x!.click());
      await flush();

      expect(readDraft()).toBeUndefined();
      expect(cap.syncActivity).toHaveBeenCalled();
      const lastCall = cap.syncActivity.mock.calls.at(-1)![0];
      expect(lastCall.workout).toBeNull();
    } finally { view.unmount(); }
  });

  it("typing a weight does not send another syncActivity", async () => {
    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      await flush();
      openLogger();
      await flush();
      cap.syncActivity.mockClear();

      const weight = byLabel<HTMLInputElement>("Barbell bench press weight 1")!;
      typeIntoInput(weight, "32.5");
      await flush();

      expect(cap.syncActivity).not.toHaveBeenCalled();
    } finally { view.unmount(); }
  });

  it("upgrades quiet provisional permission and reschedules the same deadline", async () => {
    const cap = installCapacitor({ accessStatus: "provisional" });
    seed(makeDraft(2, 90));
    const view = renderLogger();
    try {
      await flush();
      openLogger();
      cap.setRestEnd.mockClear();
      completeSet1();
      await flush();
      expect(cap.requestNotificationAccess).toHaveBeenCalledTimes(1);
      const endAt = readDraft()!.timer!.endAt;
      expect(cap.setRestEnd.mock.calls.map(([alert]) => alert.endAt)).toEqual([endAt, endAt]);
    } finally { view.unmount(); }
  });

  it("rearms on return from Settings only while the original deadline is in the future", async () => {
    vi.useFakeTimers();
    const cap = installCapacitor({ accessStatus: "authorized" });
    seed(makeDraft(2, 90));
    const view = renderLogger();
    try {
      await flush();
      openLogger();
      completeSet1();
      await flush();
      const endAt = readDraft()!.timer!.endAt;
      const visibility = (hidden: boolean) => {
        Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
        act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      };
      cap.setRestEnd.mockClear();
      visibility(true);
      expect(cap.setRestEnd).not.toHaveBeenCalled();
      visibility(false);
      expect(cap.setRestEnd).toHaveBeenCalledWith(expect.objectContaining({ endAt }));
      visibility(true);
      cap.setRestEnd.mockClear();
      // WebKit slept across zero. Do not submit a second notification on return.
      vi.setSystemTime(endAt + 200);
      visibility(false);
      await flush();
      expect(cap.setRestEnd.mock.calls.some(([alert]) => alert.endAt > 0)).toBe(false);
    } finally {
      view.unmount();
      Reflect.deleteProperty(document, "hidden");
    }
  });

  it("asks for undetermined permission and leaves authorized users alone", async () => {
    // Case 1: not_determined → requestNotificationAccess IS called.
    {
      const cap = installCapacitor({ accessStatus: "not_determined" });
      const draft = makeDraft(2, 90);
      seed(draft);
      const view = renderLogger();
      try {
        await flush();
        openLogger();
        completeSet1();
        await flush();
        expect(cap.getNotificationAccessStatus).toHaveBeenCalled();
        expect(cap.requestNotificationAccess).toHaveBeenCalled();
      } finally { view.unmount(); }
      removeCapacitor();
    }

    // Case 2: already authorized → requestNotificationAccess is NOT called.
    {
      const cap = installCapacitor({ accessStatus: "authorized" });
      const draft = makeDraft(2, 90);
      seed(draft);
      const view = renderLogger();
      try {
        await flush();
        openLogger();
        completeSet1();
        await flush();
        expect(cap.getNotificationAccessStatus).toHaveBeenCalled();
        expect(cap.requestNotificationAccess).not.toHaveBeenCalled();
      } finally { view.unmount(); }
    }
  });
});

// ─── Rest chime ────────────────────────────────────────────────────────────

describe("rest chime", () => {
  it.each([true, false])("plays exactly once when rest reaches zero (saved sound preference present: %s)", async (hasPreference) => {
    vi.useFakeTimers();
    const T0 = 1_000_000;
    vi.setSystemTime(T0);

    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    const rowId = draft.lifts[0].rows[0].id;
    // Timer ends 300 ms from now.
    draft.timer = { id: rowId, seconds: 90, endAt: T0 + 300 };
    draft.lifts[0].rows[0].done = new Date(T0).toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    seed(draft);
    if (!hasPreference) {
      const legacy = JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!);
      delete legacy.settings.restTimerSound;
      localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(legacy));
    }

    const view = renderLogger();
    try {
      await flush();
      cap.playRestChime.mockClear();

      // Advance past the end in 200 ms steps (the cue interval pace).
      for (let i = 0; i < 5; i++) {
        act(() => { vi.advanceTimersByTime(200); });
        await flush();
      }

      expect(cap.playRestChime).toHaveBeenCalledTimes(1);
      expect(cap.playRestChime).toHaveBeenCalledWith(expect.objectContaining({ endAt: T0 + 300 }));
    } finally { view.unmount(); }
  });

  it("does not play when the rest is skipped", async () => {
    vi.useFakeTimers();
    const T0 = 1_000_000;
    vi.setSystemTime(T0);

    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: 90, endAt: T0 + 60_000 };
    draft.lifts[0].rows[0].done = new Date(T0).toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    seed(draft);

    const view = renderLogger();
    try {
      await flush();
      openLogger();
      cap.playRestChime.mockClear();

      // Open the rest sheet and skip.
      const chip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => (b.getAttribute("aria-label") ?? "").startsWith("Rest after set 1"));
      act(() => chip!.click());
      const skip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Skip rest");
      act(() => skip!.click());
      await flush();

      // Advance well past when the rest would have ended.
      for (let i = 0; i < 10; i++) {
        act(() => { vi.advanceTimersByTime(200); });
        await flush();
      }

      expect(cap.playRestChime).not.toHaveBeenCalled();
    } finally { view.unmount(); }
  });

  it("does not play when restTimerSound is false", async () => {
    vi.useFakeTimers();
    const T0 = 1_000_000;
    vi.setSystemTime(T0);

    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: 90, endAt: T0 + 300 };
    draft.lifts[0].rows[0].done = new Date(T0).toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    seed(draft, { restTimerSound: false });

    const view = renderLogger();
    try {
      await flush();
      cap.playRestChime.mockClear();

      for (let i = 0; i < 5; i++) {
        act(() => { vi.advanceTimersByTime(200); });
        await flush();
      }

      expect(cap.playRestChime).not.toHaveBeenCalled();
    } finally { view.unmount(); }
  });

  it("does not play when document.hidden is true", async () => {
    vi.useFakeTimers();
    const T0 = 1_000_000;
    vi.setSystemTime(T0);

    // Hide the document before rendering so setVisibleInterval arms at the
    // hidden pace and playNativeRestChime stays quiet.
    Object.defineProperty(document, "hidden", { value: true, configurable: true });

    const cap = installCapacitor();
    const draft = makeDraft(2, 90);
    const rowId = draft.lifts[0].rows[0].id;
    draft.timer = { id: rowId, seconds: 90, endAt: T0 + 300 };
    draft.lifts[0].rows[0].done = new Date(T0).toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    seed(draft);

    const view = renderLogger();
    try {
      await flush();
      cap.playRestChime.mockClear();

      // Advance at the hidden pace (1000 ms) past the end.
      for (let i = 0; i < 3; i++) {
        act(() => { vi.advanceTimersByTime(1000); });
        await flush();
      }

      expect(cap.playRestChime).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      Object.defineProperty(document, "hidden", { value: false, configurable: true });
    }
  });
});

// ─── Workout notes ─────────────────────────────────────────────────────────

describe("workout notes", () => {
  it("has no workout-wide notes, and a note already in the draft is left alone", () => {
    const draft = makeDraft(2, 90);
    draft.note = "  felt strong today  ";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      expect(byLabel("Workout notes")).toBeNull();
      expect(document.querySelector(".tr-workout-note")).toBeNull();
      expect(readDraft()!.note).toBe("  felt strong today  ");
    } finally { view.unmount(); }
  });

  it("finishing the workout stores the trimmed note on the session and the exercise note on exercises[0]", () => {
    const draft = makeDraft(1, 1);
    // Complete the only row so finishDraft succeeds.
    draft.lifts[0].rows[0].done = new Date().toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    draft.note = "  great session  ";
    draft.lifts[0].note = "  bench felt light  ";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();

      const finish = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Finish");
      expect(finish, "Finish button should exist").toBeTruthy();
      act(() => finish!.click());

      const training = readTraining_();
      expect(training.sessions).toHaveLength(2); // prevSession + this one
      const session = training.sessions.find(s => s.id === draft.id)!;
      expect(session.note).toBe("great session");
      expect(session.exercises[0].note).toBe("bench felt light");
    } finally { view.unmount(); }
  });

  it("a blank note is stored as undefined on the finished session", () => {
    const draft = makeDraft(1, 1);
    draft.lifts[0].rows[0].done = new Date().toISOString();
    draft.lifts[0].rows[0].weight = "30";
    draft.lifts[0].rows[0].reps = "10";
    draft.note = "   ";
    draft.lifts[0].note = "  ";
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      const finish = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => b.textContent?.trim() === "Finish");
      act(() => finish!.click());

      const training = readTraining_();
      const session = training.sessions.find(s => s.id === draft.id)!;
      expect(session.note).toBeUndefined();
      expect(session.exercises[0].note).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("a draft whose only content is a note survives readTraining()", () => {
    const draft = makeDraft(1, 2);
    // No rows done, no weights typed — only a note.
    draft.note = "just a note";
    seed(draft);

    // readTraining should keep the draft because hasLoggedDraftWork counts the note.
    const training = readTraining();
    expect(training.draft).toBeTruthy();
    expect(training.draft!.note).toBe("just a note");
    expect(training.draft!.id).toBe(draft.id);
  });
});

// ─── Removed copy ──────────────────────────────────────────────────────────

describe("removed copy", () => {
  it("the logger and rest sheet no longer contain 'Typed lengths only' or 'Add exercises as you go'", () => {
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();
      completeSet1();

      // Logger text.
      const logger = document.querySelector(".tr-logger");
      expect(logger).toBeTruthy();
      expect(logger!.textContent).not.toContain("Typed lengths only");
      expect(logger!.textContent).not.toContain("Add exercises as you go");
      expect(document.body.textContent).not.toContain("Typed lengths only");
      expect(document.body.textContent).not.toContain("Add exercises as you go");

      // Open the rest sheet and check there too.
      const chip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => (b.getAttribute("aria-label") ?? "").startsWith("Rest after set 1"));
      act(() => chip!.click());
      const sheet = document.querySelector(".tr-sheet");
      expect(sheet).toBeTruthy();
      expect(sheet!.textContent).not.toContain("Typed lengths only");
      expect(sheet!.textContent).not.toContain("Add exercises as you go");
    } finally { view.unmount(); }
  });

  it("an invalid rest length still shows 'Use minutes and seconds, like 2:30.'", () => {
    const draft = makeDraft(2, 90);
    seed(draft);
    const view = renderLogger();
    try {
      openLogger();

      // Open the rest sheet for set 1 (not running yet).
      const chip = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(b => (b.getAttribute("aria-label") ?? "").startsWith("Rest after set 1"));
      act(() => chip!.click());

      const input = document.querySelector<HTMLInputElement>(".tr-sheet .tr-rest-input");
      expect(input, "rest length input should exist").toBeTruthy();

      // Type an invalid length (99 seconds is invalid: sec must be < 60).
      typeIntoInput(input!, "9999");

      const status = document.querySelector(".tr-sheet [role='status']");
      expect(status, "invalid length status should show").toBeTruthy();
      expect(status!.textContent).toContain("Use minutes and seconds, like 2:30.");
    } finally { view.unmount(); }
  });
});
