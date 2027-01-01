// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining, plans, readTraining, startHintedDraft } from "../src/lib/train/workout";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";

const training = vi.hoisted(() => ({ current: null as unknown as Record<string, unknown> }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { TrainScreen } from "../src/components/train/TrainScreen";
import { useSetRecord } from "../src/components/train/useSetRecord";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

function renderTrain() {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const show = vi.fn();
  let latest = initialTraining();

  function Harness() {
    const [data, setData] = useState<Training>(() => initialTraining());
    latest = data;
    training.current = {
      data,
      setData,
      setProgress: useSetRecord(data.draft, data.sessions),
      today: "2026-12-16",
      premium: false,
      subscribed: false,
      coaching: false,
      reward: { active: false, days: 0, goal: 3, trialDays: 0, unlock: false },
      trialAvailable: true,
      page: null,
      show,
      sheet: null,
      present: vi.fn(),
    };
    return <UndoToastProvider><TrainScreen /></UndoToastProvider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    show,
    data: () => latest,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text);
}

/** The hub's day label for today's program day, as the start card and its button show it. */
function todaysName(): string {
  const program = plans.find(p => p.id === initialTraining().planId) ?? plans[3];
  const day = program.days[initialTraining().day] ?? program.days[0];
  return day.name.replace("Full body ", "Day ");
}

describe("Train blank workout", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("Empty workout opens a completely blank draft", async () => {
    const view = renderTrain();
    try {
      await flush();
      const startBefore = view.data().planId;
      act(() => { buttonByText(view.host, "Empty workout")!.click(); });
      await flush();

      const draft = view.data().draft;
      expect(draft).toBeTruthy();
      expect(draft!.lifts).toEqual([]);
      expect(draft!.programId).toBeUndefined();
      expect(draft!.dayId).toBeUndefined();
      expect(draft!.customPlanId).toBeUndefined();
      expect(draft!.sourceSessionId).toBeUndefined();
      expect(draft!.timer).toBeUndefined();
      expect(view.show).toHaveBeenCalledWith("logger");
      // A blank workout leaves the program the person is on unchanged.
      expect(view.data().planId).toBe(startBefore);

      // One workout at a time: Resume replaces both ways to start while it is under way.
      expect(buttonByText(view.host, "Resume workout")).toBeTruthy();
      expect(buttonByText(view.host, "Empty workout")).toBeUndefined();
      expect(buttonByText(view.host, "Start " + todaysName())).toBeUndefined();
      expect(buttonByText(view.host, "Just log a workout")).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("Start Day A, the main button, loads today's program day with empty rows and hints", async () => {
    const view = renderTrain();
    try {
      await flush();
      const label = "Start " + todaysName();
      const startPlan = buttonByText(view.host, label);
      expect(startPlan).toBeTruthy();
      act(() => { startPlan!.click(); });
      await flush();

      const draft = view.data().draft;
      expect(draft).toBeTruthy();
      const program = plans.find(p => p.id === initialTraining().planId) ?? plans[3];
      const day = program.days[initialTraining().day] ?? program.days[0];
      expect(draft!.programId).toBe(program.id);
      expect(draft!.dayId).toBe(day.id);
      expect(draft!.lifts.length).toBe(day.slots.length);
      expect(draft!.lifts.length).toBeGreaterThan(0);
      for (const lift of draft!.lifts) {
        for (const row of lift.rows) {
          expect(row.weight).toBe("");
          expect(row.reps).toBe("");
        }
      }
      expect(view.data().planId).toBe(program.id);
      expect(view.show).toHaveBeenCalledWith("logger");
    } finally { view.unmount(); }
  });

  it("Plans & programs opens from the start card", async () => {
    const view = renderTrain();
    try {
      await flush();
      const open = buttonByText(view.host, "Plans & programs");
      expect(open).toBeTruthy();
      act(() => { open!.click(); });
      await flush();
      expect(view.host.textContent).toContain("Your custom plans and Mike’s free library.");
      expect(view.data().draft).toBeUndefined();
    } finally { view.unmount(); }
  });

  it("clears an untouched pre-156 Full body A draft for existing users on hydration", () => {
    const program = plans.find(p => p.id === "full-body")!;
    const legacyDraft = startHintedDraft("lb", [], program, 0);
    const { blankStartVersion: _drop, ...legacyState } = initialTraining();
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...legacyState, draft: legacyDraft }));
    try {
      const hydrated = readTraining();
      expect(hydrated.draft).toBeUndefined();
      expect(hydrated.blankStartVersion).toBe(1);
    } finally {
      localStorage.removeItem(COACH_STORAGE_KEY);
    }
  });

  it("clears an untouched draft abandoned on a previous day, but keeps a draft with logged sets", () => {
    const program = plans.find(p => p.id === "full-body")!;
    const yesterday = Date.now() - 48 * 60 * 60 * 1000;
    const staleDraft = { ...startHintedDraft("lb", [], program, 0), start: yesterday };
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft: staleDraft }));
    try {
      expect(readTraining().draft).toBeUndefined();

      // With a completed set, even a pre-156 draft is preserved so real work is never lost.
      const activeDraft = startHintedDraft("lb", [], program, 0);
      activeDraft.lifts[0].rows[0].weight = "135";
      activeDraft.lifts[0].rows[0].reps = "8";
      activeDraft.lifts[0].rows[0].done = new Date().toISOString();
      const { blankStartVersion: _drop, ...legacyState } = initialTraining();
      localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...legacyState, draft: activeDraft }));
      expect(readTraining().draft?.id).toBe(activeDraft.id);
    } finally {
      localStorage.removeItem(COACH_STORAGE_KEY);
    }
  });
});
