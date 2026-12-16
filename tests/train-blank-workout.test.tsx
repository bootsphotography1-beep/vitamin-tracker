// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining, plans } from "../src/lib/train/workout";

const training = vi.hoisted(() => ({ current: null as unknown as Record<string, unknown> }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { TrainScreen } from "../src/components/train/TrainScreen";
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

describe("Train blank workout", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("Just log a workout opens a completely blank draft", async () => {
    const view = renderTrain();
    try {
      await flush();
      act(() => { buttonByText(view.host, "Just log a workout")!.click(); });
      await flush();

      const draft = view.data().draft;
      expect(draft).toBeTruthy();
      expect(draft!.lifts).toEqual([]);
      expect(draft!.programId).toBeUndefined();
      expect(draft!.dayId).toBeUndefined();
      expect(draft!.customPlanId).toBeUndefined();
      expect(draft!.timer).toBeUndefined();
      expect(view.show).toHaveBeenCalledWith("logger");
      // The program the person is on is not changed by a blank workout.
      expect(view.data().planId).toBe(initialTraining().planId);

      // Only one workout can be under way: the blank button goes, Resume takes over.
      expect(buttonByText(view.host, "Just log a workout")).toBeUndefined();
      expect(buttonByText(view.host, "Resume workout")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("Start workout still loads today's program day with empty rows and hints", async () => {
    const view = renderTrain();
    try {
      await flush();
      act(() => { buttonByText(view.host, "Start workout")!.click(); });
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
      expect(view.show).toHaveBeenCalledWith("logger");
    } finally { view.unmount(); }
  });
});
