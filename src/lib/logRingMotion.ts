import type { NutrientId } from "../data/nutrients";
import type { Food } from "../data/foodTypes";
import type { NutritionProfile } from "./nutrientReference";
import type { DiaryEntry } from "./storage";
import { computeTotals } from "./nutrition";
import {
  buildMicronutrientScore,
  SCORE_NUTRIENT_IDS,
  type MicronutrientScore,
} from "../components/diaryNutrientPreviewModel";
import { cubicBezier } from "../components/ScoreRing3D";

/* The log-to-ring motion (design handoff §3, storyboard 203:888, frame 06).
 *
 * Everything here is pure: given a plan and a timestamp, an evaluator returns
 * what is on screen at that moment. The component only runs a clock and writes
 * the numbers to the DOM, which keeps every frame of the storyboard testable
 * at an exact millisecond (0 / 300 / 700 / 1100 / 1500).
 *
 *   0–280 ms     route to Today, the food card springs in
 *   250 ms →     one particle per nutrient the food adds (largest gain first,
 *                cap 12), 520 ms each, staggered 55 ms
 *   on landing   the segment rises and lights (260 ms, glow 1 → 1.25 → 1), and
 *                a light haptic fires (≥ 45 ms apart, max 12)
 *   300–1250 ms  the score counts up (ease-out)
 *   1150–1550 ms the card shrinks 1.06 → .92, slides down and fades out
 *   1.6 s        the new row's accent-soft highlight has faded to none
 */

/* ---- Storyboard constants ---- */

export const MAX_LOG_PARTICLES = 12;
export const ROUTE_ENTER_MS = 280;
export const PARTICLE_START_MS = 250;
export const PARTICLE_FLIGHT_MS = 520;
export const PARTICLE_STAGGER_MS = 55;
export const SEGMENT_PULSE_MS = 260;
export const SCORE_COUNT_START_MS = 300;
export const SCORE_COUNT_END_MS = 1250;
export const CARD_EXIT_START_MS = 1150;
export const CARD_EXIT_END_MS = 1550;
export const ROW_HIGHLIGHT_MS = 1600;
export const LIGHT_HAPTIC_MIN_GAP_MS = 45;

/** The whole storyboard: the new row's highlight is the last thing to finish. */
export const LOG_MOTION_END_MS = ROW_HIGHLIGHT_MS;

export const CARD_SPRING_STIFFNESS = 320;
export const CARD_SPRING_DAMPING = 26;
export const CARD_SCALE_FROM = 0.94;
export const CARD_SCALE_HOLD = 1.06;
export const CARD_SCALE_EXIT = 0.92;
/** The card rises from 24 pt below its resting place. */
export const CARD_ENTER_RISE_PX = 24;
/** The card slides down out of view as it settles under its meal. */
export const CARD_EXIT_SLIDE_PX = 220;
/** A short opacity ramp so the card never pops in at full strength. */
export const CARD_ENTER_FADE_MS = 100;
/** Particle diameter in points. */
export const PARTICLE_SIZE_PT = 8;
/** A gain smaller than this is no gain: it never launches a particle. */
export const COVERAGE_GAIN_EPSILON = 1e-6;
/** Flat ring / Reduce Motion: segments (and the score) change at this moment. */
export const FLAT_SWAP_MS = SCORE_COUNT_START_MS;

/* ---- Easing ---- */

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** Particle flight: cubic-bezier(.3, 0, .2, 1). */
export const particleEase = cubicBezier(0.3, 0, 0.2, 1);
/** Card going to its meal: cubic-bezier(.4, 0, .2, 1). */
export const cardExitEase = cubicBezier(0.4, 0, 0.2, 1);
/** Score count-up: CSS `ease-out`. */
export const scoreEase = cubicBezier(0, 0, 0.58, 1);

/** Position of a mass-spring system released from rest, 0 → 1 (mass 1), at
 *  `elapsedMs`. Stiffness 320 / damping 26 gives the card's entrance its small
 *  overshoot; the same curve keeps settling through the hold, so the card never
 *  jumps when the spring's nominal 280 ms is up. */
export function springProgress(
  elapsedMs: number,
  stiffness = CARD_SPRING_STIFFNESS,
  damping = CARD_SPRING_DAMPING,
): number {
  if (elapsedMs <= 0) return 0;
  const t = elapsedMs / 1000;
  const omega = Math.sqrt(stiffness);
  const zeta = damping / (2 * omega);
  if (zeta < 1) {
    const damped = omega * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega * t);
    return 1 - decay * (Math.cos(damped * t) + ((zeta * omega) / damped) * Math.sin(damped * t));
  }
  if (zeta === 1) return 1 - Math.exp(-omega * t) * (1 + omega * t);
  const root = omega * Math.sqrt(zeta * zeta - 1);
  const r1 = -zeta * omega + root;
  const r2 = -zeta * omega - root;
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
}

/* ---- Mode ---- */

export interface LogMotionMode {
  /** The system asks for Reduce Motion: the card fades, nothing travels. */
  reduced: boolean;
  /** Particles fly into a live 3D ring. False for Reduce Motion, no WebGL or a
   *  lost context: the flat ring keeps its colours and nothing flies. */
  flight: boolean;
}

export const FULL_MOTION: LogMotionMode = { reduced: false, flight: true };

/* ---- Plan: which nutrients this food moves ---- */

export interface GainedSegment {
  id: NutrientId;
  /** Position on the ring (0 = 12 o'clock, clockwise). */
  segmentIndex: number;
  before: number;
  after: number;
  delta: number;
}

export interface LogParticle extends GainedSegment {
  /** Launch order: 0 is the largest gain. */
  index: number;
  startMs: number;
  landMs: number;
}

export interface LogMotionPlan {
  beforeScore: MicronutrientScore;
  afterScore: MicronutrientScore;
  /** The count-up's start: the score before this log, 0 when nothing was logged. */
  beforeScoreValue: number;
  /** The count-up's end: the score the model now reports. */
  afterScoreValue: number;
  /** One per nutrient the food adds, largest gain first, at most 12. */
  particles: LogParticle[];
  /** Nutrients the food also adds beyond the cap: they light with the last landing. */
  overflow: GainedSegment[];
  /** When the final particle lands (0 with no particles). */
  lastLandMs: number;
}

/** Every segment whose coverage grew, largest gain first (ties keep ring
 *  order). Unchanged and decreased nutrients are never included. */
export function selectGainedSegments(before: MicronutrientScore, after: MicronutrientScore): GainedSegment[] {
  const beforeById = new Map(before.segments.map((segment) => [segment.id, segment]));
  const gained: GainedSegment[] = [];
  SCORE_NUTRIENT_IDS.forEach((id, segmentIndex) => {
    const afterSegment = after.segments.find((segment) => segment.id === id);
    const beforeSegment = beforeById.get(id);
    if (!afterSegment || !beforeSegment) return;
    if (afterSegment.coverage > beforeSegment.coverage + COVERAGE_GAIN_EPSILON) {
      gained.push({
        id,
        segmentIndex,
        before: beforeSegment.coverage,
        after: afterSegment.coverage,
        delta: afterSegment.coverage - beforeSegment.coverage,
      });
    }
  });
  return gained.sort((a, b) => b.delta - a.delta || a.segmentIndex - b.segmentIndex);
}

export function particleStartMs(index: number): number {
  return PARTICLE_START_MS + index * PARTICLE_STAGGER_MS;
}

export function particleLandMs(index: number): number {
  return particleStartMs(index) + PARTICLE_FLIGHT_MS;
}

/** The plan for one log. `previousEntries` is the diary before the log; only
 *  the logged day counts, and the new row itself never counts as "before". */
export function buildLogMotionPlan(
  previousEntries: readonly DiaryEntry[],
  entry: DiaryEntry,
  getFood: (id: string) => Food | undefined,
  profile: NutritionProfile,
): LogMotionPlan {
  const previous = previousEntries.filter((row) => row.date === entry.date && row.id !== entry.id);
  const beforeTotals = computeTotals(previous, getFood).totals;
  const afterTotals = computeTotals([...previous, entry], getFood).totals;
  const beforeScore = buildMicronutrientScore(beforeTotals, profile, previous.length > 0);
  const afterScore = buildMicronutrientScore(afterTotals, profile, true);

  const gained = selectGainedSegments(beforeScore, afterScore);
  const particles: LogParticle[] = gained.slice(0, MAX_LOG_PARTICLES).map((segment, index) => ({
    ...segment,
    index,
    startMs: particleStartMs(index),
    landMs: particleLandMs(index),
  }));
  return {
    beforeScore,
    afterScore,
    beforeScoreValue: beforeScore.score ?? 0,
    afterScoreValue: afterScore.score ?? beforeScore.score ?? 0,
    particles,
    overflow: gained.slice(MAX_LOG_PARTICLES),
    lastLandMs: particles.length > 0 ? particles[particles.length - 1].landMs : 0,
  };
}

/* ---- The food card ---- */

export interface CardFrame {
  opacity: number;
  scale: number;
  translateY: number;
}

/** The floating food card at `elapsedMs`.
 *
 *  Full motion: it springs in (scale .94 → 1.06, 24 pt up to 0), holds, then
 *  goes to its meal over 1150–1550 ms with cubic-bezier(.4, 0, .2, 1): scale
 *  1.06 → .92, sliding down, opacity 1 → 0. Reduce Motion: it only fades in and
 *  out, at the same moments, and never scales or travels. */
export function cardFrameAt(elapsedMs: number, mode: Pick<LogMotionMode, "reduced">): CardFrame {
  const t = clamp(elapsedMs, 0, LOG_MOTION_END_MS);
  const exit = clamp((t - CARD_EXIT_START_MS) / (CARD_EXIT_END_MS - CARD_EXIT_START_MS), 0, 1);
  const eased = cardExitEase(exit);

  if (mode.reduced) {
    const fadeIn = clamp(t / ROUTE_ENTER_MS, 0, 1);
    return { opacity: fadeIn * (1 - eased), scale: 1, translateY: 0 };
  }

  const spring = springProgress(t);
  const enterScale = lerp(CARD_SCALE_FROM, CARD_SCALE_HOLD, spring);
  const enterY = lerp(CARD_ENTER_RISE_PX, 0, spring);
  const enterOpacity = clamp(t / CARD_ENTER_FADE_MS, 0, 1);
  if (exit <= 0) return { opacity: enterOpacity, scale: enterScale, translateY: enterY };

  const holdScale = lerp(CARD_SCALE_FROM, CARD_SCALE_HOLD, springProgress(CARD_EXIT_START_MS));
  return {
    opacity: 1 - eased,
    scale: lerp(holdScale, CARD_SCALE_EXIT, eased),
    translateY: lerp(0, CARD_EXIT_SLIDE_PX, eased),
  };
}

/* ---- Particles ---- */

export interface Point {
  x: number;
  y: number;
}

/** Flight progress of one particle, 0..1, through cubic-bezier(.3, 0, .2, 1). */
export function particleProgressAt(index: number, elapsedMs: number): number {
  const raw = clamp((elapsedMs - particleStartMs(index)) / PARTICLE_FLIGHT_MS, 0, 1);
  return particleEase(raw);
}

/** In the air: launched, and not yet landed. */
export function particleInFlight(index: number, elapsedMs: number): boolean {
  return elapsedMs > particleStartMs(index) && elapsedMs < particleLandMs(index);
}

/** The control point of a particle's arc: the chord's midpoint pushed sideways,
 *  alternating left and right so the paths fan out like the storyboard. */
export function arcControlPoint(origin: Point, target: Point, index: number): Point {
  const mx = (origin.x + target.x) / 2;
  const my = (origin.y + target.y) / 2;
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return { x: mx, y: my };
  const side = index % 2 === 0 ? 1 : -1;
  const bow = length * 0.28 * side;
  return { x: mx + (-dy / length) * bow, y: my + (dx / length) * bow };
}

/** Point on the quadratic Bézier from `origin` to `target` at flight progress `p`. */
export function arcPoint(progress: number, origin: Point, target: Point, index: number): Point {
  const p = clamp(progress, 0, 1);
  const control = arcControlPoint(origin, target, index);
  const a = (1 - p) * (1 - p);
  const b = 2 * (1 - p) * p;
  const c = p * p;
  return {
    x: a * origin.x + b * control.x + c * target.x,
    y: a * origin.y + b * control.y + c * target.y,
  };
}

export interface ParticleFrame {
  index: number;
  id: NutrientId;
  visible: boolean;
  x: number;
  y: number;
  opacity: number;
  scale: number;
  progress: number;
}

/** Every particle at `elapsedMs`. `origin` is where the card launches it and
 *  `targets[index]` is `segmentTargetPoint(stageRect, segmentIndex)` for it.
 *  Without flight nothing is ever visible. */
export function particleFramesAt(
  plan: LogMotionPlan,
  elapsedMs: number,
  mode: LogMotionMode,
  origin: Point,
  targets: readonly Point[],
): ParticleFrame[] {
  return plan.particles.map((particle) => {
    const target = targets[particle.index] ?? origin;
    const progress = particleProgressAt(particle.index, elapsedMs);
    const visible = mode.flight && particleInFlight(particle.index, elapsedMs);
    const point = arcPoint(progress, origin, target, particle.index);
    // The dot shrinks a little as it settles into its segment.
    const settle = clamp((progress - 0.85) / 0.15, 0, 1);
    return {
      index: particle.index,
      id: particle.id,
      visible,
      x: point.x,
      y: point.y,
      opacity: visible ? 1 - 0.35 * settle : 0,
      scale: visible ? 1 - 0.3 * settle : 0,
      progress,
    };
  });
}

/* ---- The ring: segments, glow pulses and the score ---- */

export interface RingFrame {
  /** The score in the centre while it counts. */
  displayScoreOverride: number;
  /** Coverage per nutrient this log moved: before until it lands, then after. */
  segmentCoverageOverrides: Partial<Record<NutrientId, number>>;
  /** Landing timestamps (`pulseBase` + landing ms): a new value plays the hit. */
  segmentPulseTimestamps: Partial<Record<NutrientId, number>> | null;
  /** Changes only when something visible on the ring changes. */
  signature: string;
}

function hasLanded(particle: LogParticle, elapsedMs: number, mode: LogMotionMode): boolean {
  return elapsedMs >= (mode.flight ? particle.landMs : FLAT_SWAP_MS);
}

/** The score shown in the centre. It counts up 300–1250 ms with ease-out.
 *  Under Reduce Motion it changes in one step with the cross-fading segments. */
export function displayScoreAt(plan: LogMotionPlan, elapsedMs: number, mode: Pick<LogMotionMode, "reduced">): number {
  const from = plan.beforeScoreValue;
  const to = plan.afterScoreValue;
  if (mode.reduced) return elapsedMs >= FLAT_SWAP_MS ? to : from;
  if (elapsedMs <= SCORE_COUNT_START_MS) return from;
  if (elapsedMs >= SCORE_COUNT_END_MS) return to;
  const t = (elapsedMs - SCORE_COUNT_START_MS) / (SCORE_COUNT_END_MS - SCORE_COUNT_START_MS);
  return lerp(from, to, scoreEase(t));
}

/** Which segments show their new coverage, and which just landed.
 *
 *  With flight each segment stays at its `before` coverage until its particle
 *  lands at 250 + i × 55 + 520 ms, then flips to `after` and reports its landing
 *  time so the ring plays the 260 ms rise and the 1 → 1.25 → 1 glow. Without
 *  flight every segment cross-fades to its new state at once (no pulses). */
export function ringFrameAt(
  plan: LogMotionPlan,
  elapsedMs: number,
  mode: LogMotionMode,
  pulseBase = 0,
): RingFrame {
  const coverage: Partial<Record<NutrientId, number>> = {};
  const pulses: Partial<Record<NutrientId, number>> = {};
  const flipped: string[] = [];
  for (const particle of plan.particles) {
    const landed = hasLanded(particle, elapsedMs, mode);
    coverage[particle.id] = landed ? particle.after : particle.before;
    if (landed) {
      flipped.push(particle.id);
      if (mode.flight) pulses[particle.id] = pulseBase + particle.landMs;
    }
  }
  const overflowLanded = elapsedMs >= (mode.flight ? plan.lastLandMs : FLAT_SWAP_MS);
  for (const segment of plan.overflow) {
    coverage[segment.id] = overflowLanded ? segment.after : segment.before;
    if (overflowLanded) flipped.push(segment.id);
  }
  const score = displayScoreAt(plan, elapsedMs, mode);
  return {
    displayScoreOverride: score,
    segmentCoverageOverrides: coverage,
    segmentPulseTimestamps: Object.keys(pulses).length > 0 ? pulses : null,
    signature: `${Math.round(score)}|${flipped.join(",")}`,
  };
}

/* ---- Haptics ---- */

export type LogHapticKind = "success" | "light" | "selection";

export interface LogHapticEvent {
  at: number;
  kind: LogHapticKind;
}

/** When each haptic fires: success at 0 ms, a light tick per landing (at least
 *  45 ms apart, at most 12) and a selection tick as the card settles at 1550 ms.
 *  Reduce Motion, and a flat ring with nothing to land, trade the landings for
 *  silence; Reduce Motion keeps only the single success. */
export function planHaptics(plan: LogMotionPlan, mode: LogMotionMode): LogHapticEvent[] {
  const events: LogHapticEvent[] = [{ at: 0, kind: "success" }];
  if (mode.reduced) return events;
  if (mode.flight) {
    let lastLight = -Infinity;
    let lights = 0;
    for (const particle of plan.particles) {
      if (lights >= MAX_LOG_PARTICLES) break;
      if (particle.landMs - lastLight < LIGHT_HAPTIC_MIN_GAP_MS) continue;
      events.push({ at: particle.landMs, kind: "light" });
      lastLight = particle.landMs;
      lights += 1;
    }
  }
  events.push({ at: CARD_EXIT_END_MS, kind: "selection" });
  return events;
}

/** The haptics to fire for a clock moving from `previousMs` (exclusive) to
 *  `currentMs` (inclusive). Several light ticks crossed in one frame collapse
 *  into one, so a long frame never produces a burst. */
export function hapticsBetween(
  events: readonly LogHapticEvent[],
  previousMs: number,
  currentMs: number,
): LogHapticEvent[] {
  const crossed = events.filter((event) => event.at > previousMs && event.at <= currentMs);
  let sawLight = false;
  return crossed.filter((event) => {
    if (event.kind !== "light") return true;
    if (sawLight) return false;
    sawLight = true;
    return true;
  });
}
