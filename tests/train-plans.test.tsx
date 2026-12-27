// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { initialTraining, type Training } from "../src/lib/train/workout";
import { newPlan, newPlanExercise, planSummary, type CustomPlan } from "../src/lib/train/plans";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";
import { TrainNavContext, type TrainNav } from "../src/components/train/nav";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training; setData: (u: Training | ((o: Training) => Training)) => void;
  show: (p: string) => void; page: null; today: string; coaching: boolean;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { PlanEditorPage, PlansPage } from "../src/components/train/Plans";

let setCount = 0;
function loggedSet(amount: number | null, unit: WeightUnit, reps: number, at: string): LoggedSet {
  setCount += 1;
  return { id: "set-" + setCount + "-" + at, kind: "working", load: amount === null ? null : { amount, unit }, reps, completedAt: at };
}

function session(id: string, date: string): WorkoutSession {
  const at = date + "T10:30:00.000Z";
  return {
    id, date, startedAt: date + "T10:00:00.000Z", endedAt: date + "T10:52:00.000Z",
    updatedAt: date + "T10:52:00.000Z", editVersion: 1, deletedAt: null, deload: false,
    exercises: [{ exerciseId: "leg-press", sets: [loggedSet(95, "kg", 6, at)] }],
  };
}

function seededPlan(name = "Upper push"): CustomPlan {
  const plan = newPlan("kg");
  plan.name = name;
  const leg = newPlanExercise("leg-press");
  leg.sets = leg.sets.map(s => ({ ...s, weight: "95", reps: "6" }));
  plan.exercises = [leg];
  return plan;
}

function dataWith(overrides: Partial<Training> = {}): Training {
  const base = initialTraining();
  return { ...base, settings: { ...base.settings, unit: "kg" }, ...overrides };
}

function renderApp(initial: Training, Page: () => ReactNode, route: TrainNav["route"]) {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const spies = { push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn(), show: vi.fn() };
  let currentPage: () => ReactNode = Page;
  let currentRoute: TrainNav["route"] = route;
  let bump: () => void = () => undefined;

  function Harness() {
    const [data, setData] = useState(initial);
    const [, setTick] = useState(0);
    bump = () => setTick(t => t + 1);
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: spies.show,
      page: null,
      today: "2026-12-15",
      coaching: false,
    };
    const PageComponent = currentPage;
    const nav: TrainNav = { route: currentRoute, push: spies.push, back: spies.back, replace: spies.replace, home: spies.home };
    return <TrainNavContext.Provider value={nav}>
      <UndoToastProvider><PageComponent /></UndoToastProvider>
    </TrainNavContext.Provider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    spies,
    data: () => training.current.data,
    switchTo: (nextPage: () => ReactNode, nextRoute: TrainNav["route"]) => {
      currentPage = nextPage;
      currentRoute = nextRoute;
      act(() => bump());
    },
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

function buttonByText(scope: HTMLElement, text: string): HTMLButtonElement {
  const button = [...scope.querySelectorAll("button")].find(b => b.textContent?.includes(text));
  if (!button) throw new Error("No button containing: " + text);
  return button;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Plans & programs", () => {
  beforeEach(() => { setCount = 0; vi.clearAllMocks(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("creates a plan through the editor, then shows it in My plans with its summary", async () => {
    const view = renderApp(dataWith(), PlanEditorPage, { name: "plan" });
    try {
      await flush();
      const save = () => buttonByText(view.host, "Save");
      expect(save().disabled).toBe(true);

      const name = view.host.querySelector<HTMLInputElement>('input[aria-label="Plan name"]');
      expect(name).toBeTruthy();
      setInputValue(name!, "Upper push");
      await flush();
      // Named, but no exercise yet: still cannot save.
      expect(save().disabled).toBe(true);

      act(() => { buttonByText(view.host, "Add exercise").click(); });
      await flush(80);
      const row = document.body.querySelector<HTMLButtonElement>('button[aria-label="Leg press"]');
      expect(row).toBeTruthy();
      act(() => { row!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Add 1 exercise").click(); });
      await flush(80);

      expect(view.host.textContent).toContain("Leg press");
      expect(save().disabled).toBe(false);

      act(() => { save().click(); });
      await flush();
      expect(view.spies.back).toHaveBeenCalled();
      const plans = view.data().plans;
      expect(plans).toHaveLength(1);
      expect(plans[0]!.name).toBe("Upper push");
      expect(plans[0]!.exercises[0]!.exerciseId).toBe("leg-press");
      expect(plans[0]!.updatedAt).toBeTruthy();

      view.switchTo(PlansPage, { name: "plans" });
      await flush();
      expect(view.host.textContent).toContain("Upper push");
      expect(view.host.textContent).toContain(planSummary(plans[0]!));
      expect(view.host.textContent).not.toMatch(/on this device/i);
    } finally { view.unmount(); }
  });

  it("Save stays disabled until the plan has a name and an exercise", async () => {
    const view = renderApp(dataWith(), PlanEditorPage, { name: "plan" });
    try {
      await flush();
      const save = buttonByText(view.host, "Save");
      expect(save.disabled).toBe(true);
      setInputValue(view.host.querySelector<HTMLInputElement>('input[aria-label="Plan name"]')!, "Solo name");
      await flush();
      expect(save.disabled).toBe(true);
    } finally { view.unmount(); }
  });

  it("X leaves without saving anything", async () => {
    const view = renderApp(dataWith(), PlanEditorPage, { name: "plan" });
    try {
      await flush();
      setInputValue(view.host.querySelector<HTMLInputElement>('input[aria-label="Plan name"]')!, "Discard me");
      await flush();
      const close = view.host.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
      expect(close).toBeTruthy();
      act(() => { close!.click(); });
      await flush();
      expect(view.spies.back).toHaveBeenCalled();
      expect(view.data().plans).toHaveLength(0);
    } finally { view.unmount(); }
  });

  it("delete from My plans removes the plan and Undo restores it in place", async () => {
    const keeper = seededPlan("Keeper");
    const gone = seededPlan("Gone soon");
    const view = renderApp(dataWith({ plans: [keeper, gone] }), PlansPage, { name: "plans" });
    try {
      await flush();
      const moreButtons = view.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Plan options"]');
      expect(moreButtons).toHaveLength(2);
      act(() => { moreButtons[1]!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Delete").click(); });
      await flush(220);

      expect(view.data().plans.map(p => p.id)).toEqual([keeper.id]);
      const undo = document.body.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]');
      expect(undo).toBeTruthy();
      expect(document.body.textContent).toContain("Plan deleted");
      act(() => { undo!.click(); });
      await flush(120);

      expect(view.data().plans.map(p => p.id)).toEqual([keeper.id, gone.id]);
      expect(view.host.textContent).toContain("Gone soon");
    } finally { view.unmount(); }
  });

  it("starting a custom plan builds a draft with empty rows and hints", async () => {
    const plan = seededPlan();
    const view = renderApp(dataWith({ plans: [plan], sessions: [session("s-1", "2026-12-13")] }), PlansPage, { name: "plans" });
    try {
      await flush();
      act(() => { view.host.querySelector<HTMLButtonElement>('button[aria-label="Plan options"]')!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Start").click(); });
      await flush(220);

      expect(view.spies.show).toHaveBeenCalledWith("logger");
      const draft = view.data().draft;
      expect(draft).toBeTruthy();
      expect(draft!.customPlanId).toBe(plan.id);
      const lift = draft!.lifts.find(l => l.slot.exerciseId === "leg-press");
      expect(lift).toBeTruthy();
      expect(lift!.rows.length).toBeGreaterThan(0);
      for (const row of lift!.rows) {
        expect(row.weight).toBe("");
        expect(row.reps).toBe("");
        expect(row.hint?.weight).toBeTruthy();
        expect(row.hint?.reps).toBeTruthy();
      }

      // With a workout under way, the plan menu reads Resume workout.
      act(() => { view.host.querySelector<HTMLButtonElement>('button[aria-label="Plan options"]')!.click(); });
      await flush();
      expect(document.body.textContent).toContain("Resume workout");
    } finally { view.unmount(); }
  });

  it("holds a plan header, cancels without saving and saves the next drop in the new order", () => {
    vi.useFakeTimers();
    const plan = newPlan("kg");
    plan.name = "Order me";
    plan.exercises = [newPlanExercise("leg-press"), newPlanExercise("plank")];
    const view = renderApp(dataWith({ plans: [plan] }), PlanEditorPage, { name: "plan", id: plan.id });
    try {
      const rows = view.host.querySelectorAll<HTMLElement>(".tr-plan-ex");
      rows.forEach((row, i) => { row.getBoundingClientRect = () => new DOMRect(0, i * 112, 300, 100); });
      const header = rows[1].querySelector(".tr-plan-ex-toggle")!;
      const send = (type: string, clientY: number) => act(() => {
        header.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "pen", isPrimary: true,
          pointerId: 8, button: 0, clientY }));
      });
      for (const end of ["pointercancel", "pointerup"]) {
        send("pointerdown", 130);
        act(() => { vi.advanceTimersByTime(330); });
        send("pointermove", 18);
        expect(rows[0].style.transform).toBe("translateY(112px)");
        send(end, 18);
        expect(header.getAttribute("aria-expanded")).toBe("false");
        expect(view.data().plans[0].exercises[0].exerciseId).toBe("leg-press");
      }
      act(() => { buttonByText(view.host, "Save").click(); });
      expect(view.data().plans[0].exercises.map(e => e.exerciseId)).toEqual(["plank", "leg-press"]);
    } finally { view.unmount(); vi.useRealTimers(); }
  });

  it("keyboard reorder on the drag handle changes exercise order", async () => {
    const plan = newPlan("kg");
    plan.name = "Order me";
    plan.exercises = [newPlanExercise("leg-press"), newPlanExercise("plank")];
    const view = renderApp(dataWith({ plans: [plan] }), PlanEditorPage, { name: "plan", id: plan.id });
    try {
      await flush();
      const names = () => [...view.host.querySelectorAll(".tr-plan-ex-name")].map(el => el.textContent);
      expect(names()).toEqual(["Leg press", "Plank"]);

      const handle = view.host.querySelector<HTMLButtonElement>('button[aria-label="Reorder Leg press"]');
      expect(handle).toBeTruthy();
      act(() => {
        handle!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      });
      await flush();
      expect(names()).toEqual(["Plank", "Leg press"]);

      act(() => { buttonByText(view.host, "Save").click(); });
      await flush();
      expect(view.data().plans[0]!.exercises.map(e => e.exerciseId)).toEqual(["plank", "leg-press"]);
    } finally { view.unmount(); }
  });

  it("starts a library program from its preview sheet", async () => {
    const view = renderApp(dataWith(), PlansPage, { name: "plans" });
    try {
      await flush();
      expect(view.host.textContent).toContain("Program library");
      expect(view.host.textContent).toContain("All free");
      expect(view.host.textContent).toContain("you’re on Full body 3-day");

      const group = [...view.host.querySelectorAll("button")].find(b => b.textContent?.includes("Full body") && b.textContent?.includes("programs"));
      expect(group).toBeTruthy();
      act(() => { group!.click(); });
      await flush(260);

      const programButton = [...view.host.querySelectorAll("button")].find(b => b.textContent?.includes("3 days a week · 50 min"));
      expect(programButton).toBeTruthy();
      act(() => { programButton!.click(); });
      await flush(80);
      act(() => { buttonByText(document.body, "Start this program").click(); });
      await flush(80);

      expect(view.spies.show).toHaveBeenCalledWith("logger");
      const draft = view.data().draft;
      expect(draft).toBeTruthy();
      expect(draft!.programId).toBe("full-body");
      expect(view.data().planId).toBe("full-body");
      expect(view.data().day).toBe(0);
    } finally { view.unmount(); }
  });
});
