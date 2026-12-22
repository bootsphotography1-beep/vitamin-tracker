// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { initialTraining, type Training } from "../src/lib/train/workout";
import { newPlan, newPlanExercise, type CustomPlan } from "../src/lib/train/plans";
import { TrainNavContext, type TrainNav } from "../src/components/train/nav";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training; setData: (u: Training | ((o: Training) => Training)) => void;
  show: (p: string) => void; page: null; today: string; coaching: boolean;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { PlanEditorPage } from "../src/components/train/Plans";
import { trainingInUnit } from "../src/components/train/unitSwitchModel";

function seededPlan(): CustomPlan {
  const plan = newPlan("kg");
  plan.name = "Upper push";
  const leg = newPlanExercise("leg-press");
  leg.sets = leg.sets.map((s, i) => ({ ...s, weight: "30", reps: ["8", "10", "12"][i] ?? "10" }));
  plan.exercises = [leg, newPlanExercise("plank")];
  return plan;
}

function dataWith(overrides: Partial<Training> = {}): Training {
  const base = initialTraining();
  return { ...base, settings: { ...base.settings, unit: "kg" }, ...overrides };
}

function renderEditor(initial: Training, route: TrainNav["route"]) {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const spies = { push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn(), show: vi.fn() };

  function Harness() {
    const [data, setData] = useState(initial);
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: spies.show,
      page: null,
      today: "2026-12-15",
      coaching: false,
    };
    const nav: TrainNav = { route, push: spies.push, back: spies.back, replace: spies.replace, home: spies.home };
    return <TrainNavContext.Provider value={nav}>
      <UndoToastProvider><PlanEditorPage /></UndoToastProvider>
    </TrainNavContext.Provider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    spies,
    data: () => training.current.data,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

function buttonByText(scope: HTMLElement, text: string): HTMLButtonElement {
  const button = [...scope.querySelectorAll("button")].find(b => b.textContent?.includes(text));
  if (!button) throw new Error("No button containing: " + text);
  return button;
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

const toggles = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLButtonElement>("button.tr-plan-ex-toggle")];

describe("Plan editor collapsed cards", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("opens an existing plan with every exercise card collapsed and a summary", async () => {
    const plan = seededPlan();
    const view = renderEditor(dataWith({ plans: [plan] }), { name: "plan", id: plan.id });
    try {
      await flush();
      const heads = toggles(view.host);
      expect(heads).toHaveLength(2);
      expect(heads.map(b => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
      expect(heads[0]!.textContent).toContain("Leg press");
      expect(heads[0]!.textContent).toContain("3 sets · 8–12 reps");
      expect(heads[1]!.textContent).toContain("Plank");
      expect(heads[1]!.textContent).toContain("3 sets");
      const bodies = view.host.querySelectorAll(".tr-plan-ex-collapse");
      expect([...bodies].map(b => b.getAttribute("data-open"))).toEqual(["false", "false"]);
    } finally { view.unmount(); }
  });

  it("tapping the header toggles aria-expanded on that card only", async () => {
    const plan = seededPlan();
    const view = renderEditor(dataWith({ plans: [plan] }), { name: "plan", id: plan.id });
    try {
      await flush();
      act(() => { toggles(view.host)[0]!.click(); });
      await flush();
      expect(toggles(view.host).map(b => b.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
      expect(view.host.querySelectorAll(".tr-plan-ex-collapse")[0]!.getAttribute("data-open")).toBe("true");

      act(() => { toggles(view.host)[0]!.click(); });
      await flush();
      expect(toggles(view.host).map(b => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    } finally { view.unmount(); }
  });

  it("expands only the last exercise added from the picker", async () => {
    const plan = seededPlan();
    plan.exercises = [plan.exercises[0]!];
    const view = renderEditor(dataWith({ plans: [plan] }), { name: "plan", id: plan.id });
    try {
      await flush();
      expect(toggles(view.host).map(b => b.getAttribute("aria-expanded"))).toEqual(["false"]);

      act(() => { buttonByText(view.host, "Add exercise").click(); });
      await flush(80);
      const plank = document.body.querySelector<HTMLButtonElement>('button[aria-label="Plank"]');
      const pushUp = document.body.querySelector<HTMLButtonElement>('button[aria-label="Push-up"]');
      expect(plank).toBeTruthy();
      expect(pushUp).toBeTruthy();
      act(() => { plank!.click(); });
      await flush();
      act(() => { pushUp!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Add 2 exercises").click(); });
      await flush(120);

      const heads = toggles(view.host);
      expect(heads).toHaveLength(3);
      expect(heads.map(b => b.textContent?.includes("Leg press") ? "leg" : b.textContent?.includes("Plank") ? "plank" : "pushup"))
        .toEqual(["leg", "plank", "pushup"]);
      expect(heads.map(b => b.getAttribute("aria-expanded"))).toEqual(["false", "false", "true"]);
    } finally { view.unmount(); }
  });

  it("removes a collapsed exercise through its options menu", async () => {
    const plan = seededPlan();
    const view = renderEditor(dataWith({ plans: [plan] }), { name: "plan", id: plan.id });
    try {
      await flush();
      expect(toggles(view.host)).toHaveLength(2);
      act(() => { view.host.querySelector<HTMLButtonElement>('button[aria-label="Leg press options"]')!.click(); });
      await flush();
      act(() => { buttonByText(view.host, "Remove exercise").click(); });
      await flush(220);
      expect(toggles(view.host)).toHaveLength(1);
      expect(view.host.querySelector(".tr-plan-ex-name")?.textContent).toBe("Plank");
    } finally { view.unmount(); }
  });

  it("a kg plan opens in lbs when Settings says lbs, and Undo of a removed exercise keeps that", async () => {
    const plan = seededPlan();
    const view = renderEditor(trainingInUnit(dataWith({ plans: [plan] }), "lb"), { name: "plan", id: plan.id });
    const byLabel = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    try {
      await flush();
      act(() => { byLabel("Leg press options").click(); });
      await flush();
      act(() => { buttonByText(document.body, "Remove").click(); });
      await flush(400);
      act(() => { document.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]')!.click(); });
      await flush();
      act(() => { buttonByText(view.host, "Save").click(); });
      await flush();
      const saved = view.data().plans[0]!;
      expect(saved.unit).toBe("lb");
      expect(saved.exercises[0]!.exerciseId).toBe("leg-press");
      expect(saved.exercises[0]!.sets.map(s => s.weight)).toEqual(["66", "66", "66"]);
    } finally { view.unmount(); }
  });
});
