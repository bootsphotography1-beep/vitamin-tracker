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

function radioByLabel(host: HTMLElement, label: string): HTMLButtonElement {
  const radio = host.querySelector<HTMLButtonElement>(`button[role="radio"][aria-label="${label}"]`);
  if (!radio) throw new Error("No radio labelled: " + label);
  return radio;
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Unit switch in session editor", () => {
  beforeEach(() => { setCount = 0; pushSpy.mockClear(); backSpy.mockClear(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("switching lbs to kg converts the shown numbers (100 lbs becomes 45.5 kg)", async () => {
    const view = renderPage(dataWith([lbsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-unit" });
    try {
      await flush();
      // Starts in the logged unit (lbs).
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("100");

      act(() => { radioByLabel(view.host, "Kilograms").click(); });
      await flush();

      // 100 lbs -> kg: roundHalf(100 * 0.45359237) = roundHalf(45.359) = 45.5
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("45.5");
      // 200 lbs -> kg: roundHalf(200 * 0.45359237) = roundHalf(90.718) = 90.5
      expect(inputByLabel(view.host, "Weight for Leg press set 2").value).toBe("90.5");
      // The unit label next to the input updates.
      expect(inputByLabel(view.host, "Weight for Leg press set 1").closest("label")!.textContent).toContain("kg");
    } finally { view.unmount(); }
  });

  it("toggling back without editing restores the exact original amount (no drift)", async () => {
    const view = renderPage(dataWith([lbsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-unit" });
    try {
      await flush();
      act(() => { radioByLabel(view.host, "Kilograms").click(); });
      await flush();
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("45.5");

      act(() => { radioByLabel(view.host, "Pounds").click(); });
      await flush();
      // Exact original, not 45.5 kg -> 100.5 lbs drift.
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("100");
      expect(inputByLabel(view.host, "Weight for Leg press set 2").value).toBe("200");
      // No change detected: Save stays disabled.
      expect(buttonByText(view.host, "Save changes").disabled).toBe(true);
    } finally { view.unmount(); }
  });

  it("saving after a unit switch stores the shown amount and unit", async () => {
    const view = renderPage(dataWith([lbsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-unit" });
    try {
      await flush();
      act(() => { radioByLabel(view.host, "Kilograms").click(); });
      await flush();
      expect(buttonByText(view.host, "Save changes").disabled).toBe(false);

      act(() => { buttonByText(view.host, "Save changes").click(); });
      await flush();

      const stored = view.data().sessions.find(s => s.id === "s-unit");
      expect(stored?.exercises[0]!.sets[0]!.load).toEqual({ amount: 45.5, unit: "kg" });
      expect(stored?.exercises[0]!.sets[1]!.load).toEqual({ amount: 90.5, unit: "kg" });
    } finally { view.unmount(); }
  });

  it("retyping after a switch takes manual control and round-trips exactly", async () => {
    const view = renderPage(dataWith([lbsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-unit" });
    try {
      await flush();
      act(() => { radioByLabel(view.host, "Kilograms").click(); });
      await flush();

      // Retype 50 kg manually.
      const input = inputByLabel(view.host, "Weight for Leg press set 1");
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => { setter.call(input, "50"); input.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      expect(input.value).toBe("50");

      // Switch to lbs: 50 kg -> roundHalf(50 / 0.45359237) = roundHalf(110.23) = 110
      act(() => { radioByLabel(view.host, "Pounds").click(); });
      await flush();
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("110");

      // Switch back to kg: exact retyped value, no drift.
      act(() => { radioByLabel(view.host, "Kilograms").click(); });
      await flush();
      expect(inputByLabel(view.host, "Weight for Leg press set 1").value).toBe("50");
    } finally { view.unmount(); }
  });

  it("the unit switch does not change the global settings unit", async () => {
    const view = renderPage(dataWith([lbsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-unit" });
    try {
      await flush();
      act(() => { radioByLabel(view.host, "Kilograms").click(); });
      await flush();
      expect(view.data().settings.unit).toBe("kg");
      act(() => { radioByLabel(view.host, "Pounds").click(); });
      await flush();
      expect(view.data().settings.unit).toBe("kg");
    } finally { view.unmount(); }
  });
});
