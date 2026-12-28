// @vitest-environment happy-dom
/* Build 180: the exercise card shows the lift's own note under its title, where
 * the "Mike's call" row used to be. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { equipment, initialTraining, newLift, type Training } from "../src/lib/train/workout";
import type { ExerciseSlot } from "../src/lib/train/types";

// Premium with Coach on: the only setup that ever showed the "Mike's call" row.
vi.mock("../src/state/PremiumContext", async original => {
  const real = await original<typeof import("../src/state/PremiumContext")>();
  return { ...real, usePremium: () => ({ ...real.usePremium(), isPremium: true }) };
});

const BENCH = "barbell-bench-press";

function seed(note?: string) {
  const slot: ExerciseSlot = { id: "slot-bench", exerciseId: BENCH, role: "main", sets: 2,
    reps: { min: 8, max: 12 }, restSeconds: 90, targetRir: 2, progression: "double" };
  const training: Training = {
    ...initialTraining(),
    draft: { id: "draft-1", name: "Full body A", unit: "kg", start: Date.now() - 60_000,
      lifts: [{ ...newLift(BENCH, slot), note }] },
    settings: { ...initialTraining().settings, enabled: true, unit: "kg", equipment: [...equipment], excludedExercises: [] },
  };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
}

let showLogger: () => void;
let coaching = false;
function Opener() {
  const training = useTraining();
  showLogger = () => training.show("logger");
  coaching = training.coaching;
  return null;
}

let root: Root;
let host: HTMLDivElement;
function openLogger() {
  act(() => {
    root.render(createElement(PremiumProvider, null,
      createElement(AppStateProvider, null,
        createElement(UndoToastProvider, null,
          createElement(TrainingProvider, { suspended: false }, createElement(Opener))))));
  });
  act(() => showLogger());
}

const card = () => document.querySelector<HTMLElement>(".tr-logger .tr-lift")!;
const note = () => card().querySelector<HTMLTextAreaElement>(".tr-lift-note textarea");

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.animate !== "function") proto.animate = () => ({ cancel() {}, finish() {}, onfinish: null });
  if (typeof proto.getAnimations !== "function") proto.getAnimations = () => [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

describe("exercise card notes", () => {
  it("has no Mike's call row, even with Coach on", () => {
    seed("Up one");
    openLogger();
    expect(coaching).toBe(true);
    expect(document.body.textContent).not.toMatch(/Mike.s call/);
    expect(card().querySelector(".tr-call")).toBeNull();
  });

  it("shows the note once, between the title and the sets", () => {
    seed("Up one");
    openLogger();
    expect(card().querySelectorAll(".tr-lift-note")).toHaveLength(1);
    expect(note()!.value).toBe("Up one");
    const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(card().querySelector(".tr-lift-head")!, note()!)).toBe(true);
    expect(after(note()!, card().querySelector(".tr-set")!)).toBe(true);
  });

  it("leaves no row behind without a note, and keeps the Notes button", () => {
    seed("   ");
    openLogger();
    expect(note()).toBeNull();
    expect(card().querySelector(".tr-lift-note-slot")!.childElementCount).toBe(0);
    expect([...card().querySelectorAll("button")].some(b => b.textContent?.trim() === "Notes")).toBe(true);
  });

  it("opens in place, with no sheet, and closes again when nothing was written", () => {
    seed("");
    openLogger();
    const button = (name: string) => [...card().querySelectorAll("button")].find(b => b.textContent?.trim() === name);
    act(() => button("Notes")!.click());
    expect(document.querySelector(".tr-sheet")).toBeNull();
    expect(document.activeElement).toBe(note());
    expect(note()!.getAttribute("aria-label")).toBe("Notes");
    expect(note()!.placeholder).toBe("Add a note");
    act(() => button("Done")!.click());
    expect(document.activeElement).not.toBe(note());
    expect(button("Notes")).toBeTruthy();
    expect(card().querySelector(".tr-lift-note-slot > *")?.getAttribute("data-state") ?? "gone").not.toBe("open");
  });
});
