// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining, replaceSession } from "../src/lib/train/workout";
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

import { PastLiftsPage, SessionPage } from "../src/components/train/PastLifts";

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

function session(over: Partial<WorkoutSession> & { id: string; date: string }): WorkoutSession {
  const endedAt = over.date + "T10:52:00.000Z";
  return {
    startedAt: over.date + "T10:00:00.000Z",
    endedAt,
    deload: false,
    updatedAt: endedAt,
    editVersion: 1,
    deletedAt: null,
    exercises: over.exercises ?? [],
    ...over,
  };
}

function legSession(id: string, date: string, load: number, unit: WeightUnit = "kg"): WorkoutSession {
  const at = date + "T10:30:00.000Z";
  return session({
    id, date,
    exercises: [
      { exerciseId: "leg-press", sets: [loggedSet(load, unit, 6, at), loggedSet(load - 5, unit, 6, at)] },
      { exerciseId: "plank", sets: [loggedSet(null, unit, 12, at)] },
    ],
  });
}

function dataWith(sessions: WorkoutSession[], unit: WeightUnit = "kg", draft?: Training["draft"]): Training {
  const base = initialTraining();
  return { ...base, sessions, draft, settings: { ...base.settings, unit } };
}

const nav: TrainNav = {
  route: { name: "history" },
  push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn(),
};

const showSpy = vi.fn();

function renderPage(initial: Training, Page: () => ReactNode = PastLiftsPage, route: TrainNav["route"] = { name: "history" }): { host: HTMLElement; data: () => Training; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const pageNav: TrainNav = { ...nav, route };

  function Harness() {
    const [data, setData] = useState(initial);
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: showSpy,
      page: null,
    };
    // Create the page element here, on every render, so React never bails
    // out on a referentially identical element and misses the new data.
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

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Past lifts", () => {
  beforeEach(() => { setCount = 0; vi.clearAllMocks(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("groups by week, newest first, with week totals", async () => {
    const newest = legSession("s-new", "2026-12-13", 95);
    const mid = legSession("s-mid", "2026-12-11", 80);
    const olderWeek = legSession("s-old", "2026-12-06", 70);
    const view = renderPage(dataWith([olderWeek, newest, mid]));
    try {
      await flush();
      const text = view.host.textContent ?? "";
      expect(text).toContain("3 workouts · 3 in December");
      const thisWeek = text.indexOf("Dec 7 – 13");
      const lastWeek = text.indexOf("Nov 30 – Dec 6");
      expect(thisWeek).toBeGreaterThan(-1);
      expect(lastWeek).toBeGreaterThan(thisWeek);
      // Newest session (Dec 13) renders before Dec 11, both before the older week.
      expect(text.indexOf("Sun, Dec 13")).toBeLessThan(text.indexOf("Fri, Dec 11"));
      expect(text.indexOf("Fri, Dec 11")).toBeLessThan(text.indexOf("Sun, Dec 6"));
      expect(text).toContain("2 lifts ·");
      expect(text).toContain("Best 95 kg × 6");
      expect(text).not.toMatch(/on this device/i);
    } finally { view.unmount(); }
  });

  it("delete hides the session and Undo restores it, leaving stored sets untouched", async () => {
    const target = legSession("s-del", "2026-12-13", 95);
    const other = legSession("s-keep", "2026-12-11", 80);
    const setsBefore = JSON.stringify(target.exercises);
    const view = renderPage(dataWith([target, other]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      expect(more).toBeTruthy();
      act(() => { more!.click(); });
      act(() => { buttonByText(document.body, "Delete workout").click(); });
      await flush(280);

      const stored = view.data().sessions.find(s => s.id === "s-del");
      expect(stored?.deletedAt).toBeTruthy();
      expect(stored?.editVersion).toBe(target.editVersion + 1);
      expect(view.host.textContent).not.toContain("Sun, Dec 13");
      expect(JSON.stringify(stored?.exercises)).toBe(setsBefore);

      const undo = document.body.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]');
      expect(undo).toBeTruthy();
      expect(document.body.textContent).toContain("Workout deleted");
      act(() => { undo!.click(); });
      await flush(120);

      const restored = view.data().sessions.find(s => s.id === "s-del");
      expect(restored?.deletedAt).toBeNull();
      expect(JSON.stringify(restored?.exercises)).toBe(setsBefore);
      expect(view.host.textContent).toContain("Sun, Dec 13");
    } finally { view.unmount(); }
  });

  it("delete commits to data immediately, without waiting for the exit animation", async () => {
    const target = legSession("s-del-now", "2026-12-13", 95);
    const other = legSession("s-keep-now", "2026-12-11", 80);
    const view = renderPage(dataWith([target, other]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      act(() => { buttonByText(document.body, "Delete workout").click(); });
      // No flush — the data commit is synchronous within the same act batch.
      const stored = view.data().sessions.find(s => s.id === "s-del-now");
      expect(stored?.deletedAt).toBeTruthy();
      expect(stored?.editVersion).toBe(target.editVersion + 1);
      // Undo toast is already up.
      expect(document.body.textContent).toContain("Workout deleted");
    } finally { view.unmount(); }
  });

  it("deleted sessions do not impact PRs for remaining sessions", async () => {
    // base (80kg, oldest) stays. strong (100kg, middle) is deleted.
    // weak (90kg, newest): with strong in history, 90 < 100 so no PR on weak's card.
    // With strong deleted, weak's history is only base (80kg), so 90 > 80 → PR.
    const base = legSession("s-base", "2026-12-01", 80);
    const strong = legSession("s-strong", "2026-12-06", 100);
    const weak = legSession("s-weak", "2026-12-13", 90);
    const view = renderPage(dataWith([base, strong, weak]));
    const cardWith = (dateLabel: string): string => {
      const card = [...view.host.querySelectorAll(".tr-hist-card")]
        .find(c => c.textContent?.includes(dateLabel));
      return card?.textContent ?? "";
    };
    try {
      await flush();
      // Before deletion: weak's card (Dec 13) has strong (100kg) in history → no PR.
      expect(cardWith("Dec 13")).not.toContain("PR");
      // Strong's card (Dec 6) does have a PR (100 > 80).
      expect(cardWith("Dec 6")).toContain("PR");

      // Delete the middle session (strong, Dec 6). List is newest-first:
      // weak (Dec 13) = index 0, strong (Dec 6) = index 1, base (Dec 1) = index 2.
      const moreButtons = view.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { moreButtons[1]!.click(); });
      act(() => { buttonByText(document.body, "Delete workout").click(); });
      await flush(280);

      // After deletion: weak's history is only base (80kg). 90 > 80 → PR on weak's card.
      expect(cardWith("Dec 13")).toContain("PR");
      // The deleted session's card is gone.
      expect(cardWith("Dec 6")).toBe("");
      // Base session is untouched.
      expect(cardWith("Dec 1")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("copies exactly the four sets previewed after editing a seven-set squat", async () => {
    const source = legSession("edited", "2026-12-13", 95);
    const sets = Array.from({ length: 7 }, (_, i) => loggedSet(95 + i, "kg", 6, source.endedAt!));
    source.exercises = [{ exerciseId: "barbell-back-squat", sets }];
    const [edited] = replaceSession([source], {
      ...source, exercises: [{ ...source.exercises[0], sets: sets.map((set, i) =>
        i < 3 ? { ...set, kind: "warmup" as const } : set) }],
    });
    const view = renderPage(dataWith([edited]));
    try {
      await flush();
      expect(view.host.querySelector(".tr-hist-ex-left")?.textContent).toContain("4 ×");
      act(() => { buttonByText(view.host, "Copy and start").click(); });
      await flush();
      const lift = view.data().draft!.lifts[0];
      expect(lift.slot.sets).toBe(4);
      expect(lift.rows.map(row => row.hint?.weight)).toEqual(["98", "99", "100", "101"]);
      expect(view.data().sessions[0].exercises[0].sets).toHaveLength(7);
    } finally { view.unmount(); }
  });

  it("copy and start builds a draft with empty rows and hints from that session", async () => {
    const source = legSession("s-copy", "2026-12-13", 95);
    const view = renderPage(dataWith([source]));
    try {
      await flush();
      act(() => { buttonByText(view.host, "Copy and start").click(); });
      await flush();
      expect(showSpy).toHaveBeenCalledWith("logger");
      const draft = view.data().draft;
      expect(draft).toBeTruthy();
      expect(draft!.sourceSessionId).toBe("s-copy");
      const leg = draft!.lifts.find(l => l.slot.exerciseId === "leg-press");
      expect(leg).toBeTruthy();
      expect(leg!.rows.length).toBe(2);
      for (const row of leg!.rows) {
        expect(row.weight).toBe("");
        expect(row.reps).toBe("");
        expect(row.hint?.weight).toBeTruthy();
        expect(row.hint?.reps).toBeTruthy();
      }
      expect(leg!.rows[0]!.hint?.weight).toBe("95");
    } finally { view.unmount(); }
  });

  it("shows ≈ values and a logged-in note for a lb session when the display unit is kg", async () => {
    const pounds = legSession("s-lb", "2026-12-13", 210, "lb");
    const view = renderPage(dataWith([pounds], "kg"));
    try {
      await flush();
      const text = view.host.textContent ?? "";
      expect(text).toContain("≈");
      expect(text).toContain("logged in lbs");
      expect(text).toContain("≈95.5 kg × 6");
    } finally { view.unmount(); }
  });

  it("detail shows per-exercise sets, a PR tag, and a sticky copy button", async () => {
    const earlier = legSession("s-earlier", "2026-12-06", 80);
    const current = legSession("s-detail", "2026-12-13", 95);
    const view = renderPage(dataWith([earlier, current]), SessionPage, { name: "session", id: "s-detail" });
    try {
      await flush();
      const text = view.host.textContent ?? "";
      expect(text).toContain("Sun, Dec 13 · 52 min · 3 sets");
      expect(text).toContain("Leg press");
      expect(text).toContain("95 kg");
      expect(text).toContain("Heaviest weight PR");
      expect(text).toContain("Copy and start");
      expect(view.host.querySelector(".tr-hist-prrow")).toBeTruthy();
      expect(view.host.querySelector(".tr-hist-prrow")!.textContent).toContain("95 kg");
    } finally { view.unmount(); }
  });

  it("menu offers copy, save as plan, edit and delete", async () => {
    const view = renderPage(dataWith([legSession("s-menu", "2026-12-13", 95)]));
    try {
      await flush();
      const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout options"]');
      act(() => { more!.click(); });
      await flush();
      const menu = document.body.querySelector('[role="menu"]');
      expect(menu).toBeTruthy();
      expect(menu!.textContent).toContain("Copy and start");
      expect(menu!.textContent).toContain("Save as custom plan");
      expect(menu!.textContent).toContain("Delete workout");
      expect(menu!.textContent).toContain("Edit workout");
      // Frame order: Copy and start, Save as custom plan, Edit workout, Delete workout.
      const labels = [...document.body.querySelectorAll('[role="menuitem"]')].map(b => b.textContent?.trim());
      expect(labels).toEqual([
        expect.stringContaining("Copy and start"),
        expect.stringContaining("Save as custom plan"),
        expect.stringContaining("Edit workout"),
        expect.stringContaining("Delete workout"),
      ]);
    } finally { view.unmount(); }
  });
});
