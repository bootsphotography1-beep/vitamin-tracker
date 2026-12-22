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

import { PastLiftsPage } from "../src/components/train/PastLifts";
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

function poundsSession(): WorkoutSession {
  const date = "2026-12-13";
  const at = date + "T10:30:00.000Z";
  return {
    id: "s-edit",
    date,
    startedAt: date + "T10:00:00.000Z",
    endedAt: date + "T10:52:00.000Z",
    updatedAt: date + "T10:52:00.000Z",
    editVersion: 3,
    deload: false,
    deletedAt: null,
    name: "Full body A",
    exercises: [
      { exerciseId: "leg-press", sets: [loggedSet(210, "lb", 6, at), loggedSet(200, "lb", 6, at)] },
      { exerciseId: "plank", sets: [loggedSet(null, "kg", 12, at)] },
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

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Edit workout", () => {
  beforeEach(() => { setCount = 0; pushSpy.mockClear(); backSpy.mockClear(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("past-lifts menu offers Edit workout and pushes the edit page after the exit", async () => {
    const view = renderPage(dataWith([poundsSession()]), PastLiftsPage, { name: "history" });
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      act(() => { buttonByText(document.body, "Edit workout").click(); });
      await flush(180);
      expect(pushSpy).toHaveBeenCalledWith({ name: "edit-session", id: "s-edit" });
    } finally { view.unmount(); }
  });

  it("Save is disabled until a change, then updates weight/reps keeping the logged unit", async () => {
    const view = renderPage(dataWith([poundsSession()], "kg"), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      const save = buttonByText(view.host, "Save changes");
      expect(save.disabled).toBe(true);

      // The lb set shows its logged unit even though the display unit is kg.
      const weight = inputByLabel(view.host, "Weight for Leg press set 1");
      expect(weight.value).toBe("210");
      expect(weight.closest("label")!.textContent).toContain("lbs");
      expect(weight.inputMode).toBe("decimal");
      const reps = inputByLabel(view.host, "Reps for Leg press set 1");
      expect(reps.inputMode).toBe("numeric");

      typeInto(weight, "215");
      typeInto(reps, "8");
      expect(buttonByText(view.host, "Save changes").disabled).toBe(false);

      act(() => { buttonByText(view.host, "Save changes").click(); });
      await flush();

      const stored = view.data().sessions.find(s => s.id === "s-edit");
      expect(stored?.editVersion).toBe(4);
      expect(stored?.exercises[0]!.sets[0]).toMatchObject({ reps: 8, load: { amount: 215, unit: "lb" } });
      expect(stored?.exercises[0]!.sets[1]).toMatchObject({ reps: 6, load: { amount: 200, unit: "lb" } });
      // Bodyweight set stays load-free.
      expect(stored?.exercises[1]!.sets[0]!.load).toBeNull();
      expect(stored?.exercises[1]!.sets[0]!.reps).toBe(12);
      expect(backSpy).toHaveBeenCalled();
      expect(document.body.textContent).toContain("Workout updated");
    } finally { view.unmount(); }
  });

  it("deleting a set then Undo restores it", async () => {
    const view = renderPage(dataWith([poundsSession()]), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      act(() => {
        view.host.querySelector<HTMLButtonElement>('button[aria-label="Delete set 2 for Leg press"]')!.click();
      });
      await flush(260);
      expect(view.host.querySelector('input[aria-label="Weight for Leg press set 2"]')).toBeNull();
      expect(document.body.textContent).toContain("Set deleted");
      // A deletion counts as a change.
      expect(buttonByText(view.host, "Save changes").disabled).toBe(false);

      const undo = document.body.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]');
      expect(undo).toBeTruthy();
      act(() => { undo!.click(); });
      await flush(60);

      expect(inputByLabel(view.host, "Weight for Leg press set 2").value).toBe("200");
      expect(buttonByText(view.host, "Save changes").disabled).toBe(true);
    } finally { view.unmount(); }
  });

  it("Add set copies the last set's values", async () => {
    const view = renderPage(dataWith([poundsSession()]), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      const addButtons = [...view.host.querySelectorAll("button")].filter(b => b.textContent?.includes("Add set"));
      act(() => { addButtons[0]!.click(); });
      await flush();
      expect(inputByLabel(view.host, "Weight for Leg press set 3").value).toBe("200");
      expect(inputByLabel(view.host, "Reps for Leg press set 3").value).toBe("6");
      expect(buttonByText(view.host, "Save changes").disabled).toBe(false);
    } finally { view.unmount(); }
  });

  it("Back discards unsaved edits", async () => {
    const original = poundsSession();
    const view = renderPage(dataWith([original]), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      typeInto(inputByLabel(view.host, "Weight for Leg press set 1"), "999");
      act(() => { buttonByText(view.host, "Back").click(); });
      await flush();
      expect(backSpy).toHaveBeenCalled();
      const stored = view.data().sessions.find(s => s.id === "s-edit");
      expect(stored?.exercises[0]!.sets[0]!.load).toEqual({ amount: 210, unit: "lb" });
      expect(stored?.editVersion).toBe(original.editVersion);
    } finally { view.unmount(); }
  });

  it("an untouched pre-existing zero-rep set does not block unrelated edits and survives save", async () => {
    const session = poundsSession();
    // Add a legacy set stored with reps 0.
    session.exercises[0]!.sets.push({
      id: "set-legacy-zero",
      kind: "working",
      load: { amount: 150, unit: "lb" },
      reps: 0,
      completedAt: "2026-12-13T10:30:00.000Z",
    });
    const view = renderPage(dataWith([session]), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      // Edit a different set: the zero-rep set must not block Save.
      typeInto(inputByLabel(view.host, "Weight for Leg press set 1"), "215");
      expect(buttonByText(view.host, "Save changes").disabled).toBe(false);

      act(() => { buttonByText(view.host, "Save changes").click(); });
      await flush();

      const stored = view.data().sessions.find(s => s.id === "s-edit");
      // The edited set saved, and the untouched zero-rep set survived.
      expect(stored?.exercises[0]!.sets[0]).toMatchObject({ reps: 6, load: { amount: 215, unit: "lb" } });
      const legacy = stored?.exercises[0]!.sets.find(s => s.id === "set-legacy-zero");
      expect(legacy).toMatchObject({ reps: 0, load: { amount: 150, unit: "lb" } });
    } finally { view.unmount(); }
  });

  it("a zero-rep set the person typed in does block Save", async () => {
    const view = renderPage(dataWith([poundsSession()]), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      // Clear the reps on set 1 (type then delete).
      const reps = inputByLabel(view.host, "Reps for Leg press set 1");
      typeInto(reps, "");
      expect(buttonByText(view.host, "Save changes").disabled).toBe(true);
      expect(view.host.textContent).toContain("Enter reps for each set");
    } finally { view.unmount(); }
  });

  it("editing the workout name and note saves them", async () => {
    const view = renderPage(dataWith([poundsSession()]), EditSessionPage, { name: "edit-session", id: "s-edit" });
    try {
      await flush();
      const nameInput = inputByLabel(view.host, "Workout name");
      typeInto(nameInput, "Leg day");
      const noteInput = inputByLabel(view.host, "Notes (optional)");
      typeInto(noteInput, "Felt strong");
      expect(buttonByText(view.host, "Save changes").disabled).toBe(false);

      act(() => { buttonByText(view.host, "Save changes").click(); });
      await flush();

      const stored = view.data().sessions.find(s => s.id === "s-edit");
      expect(stored?.name).toBe("Leg day");
      expect(stored?.note).toBe("Felt strong");
    } finally { view.unmount(); }
  });
});
