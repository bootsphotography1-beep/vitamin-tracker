import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useEffect, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

/* The log-to-ring motion (design handoff §3, storyboard 203:888 / frame 06).
 *
 * The timeline is pure, so it is pinned at exact milliseconds (0 / 300 / 700 /
 * 1100 / 1500). The component is driven with a manual animation-frame clock, so
 * the haptic cadence, the tap-to-finish and the Reduce Motion path are asserted
 * on what the app actually does, not on the arithmetic restated in a test. */

const haptics = vi.hoisted(() => ({ calls: [] as Array<{ kind: string; at: number }>, clock: { now: 0 } }));
vi.mock("../src/lib/haptics", () => ({
  haptic: (kind: string) => {
    haptics.calls.push({ kind, at: haptics.clock.now });
  },
}));

import {
  CARD_EXIT_END_MS,
  CARD_EXIT_START_MS,
  LIGHT_HAPTIC_MIN_GAP_MS,
  MAX_LOG_PARTICLES,
  PARTICLE_FLIGHT_MS,
  PARTICLE_STAGGER_MS,
  PARTICLE_START_MS,
  ROUTE_ENTER_MS,
  ROW_HIGHLIGHT_MS,
  SCORE_COUNT_END_MS,
  SCORE_COUNT_START_MS,
  SEGMENT_PULSE_MS,
  FULL_MOTION,
  arcPoint,
  buildLogMotionPlan,
  cardFrameAt,
  displayScoreAt,
  hapticsBetween,
  particleFramesAt,
  particleInFlight,
  particleLandMs,
  particleProgressAt,
  planHaptics,
  ringFrameAt,
  selectGainedSegments,
  springProgress,
  type LogMotionMode,
} from "../src/lib/logRingMotion";
import { LogToRingMotion } from "../src/components/LogToRingMotion";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { AddFoodSheet } from "../src/components/AddFoodSheet";
import { App } from "../src/App";
import { AuthProvider } from "../src/state/AuthContext";
import {
  AppStateProvider,
  initialAppState,
  reducer,
  useAppState,
  type AppState,
  type PendingLogMotion,
  type PortionTarget,
  type View,
} from "../src/state/AppStateContext";
import { SCORE_NUTRIENT_IDS, type MicronutrientScore } from "../src/components/diaryNutrientPreviewModel";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { Food } from "../src/data/foodTypes";
import { getFoodResolver } from "../src/lib/foods";
import { addDays, todayKey } from "../src/lib/dates";
import { segmentTargetPoint } from "../src/components/ScoreRing3D";
import { STORAGE_KEY, defaultState, type DiaryEntry, type PersistedState } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = "2026-12-03";

const PROFILE = {} as Parameters<typeof buildLogMotionPlan>[3];
const getFood = getFoodResolver([]);
const OATS = "usda-173904";
const SPINACH = "usda-168462";
const BANANA = "usda-173944";

function entry(id: string, foodId: string, grams: number, over: Partial<DiaryEntry> = {}): DiaryEntry {
  return { id, date: DAY, foodId, grams, name: foodId, meal: "breakfast", addedAt: 1, ...over };
}

/** A hand-built score: every segment at `coverage`, with per-nutrient overrides. */
function score(base: number, over: Partial<Record<NutrientId, number>> = {}): MicronutrientScore {
  const segments = SCORE_NUTRIENT_IDS.map((id) => ({
    id,
    label: NUTRIENT_MAP[id].label,
    group: "mineral" as const,
    state: "low" as const,
    coverage: over[id] ?? base,
  }));
  return { segments, covered: 0, total: segments.length, score: 10, vitamins: { covered: 0, total: 14 }, minerals: { covered: 0, total: 12 }, electrolytes: { covered: 0, total: 2 }, lowLabels: [] };
}

/** The reference log: oats on an empty day lights well over 12 segments. */
const oatsPlan = () => buildLogMotionPlan([], entry("n-1", OATS, 150), getFood, PROFILE);

/* ------------------------------------------------------------------ */
/* the storyboard's numbers                                            */
/* ------------------------------------------------------------------ */

describe("storyboard constants", () => {
  it("pins every number of HANDOFF §3", () => {
    expect(MAX_LOG_PARTICLES).toBe(12);
    expect(ROUTE_ENTER_MS).toBe(280);
    expect(PARTICLE_START_MS).toBe(250);
    expect(PARTICLE_FLIGHT_MS).toBe(520);
    expect(PARTICLE_STAGGER_MS).toBe(55);
    expect(SEGMENT_PULSE_MS).toBe(260);
    expect(SCORE_COUNT_START_MS).toBe(300);
    expect(SCORE_COUNT_END_MS).toBe(1250);
    expect(CARD_EXIT_START_MS).toBe(1150);
    expect(CARD_EXIT_END_MS).toBe(1550);
    expect(ROW_HIGHLIGHT_MS).toBe(1600);
    expect(LIGHT_HAPTIC_MIN_GAP_MS).toBe(45);
  });

  it("launches particle i at 250 + i × 55 ms and lands it 520 ms later", () => {
    expect(particleLandMs(0)).toBe(770);
    expect(particleLandMs(3)).toBe(250 + 3 * 55 + 520);
    expect(particleLandMs(11)).toBe(1375);
  });
});

/* ------------------------------------------------------------------ */
/* which nutrients fly                                                 */
/* ------------------------------------------------------------------ */

describe("nutrient-gain particle selection", () => {
  it("keeps only nutrients whose coverage grew, largest gain first", () => {
    const [a, b, c, d, e] = ["calcium", "iron", "zinc", "magnesium", "vitaminC"] as NutrientId[];
    const before = score(0.2);
    const after = score(0.2, { [a]: 0.9, [b]: 0.5, [c]: 0.2, [d]: 0.1, [e]: 1 });
    const gained = selectGainedSegments(before, after);
    // calcium +0.7, iron +0.3, vitamin C +0.8: unchanged zinc and decreased magnesium are out.
    expect(gained.map((g) => g.id)).toEqual([e, a, b]);
    expect(gained.map((g) => Math.round(g.delta * 10) / 10)).toEqual([0.8, 0.7, 0.3]);
    expect(gained.every((g, i) => i === 0 || g.delta <= gained[i - 1].delta)).toBe(true);
  });

  it("ignores a change smaller than the epsilon", () => {
    const id = SCORE_NUTRIENT_IDS[4];
    expect(selectGainedSegments(score(0.3), score(0.3, { [id]: 0.3 + 5e-7 }))).toEqual([]);
    expect(selectGainedSegments(score(0.3), score(0.3, { [id]: 0.3 + 5e-6 }))).toHaveLength(1);
  });

  it("breaks a tie in ring order, so the same food always flies the same way", () => {
    const [x, y] = [SCORE_NUTRIENT_IDS[9], SCORE_NUTRIENT_IDS[2]];
    const gained = selectGainedSegments(score(0), score(0, { [x]: 0.5, [y]: 0.5 }));
    expect(gained.map((g) => g.id)).toEqual([y, x]);
    expect(gained.map((g) => g.segmentIndex)).toEqual([2, 9]);
  });

  it("caps a real log at 12 particles, and the rest light together with the last landing", () => {
    const plan = oatsPlan();
    expect(plan.particles).toHaveLength(MAX_LOG_PARTICLES);
    expect(plan.overflow.length).toBeGreaterThan(0);
    // Largest gains first; the overflow never out-gains a particle.
    const deltas = plan.particles.map((p) => p.delta);
    expect(deltas).toEqual([...deltas].sort((p, q) => q - p));
    expect(Math.max(...plan.overflow.map((s) => s.delta))).toBeLessThanOrEqual(deltas[deltas.length - 1]);
    expect(plan.particles.map((p) => p.index)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(plan.particles[0].startMs).toBe(250);
    expect(plan.lastLandMs).toBe(1375);
  });

  it("flies nothing for a nutrient the food does not add", () => {
    const only: Food = {
      id: "t-only-c",
      name: "Only vitamin C",
      source: "label",
      per100g: { energy: 10, vitaminC: 90 },
      servings: [{ label: "100 g", grams: 100 }],
    };
    const resolve = (id: string) => (id === only.id ? only : undefined);
    const plan = buildLogMotionPlan([], entry("n", only.id, 100), resolve, PROFILE);
    expect(plan.particles.map((p) => p.id)).toEqual(["vitaminC"]);
    expect(plan.overflow).toEqual([]);
    // A food that reports no micronutrients flies nothing at all.
    const bare = { ...only, id: "t-bare", per100g: { energy: 10 } } as Food;
    const none = buildLogMotionPlan([], entry("n", bare.id, 100), (id) => (id === bare.id ? bare : undefined), PROFILE);
    expect(none.particles).toEqual([]);
    expect(none.lastLandMs).toBe(0);
  });

  it("compares against the day before the log, and counts the score up from 0 on an empty day", () => {
    const first = oatsPlan();
    expect(first.beforeScoreValue).toBe(0);
    expect(first.beforeScore.score).toBeNull();
    expect(first.afterScoreValue).toBe(first.afterScore.score);
    // The same food a second time moves the ring from where it already was.
    const second = buildLogMotionPlan([entry("n-0", OATS, 150)], entry("n-1", OATS, 150), getFood, PROFILE);
    expect(second.beforeScoreValue).toBe(first.afterScoreValue);
    // Other days and the new row itself never count as "before".
    const stray = buildLogMotionPlan(
      [entry("old", SPINACH, 300, { date: "2026-12-02" }), entry("n-1", OATS, 150)],
      entry("n-1", OATS, 150),
      getFood,
      PROFILE,
    );
    expect(stray.beforeScore.score).toBeNull();
    expect(stray.particles.map((p) => p.id)).toEqual(first.particles.map((p) => p.id));
  });
});

/* ------------------------------------------------------------------ */
/* the timeline, frame by frame                                        */
/* ------------------------------------------------------------------ */

describe("timeline states", () => {
  const plan = oatsPlan();
  const origin = { x: 200, y: 700 };
  const rect = { left: 60, top: 150, width: 264, height: 264 } as DOMRect;
  const targets = plan.particles.map((p) => segmentTargetPoint(rect, p.segmentIndex, 28, p.after));
  const at = (ms: number, mode: LogMotionMode = FULL_MOTION) => ({
    card: cardFrameAt(ms, mode),
    ring: ringFrameAt(plan, ms, mode, 5000),
    particles: particleFramesAt(plan, ms, mode, origin, targets),
  });
  const flying = (ms: number) => at(ms).particles.filter((p) => p.visible).length;
  const landed = (ms: number) => Object.keys(at(ms).ring.segmentPulseTimestamps ?? {}).length;

  it("0 ms: the card is about to spring in (.94, 24 pt down), nothing has flown, the score is the old one", () => {
    const f = at(0);
    expect(f.card.scale).toBeCloseTo(0.94, 5);
    expect(f.card.translateY).toBeCloseTo(24, 5);
    expect(f.card.opacity).toBe(0);
    expect(flying(0)).toBe(0);
    expect(f.ring.displayScoreOverride).toBe(plan.beforeScoreValue);
    expect(f.ring.segmentPulseTimestamps).toBeNull();
    for (const p of plan.particles) expect(f.ring.segmentCoverageOverrides[p.id]).toBe(p.before);
  });

  it("300 ms: the card has sprung to ~1.06, the first particle is up, the count-up is just starting", () => {
    const f = at(300);
    expect(f.card.scale).toBeGreaterThan(1.05);
    expect(f.card.scale).toBeLessThan(1.07);
    expect(Math.abs(f.card.translateY)).toBeLessThan(1);
    expect(f.card.opacity).toBe(1);
    expect(flying(300)).toBe(1);
    expect(f.particles[0].progress).toBeGreaterThan(0);
    expect(landed(300)).toBe(0);
    expect(f.ring.displayScoreOverride).toBe(plan.beforeScoreValue);
  });

  it("700 ms: nine particles are in the air and none has landed yet", () => {
    const f = at(700);
    // Particle i is up from 250 + 55 i: i = 0…8 have launched.
    expect(flying(700)).toBe(9);
    expect(landed(700)).toBe(0);
    expect(f.ring.displayScoreOverride).toBeGreaterThan(plan.beforeScoreValue);
    expect(f.ring.displayScoreOverride).toBeLessThan(plan.afterScoreValue);
    expect(f.card.scale).toBeCloseTo(1.06, 2);
  });

  it("1100 ms: seven segments have landed and lit, each with its own landing timestamp", () => {
    const f = at(1100);
    // 770 + 55 i ≤ 1100  →  i = 0…6
    expect(landed(1100)).toBe(7);
    plan.particles.forEach((p, i) => {
      expect(f.ring.segmentCoverageOverrides[p.id]).toBe(i <= 6 ? p.after : p.before);
      if (i <= 6) expect(f.ring.segmentPulseTimestamps![p.id]).toBe(5000 + 770 + 55 * i);
    });
    expect(f.card.opacity).toBe(1);
    expect(f.card.scale).toBeCloseTo(1.06, 2);
  });

  it("1500 ms: every segment is lit, the score is final and the card is mostly gone", () => {
    const f = at(1500);
    expect(landed(1500)).toBe(12);
    expect(f.ring.displayScoreOverride).toBe(plan.afterScoreValue);
    expect(flying(1500)).toBe(0);
    expect(f.card.opacity).toBeGreaterThan(0);
    expect(f.card.opacity).toBeLessThan(0.2);
    expect(f.card.scale).toBeGreaterThan(0.92);
    expect(f.card.scale).toBeLessThan(0.95);
    expect(f.card.translateY).toBeGreaterThan(150);
    // Segments the cap left out light together with the last landing.
    for (const s of plan.overflow) expect(f.ring.segmentCoverageOverrides[s.id]).toBe(s.after);
    expect(at(1374).ring.segmentCoverageOverrides[plan.overflow[0].id]).toBe(plan.overflow[0].before);
  });

  it("1550 ms: the card is out of sight", () => {
    expect(cardFrameAt(CARD_EXIT_END_MS, FULL_MOTION).opacity).toBe(0);
    expect(cardFrameAt(CARD_EXIT_END_MS, FULL_MOTION).scale).toBeCloseTo(0.92, 5);
    expect(cardFrameAt(CARD_EXIT_START_MS, FULL_MOTION).opacity).toBe(1);
  });

  it("the ring signature changes only when something visible changes", () => {
    const sig = (ms: number) => at(ms).ring.signature;
    expect(sig(0)).toBe(sig(100));
    expect(sig(700)).not.toBe(sig(300));
    expect(sig(1400)).toBe(sig(1590));
  });

  it("counts the score with an ease-out between 300 and 1250 ms", () => {
    expect(displayScoreAt(plan, 299, FULL_MOTION)).toBe(plan.beforeScoreValue);
    expect(displayScoreAt(plan, 1250, FULL_MOTION)).toBe(plan.afterScoreValue);
    const mid = (plan.beforeScoreValue + plan.afterScoreValue) / 2;
    // Ease-out is ahead of linear at the halfway point.
    expect(displayScoreAt(plan, 775, FULL_MOTION)).toBeGreaterThan(mid);
    const samples = Array.from({ length: 20 }, (_, i) => displayScoreAt(plan, 300 + i * 50, FULL_MOTION));
    expect(samples).toEqual([...samples].sort((a, b) => a - b));
  });

  it("springs 320/26 from .94 to 1.06 without ever jumping at the 280 ms mark", () => {
    expect(springProgress(0)).toBe(0);
    const before = cardFrameAt(279, FULL_MOTION).scale;
    const after = cardFrameAt(281, FULL_MOTION).scale;
    expect(Math.abs(after - before)).toBeLessThan(0.005);
    // A small overshoot, then it settles on 1.06.
    const peak = Math.max(...Array.from({ length: 60 }, (_, i) => cardFrameAt(i * 10, FULL_MOTION).scale));
    expect(peak).toBeGreaterThan(1.06);
    expect(peak).toBeLessThan(1.07);
    expect(cardFrameAt(1000, FULL_MOTION).scale).toBeCloseTo(1.06, 4);
  });
});

describe("particle flight", () => {
  it("runs 520 ms through cubic-bezier(.3, 0, .2, 1)", () => {
    expect(particleProgressAt(0, 250)).toBe(0);
    expect(particleProgressAt(0, 250 + 520)).toBe(1);
    expect(particleProgressAt(2, 250 + 2 * 55)).toBe(0);
    // Eased: ahead of linear in the middle, and monotonic.
    expect(particleProgressAt(0, 250 + 260)).toBeGreaterThan(0.5);
    const progress = Array.from({ length: 27 }, (_, i) => particleProgressAt(0, 250 + i * 20));
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(particleInFlight(0, 250)).toBe(false);
    expect(particleInFlight(0, 251)).toBe(true);
    expect(particleInFlight(0, 770)).toBe(false);
  });

  it("follows a quadratic arc from the card to the segment", () => {
    const origin = { x: 200, y: 700 };
    const target = { x: 160, y: 220 };
    expect(arcPoint(0, origin, target, 0)).toEqual(origin);
    expect(arcPoint(1, origin, target, 0)).toEqual(target);
    const mid = arcPoint(0.5, origin, target, 0);
    // It bows sideways, away from the straight chord…
    expect(Math.abs(mid.x - (origin.x + target.x) / 2)).toBeGreaterThan(20);
    // …alternating left and right so the paths fan out.
    const other = arcPoint(0.5, origin, target, 1);
    expect(Math.sign(mid.x - 180)).toBe(-Math.sign(other.x - 180));
  });

  it("aims at the lit face of each segment on the ring", () => {
    const plan = oatsPlan();
    const rect = { left: 60, top: 150, width: 264, height: 264 } as DOMRect;
    const targets = plan.particles.map((p) => segmentTargetPoint(rect, p.segmentIndex, 28, p.after));
    const frames = particleFramesAt(plan, particleLandMs(3) - 1, FULL_MOTION, { x: 200, y: 700 }, targets);
    expect(frames[3].x).toBeCloseTo(targets[3].x, 0);
    expect(frames[3].y).toBeCloseTo(targets[3].y, 0);
  });
});

/* ------------------------------------------------------------------ */
/* Reduce Motion and the flat ring                                     */
/* ------------------------------------------------------------------ */

describe("reduced motion", () => {
  const plan = oatsPlan();
  const reduced: LogMotionMode = { reduced: true, flight: false };
  const flat: LogMotionMode = { reduced: false, flight: false };

  it("shows no flight at any moment", () => {
    for (const ms of [0, 300, 700, 1100, 1500]) {
      const frames = particleFramesAt(plan, ms, reduced, { x: 0, y: 0 }, plan.particles.map(() => ({ x: 100, y: 100 })));
      expect(frames.every((p) => !p.visible && p.opacity === 0)).toBe(true);
    }
  });

  it("only fades the card in and out: it never scales or travels", () => {
    expect(cardFrameAt(0, reduced)).toEqual({ opacity: 0, scale: 1, translateY: 0 });
    const mid = cardFrameAt(140, reduced);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
    expect(mid.scale).toBe(1);
    expect(cardFrameAt(700, reduced)).toEqual({ opacity: 1, scale: 1, translateY: 0 });
    const out = cardFrameAt(1350, reduced);
    expect(out.opacity).toBeGreaterThan(0);
    expect(out.opacity).toBeLessThan(1);
    expect(cardFrameAt(1550, reduced).opacity).toBe(0);
  });

  it("cross-fades every segment and the score to the new state in one step, with no landing pulses", () => {
    const before = ringFrameAt(plan, 299, reduced, 9000);
    const after = ringFrameAt(plan, 300, reduced, 9000);
    expect(before.displayScoreOverride).toBe(plan.beforeScoreValue);
    expect(after.displayScoreOverride).toBe(plan.afterScoreValue);
    for (const p of plan.particles) {
      expect(before.segmentCoverageOverrides[p.id]).toBe(p.before);
      expect(after.segmentCoverageOverrides[p.id]).toBe(p.after);
    }
    for (const s of plan.overflow) expect(after.segmentCoverageOverrides[s.id]).toBe(s.after);
    expect(after.segmentPulseTimestamps).toBeNull();
  });

  it("a flat ring (no WebGL) keeps the full card motion and the count-up, but nothing flies", () => {
    expect(cardFrameAt(0, flat).scale).toBeCloseTo(0.94, 5);
    expect(ringFrameAt(plan, 700, flat).segmentPulseTimestamps).toBeNull();
    expect(displayScoreAt(plan, 700, flat)).toBeGreaterThan(plan.beforeScoreValue);
    expect(displayScoreAt(plan, 700, flat)).toBeLessThan(plan.afterScoreValue);
  });
});

/* ------------------------------------------------------------------ */
/* haptic cadence                                                      */
/* ------------------------------------------------------------------ */

describe("haptic cadence", () => {
  const plan = oatsPlan();

  it("success at 0 ms, a light tick per landing (≥ 45 ms apart, max 12), selection at the end", () => {
    const events = planHaptics(plan, FULL_MOTION);
    expect(events[0]).toEqual({ at: 0, kind: "success" });
    const lights = events.filter((e) => e.kind === "light");
    expect(lights).toHaveLength(12);
    expect(lights.length).toBeLessThanOrEqual(MAX_LOG_PARTICLES);
    lights.forEach((e, i) => {
      expect(e.at).toBe(particleLandMs(i));
      if (i > 0) expect(e.at - lights[i - 1].at).toBeGreaterThanOrEqual(LIGHT_HAPTIC_MIN_GAP_MS);
    });
    expect(events[events.length - 1]).toEqual({ at: 1550, kind: "selection" });
    expect(events.filter((e) => e.kind === "success")).toHaveLength(1);
    expect(events.filter((e) => e.kind === "selection")).toHaveLength(1);
  });

  it("Reduce Motion fires a single success haptic and nothing else", () => {
    expect(planHaptics(plan, { reduced: true, flight: false })).toEqual([{ at: 0, kind: "success" }]);
  });

  it("a flat ring has nothing to land on: success and the closing selection only", () => {
    expect(planHaptics(plan, { reduced: false, flight: false }).map((e) => e.kind)).toEqual(["success", "selection"]);
  });

  it("a log that lights nothing still ticks at the start and the end", () => {
    const none = buildLogMotionPlan([], entry("n", "missing-food", 100), getFood, PROFILE);
    expect(planHaptics(none, FULL_MOTION).map((e) => e.kind)).toEqual(["success", "selection"]);
  });

  it("crossing several landings in one long frame collapses them into one tick", () => {
    const events = planHaptics(plan, FULL_MOTION);
    expect(hapticsBetween(events, -1, 0).map((e) => e.kind)).toEqual(["success"]);
    expect(hapticsBetween(events, 0, 800).map((e) => e.kind)).toEqual(["light"]);
    expect(hapticsBetween(events, 0, 1000).map((e) => e.kind)).toEqual(["light"]);
    expect(hapticsBetween(events, 1500, 1600).map((e) => e.kind)).toEqual(["selection"]);
    expect(hapticsBetween(events, 1550, 1600)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* the component, on a manual clock                                    */
/* ------------------------------------------------------------------ */

let frames: Array<{ id: number; cb: FrameRequestCallback }> = [];
let nextFrameId = 1;
let simTime = 0;
let cleanups: Array<() => void> = [];
let originalMatchMedia: typeof window.matchMedia;

function stubReduceMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

/** Run animation frames until the simulated clock reaches `ms`, 16 ms apart. */
function runTo(ms: number, step = 16) {
  while (simTime < ms) {
    simTime = Math.min(ms, simTime + step);
    haptics.clock.now = simTime;
    const due = frames;
    frames = [];
    act(() => due.forEach((frame) => frame.cb(simTime)));
  }
}

function mountNode(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  const unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  cleanups.push(unmount);
  return { host, root, unmount };
}

beforeEach(() => {
  // jsdom has no WebGL, so the ring says why it is flat on every mount.
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  frames = [];
  nextFrameId = 1;
  simTime = 0;
  haptics.calls.length = 0;
  haptics.clock.now = 0;
  originalMatchMedia = window.matchMedia;
  stubReduceMotion(false);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    frames.push({ id, cb });
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames = frames.filter((frame) => frame.id !== id);
  });
  window.history.replaceState({}, "", "/");
  delete window.__mikeLogMotionSeek;
});

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  window.matchMedia = originalMatchMedia;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
  document.body.innerHTML = "";
});

function motionFor(foodEntry: DiaryEntry, previous: DiaryEntry[] = []): PendingLogMotion {
  return { id: `log-motion-${foodEntry.id}`, entry: foodEntry, previousEntries: previous, startedAt: Date.now() };
}

/** A stage the particles can aim at: happy-dom has no layout, so give it a rect. */
function makeStage(ring: "3d" | "flat" = "3d", top = 150) {
  const stage = document.createElement("div");
  stage.className = "mike-score-stage";
  stage.setAttribute("data-ring", ring);
  stage.getBoundingClientRect = () =>
    ({ left: 60, top, width: 264, height: 264, right: 324, bottom: top + 264, x: 60, y: top, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(stage);
  cleanups.push(() => stage.remove());
  return { current: stage };
}

function mountMotion(options: { ring?: "3d" | "flat"; foodEntry?: DiaryEntry; stageTop?: number } = {}) {
  const foodEntry = options.foodEntry ?? entry("n-1", OATS, 150);
  const motion = motionFor(foodEntry);
  const plan = buildLogMotionPlan([], foodEntry, getFood, PROFILE);
  const stageRef = makeStage(options.ring ?? "3d", options.stageTop);
  const onFrame = vi.fn();
  const onDone = vi.fn();
  const view = mountNode(createElement(LogToRingMotion, { motion, plan, stageRef, getFood, onFrame, onDone }));
  // The first animation frame lands at the moment of mounting (0 ms).
  const first = frames;
  frames = [];
  act(() => first.forEach((frame) => frame.cb(0)));
  return { ...view, motion, plan, onFrame, onDone };
}

const card = () => document.querySelector<HTMLElement>('[data-testid="log-motion-card"]')!;
const dots = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="log-motion-particle"]'));

describe("LogToRingMotion", () => {
  it("shows the food card: photo or glyph, name, 'portion · Meal' and kcal, with no border", () => {
    mountMotion({ foodEntry: entry("n-1", OATS, 150, { name: "Rolled oats, dry" }) });
    const el = card();
    expect(el.textContent).toContain("Rolled oats, dry");
    expect(el.textContent).toContain("150\u00a0g · Breakfast");
    expect(el.textContent).toMatch(/\d[\d,]* kcal/);
    expect(el.querySelector(".mike-food-thumb")).not.toBeNull();
    expect(el.style.border).toBe("");
    expect(dots()).toHaveLength(12);
  });

  it("fires success at 0, light on each landing (≥ 45 ms apart, max 12) and selection at 1550", () => {
    const view = mountMotion();
    runTo(1700);
    const kinds = haptics.calls.map((c) => c.kind);
    expect(kinds[0]).toBe("success");
    expect(haptics.calls[0].at).toBe(0);
    expect(kinds.filter((k) => k === "success")).toHaveLength(1);
    const lights = haptics.calls.filter((c) => c.kind === "light");
    expect(lights.length).toBeGreaterThan(0);
    expect(lights.length).toBeLessThanOrEqual(12);
    lights.forEach((c, i) => {
      if (i > 0) expect(c.at - lights[i - 1].at).toBeGreaterThanOrEqual(LIGHT_HAPTIC_MIN_GAP_MS);
    });
    const selection = haptics.calls.filter((c) => c.kind === "selection");
    expect(selection).toHaveLength(1);
    expect(selection[0].at).toBeGreaterThanOrEqual(1550);
    expect(selection[0].at).toBeLessThan(1570);
    expect(view.onDone).toHaveBeenCalledTimes(1);
  });

  it("feeds the ring only when something changed, and finishes at 1600 ms", () => {
    const view = mountMotion();
    runTo(1000);
    // The score steps and 12 landings make a handful of updates, not 60 frames' worth.
    expect(view.onFrame.mock.calls.length).toBeGreaterThan(2);
    expect(view.onFrame.mock.calls.length).toBeLessThan(40);
    const last = view.onFrame.mock.calls[view.onFrame.mock.calls.length - 1][0];
    expect(last.displayScoreOverride).toBeGreaterThan(view.plan.beforeScoreValue);
    expect(view.onDone).not.toHaveBeenCalled();
    runTo(1599);
    expect(view.onDone).not.toHaveBeenCalled();
    runTo(1620);
    expect(view.onDone).toHaveBeenCalledTimes(1);
  });

  it("moves the card and the particles with the clock", () => {
    mountMotion();
    expect(card().style.opacity).toBe("0");
    runTo(300);
    expect(Number(card().style.opacity)).toBe(1);
    expect(card().style.transform).toMatch(/scale\(1\.0[5-7]/);
    const inFlight = dots().filter((dot) => Number(dot.style.opacity) > 0);
    expect(inFlight).toHaveLength(1);
    expect(inFlight[0].style.transform).toMatch(/translate3d\(/);
    runTo(700);
    expect(dots().filter((dot) => Number(dot.style.opacity) > 0)).toHaveLength(9);
    runTo(1500);
    expect(dots().filter((dot) => Number(dot.style.opacity) > 0)).toHaveLength(0);
    expect(Number(card().style.opacity)).toBeLessThan(0.2);
  });

  it("a tap anywhere finishes the animation at once and fires no further haptics", () => {
    const view = mountMotion();
    runTo(400);
    expect(view.onDone).not.toHaveBeenCalled();
    const before = haptics.calls.length;
    act(() => {
      window.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(view.onDone).toHaveBeenCalledTimes(1);
    expect(card().style.opacity).toBe("0");
    expect(frames).toHaveLength(0);
    runTo(1800);
    expect(haptics.calls).toHaveLength(before);
    expect(window.__mikeLogMotionSeek).toBeUndefined();
  });

  it("Reduce Motion: no particles, a fading card, a single success haptic", () => {
    stubReduceMotion(true);
    const view = mountMotion();
    expect(dots()).toHaveLength(0);
    expect(card().style.transform).toContain("scale(1)");
    runTo(700);
    expect(Number(card().style.opacity)).toBe(1);
    expect(card().style.transform).toContain("scale(1)");
    runTo(1700);
    expect(haptics.calls.map((c) => c.kind)).toEqual(["success"]);
    expect(view.onDone).toHaveBeenCalledTimes(1);
    // Segments and the score land in one cross-fade step.
    const ring = view.onFrame.mock.calls.map((c) => c[0]);
    expect(ring.every((f) => f.segmentPulseTimestamps === null)).toBe(true);
    expect(ring[ring.length - 1].displayScoreOverride).toBe(view.plan.afterScoreValue);
  });

  it("a flat ring never launches a particle", () => {
    // Advance frames on the test clock without letting host scheduling make
    // the freshly mounted save look stale to the wall-clock guard.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      mountMotion({ ring: "flat" });
      runTo(700);
      expect(dots().filter((dot) => Number(dot.style.opacity) > 0)).toHaveLength(0);
      runTo(1700);
      expect(haptics.calls.map((c) => c.kind)).toEqual(["success", "selection"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a ring pushed below the fold (a new person's checklist) gets no flight, but the card and the count-up still play", () => {
    const view = mountMotion({ stageTop: 1100 });
    runTo(700);
    expect(dots().filter((dot) => Number(dot.style.opacity) > 0)).toHaveLength(0);
    expect(Number(card().style.opacity)).toBe(1);
    expect(card().style.transform).toMatch(/scale\(1\.0[5-7]/);
    runTo(1700);
    expect(haptics.calls.map((c) => c.kind)).toEqual(["success", "selection"]);
    const frames = view.onFrame.mock.calls.map((c) => c[0]);
    expect(frames.every((f) => f.segmentPulseTimestamps === null)).toBe(true);
    // The ring only needs a new frame when the shown (rounded) score changes.
    expect(Math.round(frames[frames.length - 1].displayScoreOverride)).toBe(view.plan.afterScoreValue);
  });

  it("window.__mikeLogMotionSeek freezes the frame at an exact millisecond, and null lets it run on", () => {
    const view = mountMotion();
    expect(typeof window.__mikeLogMotionSeek).toBe("function");
    runTo(100);
    for (const ms of [0, 300, 700, 1100, 1500]) {
      act(() => window.__mikeLogMotionSeek!(ms));
      const expected = cardFrameAt(ms, FULL_MOTION);
      expect(Number(card().style.opacity)).toBeCloseTo(expected.opacity, 5);
      expect(card().style.transform).toContain(`translate3d(0, ${expected.translateY}px, 0)`);
      expect(dots().filter((dot) => Number(dot.style.opacity) > 0)).toHaveLength(
        particleFramesAt(view.plan, ms, FULL_MOTION, { x: 0, y: 0 }, view.plan.particles.map(() => ({ x: 0, y: 0 }))).filter((p) => p.visible).length,
      );
    }
    // Frozen: the clock does not move the frame.
    const frozen = card().style.transform;
    runTo(simTime + 500);
    expect(card().style.transform).toBe(frozen);
    expect(view.onDone).not.toHaveBeenCalled();
    act(() => window.__mikeLogMotionSeek!(null));
    runTo(simTime + 400);
    expect(view.onDone).toHaveBeenCalledTimes(1);
  });

  it("?pauseLogMotion=1 starts frozen at 0 ms until the hook releases it", () => {
    window.history.replaceState({}, "", "/?pauseLogMotion=1");
    const view = mountMotion();
    expect(frames).toHaveLength(0);
    expect(Number(card().style.opacity)).toBe(0);
    runTo(2000);
    expect(view.onDone).not.toHaveBeenCalled();
    act(() => window.__mikeLogMotionSeek!(700));
    expect(dots().filter((dot) => Number(dot.style.opacity) > 0)).toHaveLength(9);
    act(() => window.__mikeLogMotionSeek!(null));
    runTo(simTime + 1700);
    expect(view.onDone).toHaveBeenCalledTimes(1);
  });

  it("skips silently when it is picked up long after the save", () => {
    const foodEntry = entry("n-1", OATS, 150);
    const plan = buildLogMotionPlan([], foodEntry, getFood, PROFILE);
    const onDone = vi.fn();
    mountNode(
      createElement(LogToRingMotion, {
        motion: { ...motionFor(foodEntry), startedAt: Date.now() - 5000 },
        plan,
        stageRef: makeStage(),
        getFood,
        onFrame: vi.fn(),
        onDone,
      }),
    );
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(haptics.calls).toEqual([]);
  });

  it("a long gap between frames (the app was in the background) finishes without a burst of haptics", () => {
    const view = mountMotion();
    runTo(100);
    const before = haptics.calls.length;
    simTime = 3000;
    haptics.clock.now = simTime;
    const due = frames;
    frames = [];
    act(() => due.forEach((frame) => frame.cb(simTime)));
    expect(view.onDone).toHaveBeenCalledTimes(1);
    expect(haptics.calls).toHaveLength(before);
  });
});

/* ------------------------------------------------------------------ */
/* the save signal: straight back to Today, no celebration             */
/* ------------------------------------------------------------------ */

describe("pendingLogMotion in the reducer", () => {
  beforeEach(() => {
  });

  it("a NEW save goes straight back to Today and starts the motion", () => {
    const start: AppState = {
      ...initialAppState(),
      view: "nutrients",
      selectedDate: "2026-11-01",
      nutrientDetail: "iron",
      diary: [entry("e-0", SPINACH, 100), entry("other", SPINACH, 100, { date: "2026-11-30" })],
    };
    const before = Date.now();
    const next = reducer(start, { type: "saveEntry", entry: entry("e-1", OATS, 80) });
    expect(next.view).toBe("diary");
    expect(next.selectedDate).toBe(DAY);
    expect(next.nutrientDetail).toBeNull();
    expect(next.portion).toBeNull();
    const motion = next.pendingLogMotion!;
    expect(motion.id).toBe("log-motion-e-1");
    expect(motion.entry.id).toBe("e-1");
    // The diary as it stood before the log, for that day only.
    expect(motion.previousEntries.map((e) => e.id)).toEqual(["e-0"]);
    expect(motion.startedAt).toBeGreaterThanOrEqual(before);
    // The existing save signal is untouched.
    expect(next.logReward).toEqual({ id: "lr-e-1", kind: "regular", entryIds: ["e-1"] });
  });

  it("every log has its own id", () => {
    const first = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1", OATS, 80) });
    const second = reducer(first, { type: "saveEntry", entry: entry("e-2", OATS, 80, { addedAt: 2 }) });
    expect(second.pendingLogMotion!.id).not.toBe(first.pendingLogMotion!.id);
    expect(second.pendingLogMotion!.previousEntries.map((e) => e.id)).toEqual(["e-1"]);
  });

  it("editing a logged row starts no motion and does not move the screen", () => {
    const saved = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1", OATS, 80) });
    const settled = reducer(saved, { type: "dismissLogMotion" });
    const edited = reducer({ ...settled, view: "nutrients" }, { type: "saveEntry", entry: entry("e-1", OATS, 120) });
    expect(edited.pendingLogMotion).toBeNull();
    expect(edited.view).toBe("nutrients");
    expect(edited.diary[0].grams).toBe(120);
  });

  it("a Quick Log batch (the Mike notes path) starts no motion", () => {
    const next = reducer(initialAppState(), {
      type: "saveEntries",
      entries: [entry("e-1", OATS, 80), entry("e-2", SPINACH, 50, { addedAt: 2 })],
    });
    expect(next.pendingLogMotion).toBeNull();
    expect(next.logReward!.entryIds).toEqual(["e-1", "e-2"]);
  });

  it("a failed write starts nothing", () => {
    const store = window.localStorage;
    const original = store.setItem.bind(store);
    (store as unknown as { setItem: (k: string, v: string) => void }).setItem = () => {
      throw new DOMException("Test storage failure", "QuotaExceededError");
    };
    try {
      const next = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1", OATS, 80) });
      expect(next.pendingLogMotion).toBeNull();
      expect(next.diary).toHaveLength(0);
    } finally {
      (store as unknown as { setItem: (k: string, v: string) => void }).setItem = original;
    }
  });

  it("is transient: it is never written to storage", () => {
    reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1", OATS, 80) });
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect("pendingLogMotion" in raw).toBe(false);
    expect(initialAppState().pendingLogMotion).toBeNull();
  });

  it("is cleared by a dismissal, but a late dismissal never cancels a newer log", () => {
    const first = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1", OATS, 80) });
    const second = reducer(first, { type: "saveEntry", entry: entry("e-2", OATS, 80, { addedAt: 2 }) });
    expect(reducer(second, { type: "dismissLogMotion", id: first.pendingLogMotion!.id })).toBe(second);
    expect(reducer(second, { type: "dismissLogMotion", id: second.pendingLogMotion!.id }).pendingLogMotion).toBeNull();
    expect(reducer(second, { type: "dismissLogMotion" }).pendingLogMotion).toBeNull();
  });

  const cleared: Array<[string, (state: AppState) => AppState]> = [
    ["setDate", (s) => reducer(s, { type: "setDate", date: "2026-12-02" })],
    ["removeEntry", (s) => reducer(s, { type: "removeEntry", entryId: "e-1" })],
    ["loadDemo", (s) => reducer(s, { type: "loadDemo", entries: [entry("demo-1", OATS, 40)] })],
    ["clearDemo", (s) => reducer(s, { type: "clearDemo" })],
    ["restoreBackup (replace)", (s) => reducer(s, { type: "restoreBackup", mode: "replace", backupState: persistedOf(s) })],
    ["restoreBackup (merge)", (s) => reducer(s, { type: "restoreBackup", mode: "merge", backupState: persistedOf(s) })],
    ["reloadDiary", (s) => reducer(s, { type: "reloadDiary", diary: s.diary })],
    ["clearMealEntries", (s) => reducer(s, { type: "clearMealEntries", date: DAY, meal: "breakfast" })],
  ];
  for (const [name, run] of cleared) {
    it(`${name} clears it`, () => {
      const saved = reducer(initialAppState(), { type: "saveEntry", entry: entry("e-1", OATS, 80) });
      expect(saved.pendingLogMotion).not.toBeNull();
      expect(run(saved).pendingLogMotion).toBeNull();
    });
  }
});

function persistedOf(state: AppState): PersistedState {
  return {
    version: 1,
    diary: state.diary,
    customFoods: state.customFoods,
    preferences: state.preferences,
    demo: state.demo,
    savedPortions: state.savedPortions,
  };
}

/* ------------------------------------------------------------------ */
/* the portion screen: no celebration step                             */
/* ------------------------------------------------------------------ */

type Probe = { state: AppState | null };

function PortionHarness({ target, probe, startView }: { target: PortionTarget; probe: Probe; startView?: View }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (startView) dispatch({ type: "navigate", view: startView });
    dispatch({ type: "openPortion", target });
  }, [dispatch, target, startView]);
  probe.state = state;
  return state.portion ? createElement(PortionScreen) : null;
}

describe("PortionScreen save", () => {
  it("routes straight back to Today, raises the motion, and shows no celebration", () => {
    const probe: Probe = { state: null };
    const { host } = mountNode(
      createElement(
        AppStateProvider,
        null,
        createElement(PortionHarness, { target: { foodId: OATS, meal: "breakfast" }, probe, startView: "nutrients" }),
      ),
    );
    // Logged from another tab, the save still lands on Today.
    expect(probe.state!.view).toBe("nutrients");
    const add = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant')!;
    act(() => {
      add.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const state = probe.state!;
    expect(state.view).toBe("diary");
    expect(state.portion).toBeNull();
    expect(state.pendingLogMotion).not.toBeNull();
    expect(state.pendingLogMotion!.entry.foodId).toBe(OATS);
    expect(state.pendingLogMotion!.entry.id).toBe(state.diary[0].id);
    expect(state.pendingLogMotion!.previousEntries).toEqual([]);
    // The portion editor is gone and nothing replaced it: no result or celebration screen.
    expect(host.querySelector(".food-detail")).toBeNull();
    expect(document.querySelector('[data-testid="first-meal-result"], [data-testid="save-celebration"]')).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/congrat|celebrat|great job|nice work/i);
    // The motion owns the 0 ms success haptic: the portion screen does not fire a second one.
    expect(haptics.calls.filter((c) => c.kind === "success")).toHaveLength(0);
  });

  it("an edit keeps its own success tick and starts no motion", () => {
    const probe: Probe = { state: null };
    const seeded = entry("seed-1", OATS, 40);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...defaultState(), diary: [seeded] }),
    );
    const { host } = mountNode(
      createElement(
        AppStateProvider,
        null,
        createElement(PortionHarness, { target: { foodId: OATS, meal: "breakfast", entryId: "seed-1", presetGrams: 40 }, probe }),
      ),
    );
    const save = Array.from(host.querySelectorAll("button")).find((b) => /^Save$/.test(b.textContent?.trim() ?? ""))!;
    act(() => {
      save.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(probe.state!.pendingLogMotion).toBeNull();
    expect(haptics.calls.filter((c) => c.kind === "success")).toHaveLength(1);
  });
});

/* The sheet that hosts the portion editor. The reducer clears `state.portion` on
 * save while the sheet is still mounted for its exit; that frame must never read
 * "Not found". */
function SheetHarness({ target, probe }: { target: PortionTarget; probe: Probe }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  probe.state = state;
  return createElement(AddFoodSheet, { open: Boolean(state.portion && !state.portion.entryId) });
}

const NOT_FOUND = /Not found|This food is no longer available/;

describe("AddFoodSheet portion exit", () => {
  const sheetText = () => document.querySelector('[data-testid="mike-add-sheet"]')?.textContent ?? "";

  async function advance(ms: number) {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  }

  it("never flashes Not found from 0 to 500 ms after a new log and drops the sheet when the motion starts", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const probe: Probe = { state: null };
      const { host } = mountNode(
        createElement(AppStateProvider, null, createElement(SheetHarness, { target: { foodId: OATS, meal: "breakfast" }, probe })),
      );
      await advance(0);
      expect(document.querySelector('[data-testid="mike-add-sheet"]')).not.toBeNull();
      expect(sheetText()).not.toMatch(NOT_FOUND);
      const add = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button')!;
      act(() => {
        add.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(probe.state!.pendingLogMotion).not.toBeNull();
      expect(probe.state!.portion).toBeNull();
      for (let ms = 0; ms <= 500; ms += 20) {
        expect(document.body.textContent ?? "", `at ${ms} ms`).not.toMatch(NOT_FOUND);
        await advance(20);
      }
      // The sheet is dismissed straight away, not covering Today for 440 ms.
      expect(document.querySelector('[data-testid="mike-add-sheet"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dissolves on the S-curve when the motion starts, never blocking Today, and is gone by 300 ms (MTG-98)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const probe: Probe = { state: null };
      const { host } = mountNode(
        createElement(AppStateProvider, null, createElement(SheetHarness, { target: { foodId: OATS, meal: "breakfast" }, probe })),
      );
      await advance(0);
      const add = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button')!;
      act(() => {
        add.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // No one-frame cut: the sheet fades while the card rises, and takes no taps meanwhile.
      const sheet = document.querySelector<HTMLElement>('[data-testid="mike-add-sheet"]');
      expect(sheet).not.toBeNull();
      expect(sheet!.classList.contains("is-exiting")).toBe(true);
      expect(sheet!.dataset.exit).toBe("log");
      await advance(300);
      expect(document.querySelector('[data-testid="mike-add-sheet"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a manual close keeps the 440 ms slide-down and still never reads Not found", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const probe: Probe = { state: null };
      const { host } = mountNode(
        createElement(AppStateProvider, null, createElement(SheetHarness, { target: { foodId: OATS, meal: "breakfast" }, probe })),
      );
      await advance(0);
      const close = host.querySelector<HTMLButtonElement>('button.orbd-icon[aria-label="Close"]')!;
      act(() => {
        close.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(probe.state!.portion).toBeNull();
      expect(probe.state!.pendingLogMotion).toBeNull();
      for (let ms = 0; ms < 440; ms += 20) {
        expect(document.body.textContent ?? "", `at ${ms} ms`).not.toMatch(NOT_FOUND);
        expect(document.querySelector('[data-testid="mike-add-sheet"]'), `at ${ms} ms`).not.toBeNull();
        await advance(20);
      }
      await advance(40);
      expect(document.querySelector('[data-testid="mike-add-sheet"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Today: the ring, the overlay and the new row                        */
/* ------------------------------------------------------------------ */

function TodayHarness({ probe, foodEntry }: { probe: Probe; foodEntry: DiaryEntry }) {
  const { state, dispatch } = useAppState();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    dispatch({ type: "setDate", date: foodEntry.date });
    dispatch({ type: "saveEntry", entry: foodEntry });
  }, [dispatch, foodEntry]);
  probe.state = state;
  return createElement(DiaryScreen);
}

describe("Today during the motion", () => {
  // Skipped: Today now shows the v7 micros card instead of the animated score ring, so there is no ring number to count (owner, 2026-12-10).
    it.skip("starts the ring from its old score, counts it up, highlights the new row for 1.6 s and clears the motion", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const probe: Probe = { state: null };
      const foodEntry = entry("n-1", OATS, 150, { name: "Rolled oats, dry" });
      const { host } = mountNode(createElement(AppStateProvider, null, createElement(TodayHarness, { probe, foodEntry })));
      const number = () => host.querySelector('[data-testid="score-number"]')!.textContent;
      const row = () => host.querySelector('[data-just-logged="true"]');

      const plan = buildLogMotionPlan([], foodEntry, getFood, PROFILE);
      expect(probe.state!.pendingLogMotion?.id).toBe("log-motion-n-1");
      expect(document.querySelector('[data-testid="log-motion-card"]')).not.toBeNull();
      // The first paint is the ring BEFORE the log, never the new score.
      expect(number()).toBe(String(plan.beforeScoreValue));
      expect(plan.afterScoreValue).toBeGreaterThan(plan.beforeScoreValue);
      expect(row()).not.toBeNull();
      expect(row()!.textContent).toContain("Rolled oats, dry");

      runTo(700);
      expect(Number(number())).toBeGreaterThan(plan.beforeScoreValue);
      runTo(1700);
      expect(number()).toBe(String(plan.afterScoreValue));
      expect(probe.state!.pendingLogMotion).toBeNull();
      expect(document.querySelector('[data-testid="log-motion-card"]')).toBeNull();
      // The highlight runs on its own 1.6 s timer.
      expect(row()).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(1600);
      });
      expect(row()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // Skipped: Today now shows the v7 micros card instead of the animated score ring, so there is no ring number to count (owner, 2026-12-10).
    it.skip("a tap finishes the ring at its final score, but the row highlight keeps fading", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const probe: Probe = { state: null };
      const foodEntry = entry("n-1", OATS, 150);
      const { host } = mountNode(createElement(AppStateProvider, null, createElement(TodayHarness, { probe, foodEntry })));
      runTo(300);
      act(() => {
        window.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      });
      const plan = buildLogMotionPlan([], foodEntry, getFood, PROFILE);
      expect(host.querySelector('[data-testid="score-number"]')!.textContent).toBe(String(plan.afterScoreValue));
      expect(probe.state!.pendingLogMotion).toBeNull();
      expect(document.querySelector('[data-testid="log-motion-card"]')).toBeNull();
      expect(host.querySelector('[data-just-logged="true"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

/* ------------------------------------------------------------------ */
/* the app shell: straight back to the top of Today                    */
/* ------------------------------------------------------------------ */

describe("App: a new log lands on the top of Today", () => {
  function typeInto(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const click = (el: Element) =>
    act(() => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

  async function waitFor(predicate: () => boolean, timeoutMs = 4000) {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for the food results");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  function openApp(diary: DiaryEntry[]) {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...defaultState(),
        diary,
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
    window.localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    // The online food search is not under test: keep it offline and quiet.
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    mountNode(createElement(AuthProvider, null, createElement(App)));
  }
  const deepLink = (detail: object) => act(() => { window.dispatchEvent(new CustomEvent("mike:deep-link", { detail })); });

  it("returns to Today, plays the ring motion, and opens the streak sheet without an add notice", async () => {
    // Five light days, none of them yesterday, with two eggs: the Gaps sheet then suggests egg, which opens Food details.
    const days = [2, 3, 4, 5, 6].map((n) => addDays(todayKey(), -n));
    openApp([
      ...days.flatMap((date, i) => [
        entry(`b-${i}`, OATS, 20, { date }),
        entry(`d-${i}`, OATS, 20, { date, meal: "dinner" }),
      ]),
      entry("seed-1", "usda-173424", 100, { date: days[4], name: "Egg" }),
    ]);

    const shell = document.querySelector<HTMLElement>(".phone-shell")!;
    const scroller = document.querySelector<HTMLElement>(".scroll-viewport")!;
    const header = document.querySelector<HTMLElement>(".app-header")!;
    expect(shell.getAttribute("data-log-motion")).toBeNull();
    scroller.scrollTop = 640;
    expect(scroller.scrollTop).toBe(640);

    // Gaps → a food idea → Food details → the phone commit button ("Log Foods").
    deepLink({ route: "gaps" });
    await waitFor(() => document.querySelector('[data-testid="gaps-idea"] .nn-add') != null, 10_000);
    click(document.querySelector('[data-testid="gaps-idea"] .nn-add')!);
    await waitFor(() => document.querySelector('[data-testid="portion-commit-lane"] button') != null, 10_000);
    click(document.querySelector('[data-testid="portion-commit-lane"] button')!);

    expect(scroller.scrollTop).toBe(0);
    expect(shell.getAttribute("data-log-motion")).toBe("true");
    expect(shell.getAttribute("data-sheet-open")).toBeNull();
    expect(document.querySelector('[data-testid="log-motion-card"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="today-screen"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="streak-commit-count"]')?.textContent).toBe("1");
    expect(document.querySelector('[data-testid="tracking-streaks"]')).toBeNull();
    expect(document.querySelector('[data-testid="undo-confirmation"]')).toBeNull();
    expect(document.querySelector(".toast")).toBeNull();
    click(document.querySelector('[data-testid="streak-commit-btn"]')!);
    expect(document.querySelector('[data-testid="streak-commitment-modal"]')).toBeNull();
    // No congratulation: the header mascot does not give a thumbs-up for a normal log.
    expect(header.getAttribute("data-mascot-pose")).not.toBe("thumbs-up");

    runTo(1700);
    expect(shell.getAttribute("data-log-motion")).toBeNull();
    expect(document.querySelector('[data-testid="log-motion-card"]')).toBeNull();
    expect(scroller.scrollTop).toBe(0);
  }, 30_000);

  it("a log from Add Food keeps the search open; closing it opens the streak sheet on Today", async () => {
    // The app remembers in memory that today's streak sheet was shown (by the test above): this one runs a day later.
    vi.setSystemTime(Date.now() + 86_400_000);
    openApp([entry("seed-1", SPINACH, 100, { date: addDays(todayKey(), -5), name: "Spinach, raw" })]);
    deepLink({ meal: "breakfast" });
    typeInto(document.querySelector<HTMLInputElement>("#food-search")!, "rolled oats");
    // The food catalogue loads lazily: wait for the results to appear.
    await waitFor(() => document.querySelector(`[data-result-row="${OATS}"]`) != null, 10_000);
    click(document.querySelector(`[data-result-row="${OATS}"]`)!);
    await waitFor(() => document.querySelector('[data-testid="search-portion-sheet"] [data-testid="portion-commit-lane"] button') != null);
    click(document.querySelector('[data-testid="portion-commit-lane"] button')!);

    await waitFor(() => document.querySelector('[data-testid="search-log-toast"]')?.getAttribute("data-up") === "true");
    expect(document.querySelector("#food-search")).not.toBeNull();
    expect(document.querySelector('[data-testid="streak-commitment-modal"]')).toBeNull();
    expect(document.querySelector('[data-testid="log-motion-card"]')).toBeNull();

    deepLink({ route: "today" });
    await waitFor(() => document.querySelector('[data-testid="streak-commit-count"]') != null);
    await waitFor(() => document.querySelector("#food-search") == null);
    expect(document.querySelector('[data-testid="today-screen"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="streak-commit-count"]')!.textContent).toBe("1");
    expect(document.querySelector('[data-testid="undo-confirmation"]')).toBeNull();
    expect(document.querySelector(".toast")).toBeNull();
  }, 30_000);
});

/* ------------------------------------------------------------------ */
/* the stylesheet                                                      */
/* ------------------------------------------------------------------ */

describe("log-ring-motion.css", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles/log-ring-motion.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("draws no divider: no --mike-rule, no 1 px border, no outline", () => {
    expect(css).not.toMatch(/--mike-rule/);
    expect(css).not.toMatch(/border(-(top|right|bottom|left|block|inline)[a-z-]*)?\s*:\s*[^;]*\b1px\b/);
    expect(css).not.toMatch(/outline\s*:/);
    expect(css).toMatch(/\.log-motion-card\s*{[^}]*border:\s*0;/);
  });

  it("puts the card on the surface fill, radius 16, with the soft elevation shadow", () => {
    const block = /\.log-motion-card\s*{([^}]*)}/.exec(css)![1];
    expect(block).toMatch(/background:\s*var\(--mike-surface\)/);
    expect(block).toMatch(/border-radius:\s*16px/);
    expect(block).toMatch(/box-shadow:\s*var\(--mike-shadow\)/);
  });

  it("draws the particle as an 8 pt accent dot with a glow, and the landed row wears a 2 pt ring that fades by 1.85 s", () => {
    const dot = /\.log-motion-particle\s*{([^}]*)}/.exec(css)![1];
    expect(dot).toMatch(/width:\s*8px/);
    expect(dot).toMatch(/height:\s*8px/);
    expect(dot).toMatch(/background:\s*var\(--mike-accent\)/);
    expect(dot).toMatch(/box-shadow:/);
    // Keep the confirmation inside the row and in sync with the landing timer.
    expect(css).toMatch(/\[data-landed="true"\][^{]*{[^}]*log-row-landed\s+1850ms/);
    const landing = css.split("@keyframes log-row-landed")[1].split("}")[0];
    expect(landing).toContain("background-color:");
    expect(landing).not.toContain("box-shadow:");
  });

  it("has no save confirmation notice to hold back: the row highlight is the confirmation", () => {
    expect(css).not.toMatch(/sticky-actions/);
  });
});
