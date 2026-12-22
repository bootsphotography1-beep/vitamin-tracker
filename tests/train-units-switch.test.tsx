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

import { EditSessionPage } from "../src/components/train/EditSession";
import { PlanEditorPage } from "../src/components/train/Plans";
import { trainingInUnit } from "../src/components/train/unitSwitchModel";
import { DEFAULT_INCREMENTS } from "../src/lib/coach/rules";
import { newPlan, newPlanExercise, newPlanSet, type CustomPlan } from "../src/lib/train/plans";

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

function lbsSession(): WorkoutSession {
  const date = "2026-12-13";
  const at = date + "T10:30:00.000Z";
  return {
    id: "s-unit",
    date,
    startedAt: date + "T10:00:00.000Z",
    endedAt: date + "T10:52:00.000Z",
    updatedAt: date + "T10:52:00.000Z",
    editVersion: 1,
    deload: false,
    deletedAt: null,
    name: "Full body A",
    exercises: [
      { exerciseId: "leg-press", sets: [loggedSet(100, "lb", 6, at), loggedSet(200, "lb", 6, at)] },
    ],
  };
}

function dataWith(sessions: WorkoutSession[], unit: WeightUnit = "kg"): Training {
  const base = initialTraining();
  return { ...base, sessions, settings: { ...base.settings, unit } };
}

const pushSpy = vi.fn();
const backSpy = vi.fn();

function renderPage(
  initial: Training,
  Page: () => ReactNode,
  route: TrainNav["route"],
): { host: HTMLElement; data: () => Training; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const pageNav: TrainNav = { route, push: pushSpy, back: backSpy, replace: vi.fn(), home: vi.fn() };

  function Harness() {
    const [data, setData] = useState(initial);
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: vi.fn(),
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

function inputByLabel(host: HTMLElement, label: string): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error("No input labelled: " + label);
  return input;
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Weight units in the Train editors", () => {
  beforeEach(() => { setCount = 0; pushSpy.mockClear(); backSpy.mockClear(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("a past workout has no switch and keeps the unit it was logged in", async () => {
    const view = renderPage(dataWith([lbsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-unit" });
    try {
      await flush();
      expect(view.host.querySelector(".tr-unitswitch")).toBeNull();
      const input = inputByLabel(view.host, "Weight for Leg press set 1");
      expect(input.value).toBe("100");
      expect(input.closest("label")!.textContent).toContain("lbs");

      type(input, "105");
      act(() => { buttonByText(view.host, "Save changes").click(); });
      await flush();
      const stored = view.data().sessions.find(s => s.id === "s-unit");
      expect(stored?.exercises[0]!.sets.map(set => set.load)).toEqual([{ amount: 105, unit: "lb" }, { amount: 200, unit: "lb" }]);
      expect(view.data().settings.unit).toBe("kg");
    } finally { view.unmount(); }
  });

  it("a plan typed in the other unit opens in the Settings unit and only changes when saved", async () => {
    const plan: CustomPlan = {
      ...newPlan("lb"), id: "p-lb", name: "Legs",
      exercises: [{ ...newPlanExercise("leg-press"), sets: [{ ...newPlanSet(), weight: "100", reps: "8" }] }],
    };
    const data = { ...dataWith([], "kg"), plans: [plan] };
    const view = renderPage(data, PlanEditorPage, { name: "plan", id: "p-lb" });
    try {
      await flush();
      expect(view.host.querySelector(".tr-unitswitch")).toBeNull();
      act(() => { view.host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click(); });
      await flush();
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("45.5");
      expect(view.data().plans[0]).toEqual(plan);

      act(() => { buttonByText(view.host, "Save").click(); });
      await flush();
      expect(view.data().plans[0]).toMatchObject({ unit: "kg", exercises: [{ sets: [{ weight: "45.5" }] }] });
    } finally { view.unmount(); }
  });
});

describe("The weight unit preference", () => {
  const data = dataWith([lbsSession()], "lb");

  it("changes nothing when the unit is already in use, keeping custom increments", () => {
    const custom = { ...data, settings: { ...data.settings, increments: { ...data.settings.increments, dumbbell: 1 } } };
    expect(trainingInUnit(custom, "lb")).toBe(custom);
  });

  it("moves the settings and never rewrites a logged session", () => {
    const next = trainingInUnit(data, "kg");
    expect(next.settings.unit).toBe("kg");
    expect(next.settings.increments).toEqual(DEFAULT_INCREMENTS.kg);
    expect(next.sessions).toBe(data.sessions);
    expect(next.draft).toBeUndefined();
  });
});
