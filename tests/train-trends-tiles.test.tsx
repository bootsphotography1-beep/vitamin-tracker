// @vitest-environment happy-dom
/* The training squares on Trends: what each shows closed, and what it opens into (Build 180 round 2). */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialTraining, type Training } from "../src/lib/train/workout";
import type { WorkoutSession } from "../src/lib/train/types";

const training = vi.hoisted(() => ({ current: null as unknown as { data: Training; today: string; health: undefined } }));
vi.mock("../src/components/train/TrainingContext", () => ({ useTraining: () => training.current }));

import { ConsistencyCard, LiftsCard } from "../src/components/train/TrendsTraining";
import { MuscleFocusCard } from "../src/components/train/MuscleFocus";

const session = (id: string, date: string, amount: number): WorkoutSession => ({
  id, date, startedAt: date + "T09:00:00Z", endedAt: date + "T10:00:00Z", updatedAt: date + "T10:00:00Z", editVersion: 1, deletedAt: null, deload: false,
  exercises: [{ exerciseId: "barbell-bench-press", sets: [{ id: id + "-1", kind: "working", load: { amount, unit: "kg" }, reps: 5, completedAt: date + "T09:30:00Z" }] }],
});
const sessions = [session("a", "2026-11-03", 100), session("b", "2026-12-15", 110)];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  training.current = { data: { ...initialTraining(), sessions }, today: "2026-12-16", health: undefined };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const render = (node: ReactNode) => act(() => root.render(node));
const find = <E extends Element = HTMLElement>(id: string) => document.body.querySelector<E & HTMLElement>(`[data-testid="${id}"]`);
const press = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
/** A square's drawing is drawn twice while moving, so it carries nothing that would then be doubled. React names each copy's paint apart. */
const plain = (tile: Element) => expect(tile.querySelectorAll("[data-testid], [id]:not(linearGradient):not(pattern):not(mask), button, a, input, [tabindex]")).toHaveLength(0);

describe("Lifts square", () => {
  it("shows growth rather than a weight, and opens with Top set picked", async () => {
    await render(<LiftsCard weight={[]}/>);
    const tile = find("trends-lifts")!;
    expect(tile.textContent).toBe("Lifts+10%");
    expect(tile.querySelector(".sl svg")).not.toBeNull();
    plain(tile);
    expect(find("trends-lifts-expanded")).toBeNull();

    await press(tile);
    await wait(600);
    const card = find("trends-lifts-expanded")!;
    const picked = () => [...find("trends-lift-metric")!.querySelectorAll('button[aria-pressed="true"]')].map(b => b.textContent);
    expect(picked()).toEqual(["Top set"]);
    expect(find("trends-lift-growth")!.textContent).toBe("+10%");
    expect(card.textContent).toContain("All lifts");
    expect(card.querySelectorAll(".tr-trend-bars button")).toHaveLength(12);
    expect(card.querySelector(".tr-trend-lifts")!.textContent).toContain("Barbell bench press");

    await press([...find("trends-lift-metric")!.querySelectorAll("button")].find(b => b.textContent === "Max reps")!);
    expect(picked()).toEqual(["Max reps"]);
    expect(find("trends-lift-growth")!.textContent).toBe("0%");

    await press(card.querySelector(".tt-close")!);
    await wait(600);
    expect(find("trends-lifts-expanded")).toBeNull();
    // Opened again, it starts from Top set.
    await press(tile);
    expect(picked()).toEqual(["Top set"]);
  });
  it("says so in a few words before there is a line", async () => {
    training.current.data = { ...training.current.data, sessions: [] };
    await render(<LiftsCard weight={[]}/>);
    expect(find("trends-lifts")!.textContent).toBe("LiftsNo lifts yet");
    await press(find("trends-lifts")!);
    expect(find("trends-lifts-expanded")!.textContent).toContain("Finish a workout and your volume and lifts start here.");
  });
});

describe("Consistency square", () => {
  it("draws three months and opens into the year", async () => {
    await render(<ConsistencyCard/>);
    const tile = find("trends-consistency")!;
    expect(tile.querySelectorAll(".tr-quarter circle:not(.tr-quarter-today)")).toHaveLength(91);
    expect(tile.querySelectorAll('.tr-quarter circle[data-mark="lift"]')).toHaveLength(2);
    expect(tile.querySelector(".tr-tile-count")!.textContent).toBe("2 days");
    plain(tile);

    await press(tile);
    await wait(600);
    const card = find("trends-consistency-expanded")!;
    expect(card.querySelectorAll(".tr-year-month")).toHaveLength(12);
    expect(card.querySelectorAll("button[data-day]")).toHaveLength(2);
    expect(card.textContent).toContain("2 training days in 12 months");

    await press(find("trends-consistency-glass")!);
    await wait(600);
    expect(find("trends-consistency-expanded")).toBeNull();
  });
});

describe("Muscle focus square", () => {
  it("names the top muscle, and opens into the labelled chart with its tabs", async () => {
    await render(<MuscleFocusCard sessions={sessions} today="2026-12-16"/>);
    const tile = find("trends-muscle-focus")!;
    const top = tile.querySelector(".tr-tile-muscle")!.textContent!;
    expect(top).not.toBe("");
    expect(tile.querySelector("svg text")).toBeNull();
    plain(tile);

    await press(tile);
    await wait(600);
    const card = find("trends-muscle-focus-expanded")!;
    expect(card.querySelectorAll("svg text").length).toBeGreaterThan(3);
    expect(card.querySelector("[data-shown]")!.getAttribute("data-shown")).toBe("true");
    expect(find("trends-muscle-focus-summary")!.textContent).toContain(top.toLowerCase());
    await press(card.querySelector('.tr-focus-wedge[data-top="true"]')!);
    expect(find("trends-muscle-focus-picked")!.textContent).toContain(top);
    await press([...find("trends-muscle-focus-period")!.querySelectorAll("button")].find(b => b.textContent === "Monthly")!);
    expect(find("trends-muscle-focus-picked")).toBeNull();
    expect(card.querySelector("[data-period]")!.getAttribute("data-period")).toBe("month");
  });
});
