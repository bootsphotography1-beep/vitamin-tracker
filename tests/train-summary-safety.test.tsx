// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining } from "../src/lib/train/workout";
import type { Exercise, LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";
import type { RewardProgress } from "../src/lib/coach/reward";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training;
  subscribed: boolean;
  reward: RewardProgress;
  show: (p: string | null) => void;
  page: "summary" | "records" | null;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

vi.mock("../src/components/train/Nutrition", () => ({
  NutritionReview: () => null,
}));

vi.mock("../src/lib/mikeFeatures", () => ({
  coachEnabled: () => false,
}));

import { Completion } from "../src/components/train/Completion";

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

function liveSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  const date = "2026-12-16";
  const at = date + "T10:30:00.000Z";
  return {
    id: "s-live",
    date,
    startedAt: date + "T10:00:00.000Z",
    endedAt: date + "T10:52:00.000Z",
    updatedAt: date + "T10:52:00.000Z",
    editVersion: 1,
    deload: false,
    deletedAt: null,
    name: "Full body A",
    exercises: [
      { exerciseId: "barbell-back-squat", sets: [loggedSet(100, "kg", 5, at)] },
    ],
    ...overrides,
  };
}

function dataWith(sessions: WorkoutSession[], customExercises: Exercise[] = []): Training {
  const base = initialTraining();
  return { ...base, sessions, customExercises };
}

const noReward: RewardProgress = { workouts: 0, foodDays: 0, unlock: false, active: false, until: null };

function renderCompletion(
  data: Training,
  page: "summary" | "records" | null = "summary",
): { host: HTMLElement; unmount: () => void; showSpy: ReturnType<typeof vi.fn> } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const showSpy = vi.fn();

  function Harness(): ReactNode {
    training.current = {
      data,
      subscribed: false,
      reward: noReward,
      show: showSpy,
      page,
    };
    return <Completion />;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    showSpy,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

describe("Completion summary safety", () => {
  beforeEach(() => { setCount = 0; });
  afterEach(() => { document.body.innerHTML = ""; });

  it("renders a fallback instead of crashing when there are no sessions", () => {
    const view = renderCompletion(dataWith([]));
    try {
      expect(view.host.textContent).toContain("No finished workout to summarise yet.");
      expect(view.host.querySelector('[role="dialog"]')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("renders a fallback when every session is deleted", () => {
    const deleted = liveSession({ deletedAt: "2026-12-16T11:00:00.000Z" });
    const view = renderCompletion(dataWith([deleted]));
    try {
      expect(view.host.textContent).toContain("No finished workout to summarise yet.");
    } finally { view.unmount(); }
  });

  it("skips an unfinished last session and summarises the previous live one", () => {
    const older = liveSession({ id: "s-older", name: "Leg day" });
    const unfinished = liveSession({ id: "s-open", endedAt: null, name: "Still going" });
    const view = renderCompletion(dataWith([older, unfinished]));
    try {
      expect(view.host.textContent).toContain("Leg day");
      expect(view.host.textContent).not.toContain("Still going");
      expect(view.host.querySelector('[data-testid="workout-muscle-map"]')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("renders a fallback when the only session is unfinished", () => {
    const unfinished = liveSession({ endedAt: null });
    const view = renderCompletion(dataWith([unfinished]));
    try {
      expect(view.host.textContent).toContain("No finished workout to summarise yet.");
    } finally { view.unmount(); }
  });

  it("does not crash when an exercise id is missing from the catalog and custom list", () => {
    const session = liveSession({
      exercises: [
        { exerciseId: "removed-custom-lift", sets: [loggedSet(50, "kg", 8, "2026-12-16T10:30:00.000Z")] },
        { exerciseId: "barbell-back-squat", sets: [loggedSet(100, "kg", 5, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([session]));
    try {
      // The known exercise still contributes its muscles; the unknown one is skipped.
      expect(view.host.querySelector('[data-testid="workout-muscle-map"]')).toBeTruthy();
      expect(view.host.textContent).toContain("quads");
    } finally { view.unmount(); }
  });

  it("resolves a custom exercise name from data.customExercises when byId misses", () => {
    const custom: Exercise = {
      id: "custom-zen-lift",
      name: "Zen lift",
      pattern: "squat",
      primary: ["quads"],
      secondary: [],
      equipment: ["barbell"],
      loadKind: "barbell",
      difficulty: "beginner",
      compound: false,
      cues: [],
      media: null,
    };
    const session = liveSession({
      exercises: [
        { exerciseId: "custom-zen-lift", sets: [loggedSet(60, "kg", 8, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([session], [custom]));
    try {
      expect(view.host.textContent).toContain("quads");
      expect(view.host.querySelector('[data-testid="workout-muscle-map"]')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("exposes dialog semantics on the overlay root", () => {
    const view = renderCompletion(dataWith([liveSession()]));
    try {
      const dialog = view.host.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Workout completed");
    } finally { view.unmount(); }
  });

  it("shows the no-records row as informational, not a button", () => {
    // Bodyweight-only sets (load: null) never produce load or volume records.
    const bodyweightOnly = liveSession({
      exercises: [
        { exerciseId: "push-up", sets: [loggedSet(null, "kg", 12, "2026-12-16T10:30:00.000Z")] },
        { exerciseId: "plank", sets: [loggedSet(null, "kg", 10, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([bodyweightOnly]));
    try {
      const note = view.host.querySelector('[data-testid="no-records-note"]');
      expect(note).toBeTruthy();
      expect(note!.tagName).toBe("DIV");
      expect(note!.getAttribute("role")).toBe("note");
      expect(view.host.textContent).toContain("No new records today");
      // The primary action is "Done", not "Next".
      const primary = view.host.querySelector(".tr-primary");
      expect(primary?.textContent).toBe("Done");
    } finally { view.unmount(); }
  });

  it("shows a records button that opens the records page when records exist", () => {
    const prior = liveSession({
      id: "s-prior",
      date: "2026-12-10",
      startedAt: "2026-12-10T10:00:00.000Z",
      endedAt: "2026-12-10T10:52:00.000Z",
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(80, "kg", 5, "2026-12-10T10:30:00.000Z")] },
      ],
    });
    const current = liveSession({
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(120, "kg", 5, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([prior, current]));
    try {
      const recordsButton = [...view.host.querySelectorAll("button")].find(b =>
        b.textContent?.includes("new record"));
      expect(recordsButton).toBeTruthy();
      act(() => { recordsButton!.click(); });
      expect(view.showSpy).toHaveBeenCalledWith("records");
    } finally { view.unmount(); }
  });

  it("excludes deleted history from record comparisons", () => {
    // A deleted prior session with a heavier lift must not suppress today's record.
    const deletedPrior = liveSession({
      id: "s-deleted",
      date: "2026-12-10",
      startedAt: "2026-12-10T10:00:00.000Z",
      endedAt: "2026-12-10T10:52:00.000Z",
      deletedAt: "2026-12-11T09:00:00.000Z",
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(200, "kg", 5, "2026-12-10T10:30:00.000Z")] },
      ],
    });
    const current = liveSession({
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(120, "kg", 5, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([deletedPrior, current]));
    try {
      // 120kg beats nothing (deleted 200kg is excluded), so a record exists.
      expect(view.host.textContent).toContain("new record");
      expect(view.host.querySelector('[data-testid="no-records-note"]')).toBeNull();
    } finally { view.unmount(); }
  });

  it("labels the records page with dialog semantics when page is records", () => {
    const prior = liveSession({
      id: "s-prior",
      date: "2026-12-10",
      startedAt: "2026-12-10T10:00:00.000Z",
      endedAt: "2026-12-10T10:52:00.000Z",
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(80, "kg", 5, "2026-12-10T10:30:00.000Z")] },
      ],
    });
    const current = liveSession({
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(120, "kg", 5, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([prior, current]), "records");
    try {
      const dialog = view.host.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toContain("new record");
      expect(view.host.textContent).toContain("Heaviest weight");
      // Unknown exercise ids in records render a safe fallback name.
      expect(view.host.textContent).toContain("Barbell back squat");
    } finally { view.unmount(); }
  });

  it("shows a safe fallback name in records when the exercise is unknown", () => {
    const prior = liveSession({
      id: "s-prior",
      date: "2026-12-10",
      startedAt: "2026-12-10T10:00:00.000Z",
      endedAt: "2026-12-10T10:52:00.000Z",
      exercises: [
        { exerciseId: "barbell-back-squat", sets: [loggedSet(80, "kg", 5, "2026-12-10T10:30:00.000Z")] },
      ],
    });
    const current = liveSession({
      exercises: [
        { exerciseId: "gone-exercise", sets: [loggedSet(120, "kg", 5, "2026-12-16T10:30:00.000Z")] },
      ],
    });
    const view = renderCompletion(dataWith([prior, current]), "records");
    try {
      expect(view.host.textContent).toContain("Exercise");
    } finally { view.unmount(); }
  });
});
