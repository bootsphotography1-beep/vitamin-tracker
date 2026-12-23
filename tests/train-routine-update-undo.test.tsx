// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomPlan } from "../src/lib/train/plans";
import type { WorkoutSession } from "../src/lib/train/types";
import { initialTraining, type Training } from "../src/lib/train/workout";
import { pending, type WorkoutSyncState } from "../src/lib/train/workoutSync";

const mock = vi.hoisted(() => ({ training: null as unknown, undo: null as null | (() => void) }));
vi.mock("../src/components/train/TrainingContext", () => ({ useTraining: () => mock.training }));
vi.mock("../src/components/motion/UndoToast", () => ({ useUndoToastOptional: () => ({ showUndoToast: (o: { onUndo: () => void }) => { mock.undo = o.onUndo; } }) }));

import { RoutineUpdate } from "../src/components/train/RoutineUpdate";

const plan: CustomPlan = { id: "p", name: "Push", unit: "kg", createdAt: "2026-12-20T08:00:00.000Z", updatedAt: "2026-12-20T08:00:00.000Z",
  exercises: [{ id: "e", exerciseId: "barbell-bench-press", sets: [{ id: "s", weight: "60", reps: "8", rest: 90 }] }] };
const session: WorkoutSession = { id: "w", customPlanId: "p", name: "Push", date: "2026-12-22", startedAt: "2026-12-22T08:00:00.000Z", endedAt: "2026-12-22T09:00:00.000Z",
  updatedAt: "2026-12-22T09:00:00.000Z", editVersion: 1, deletedAt: null, deload: false,
  exercises: [{ exerciseId: "barbell-bench-press", slotId: "e", sets: [{ id: "l", kind: "working", load: { amount: 70, unit: "kg" }, reps: 8, completedAt: "2026-12-22T08:30:00.000Z" }] }] };

let data: Training;
let root: Root;
let host: HTMLElement;
function Harness() {
  const [value, setData] = useState<Training>(() => ({ ...initialTraining(), plans: [plan] }));
  data = value;
  mock.training = { data: value, setData };
  return createElement(RoutineUpdate, { session });
}
const weight = () => data.plans[0].exercises[0].sets[0].weight;
const tap = () => {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === "Update routine")!;
  for (const box of host.querySelectorAll<HTMLButtonElement>('[aria-checked="false"]')) act(() => box.click());
  act(() => button.click());
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now: Date.parse("2026-12-22T09:01:00.000Z"), toFake: ["Date"] });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(createElement(Harness)));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("Undo is a newer edit than the update workout sync may already have sent, and the update can be made again", () => {
  tap();
  expect(weight()).toBe("70");
  const sent = data.plans[0];

  vi.setSystemTime(Date.parse("2026-12-22T09:01:04.000Z"));
  act(() => mock.undo!());
  expect(data.plans).toHaveLength(1);
  expect(data.plans[0].exercises).toEqual(plan.exercises);
  const state: WorkoutSyncState = { v: 1, on: true, owner: "me", since: null, cursor: null, removed: {}, foreign: {}, at: null,
    items: { "routine:p": { v: 1, h: "sent", u: sent.updatedAt } } };
  const next = pending(data, state);
  expect(next.refetch).toBe(false);
  expect(next.rows.map(r => r.item_id)).toEqual(["p"]);

  tap();
  expect(weight()).toBe("70");
  expect(data.plans).toHaveLength(1);
});
