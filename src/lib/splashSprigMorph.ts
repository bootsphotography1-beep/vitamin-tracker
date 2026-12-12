import { BUDDY_SPLASH_SPECS, NATIVE_VEIL_DISSOLVE_MS } from "./splashTimeline";
import { SPRIG_BODY, SPRIG_GRID } from "./sprigArtLayers";

/**
 * First-run splash -> Sprig morph (approved by Fin, Dec 12 2026 2:42 PM). The splash ring glides on Sprig's 40 pt arc
 * onto Sprig's card art in the buddy intro, tightens into his body, and pops once on his own landing spring while his face
 * and leaf appear; then the card art takes over and his arms and feet fade in.
 *
 * Spec: docs/motion/splash-sprig-morph.md (and /Users/fin/mike-ads-out/splash-sprig-handoff/NOTES.md, revision 2:42 PM).
 * Times below count from t = 0 = `mike:launch-reveal`; the morph itself starts at the end of the first-run hold.
 * Only transform and opacity animate (the splash rule).
 */

/** Hold before the morph: the native veil's own dissolve (ColdStartSplash `handoffHoldMs`). */
export const SPRIG_MORPH_START_MS = NATIVE_VEIL_DISSOLVE_MS;
/** M (opacity, scale 1 -> 0.9) and wordmark fade, from the morph start. */
export const SPRIG_MORPH_FADE_MS = 200;
/** Ring glide: the Welcome hand-off's 350 ms (`HANDOFF_RING_MS`). */
export const SPRIG_MORPH_GLIDE_MS = 350;
/** Ring tightens into Sprig's body. */
export const SPRIG_MORPH_TIGHTEN_MS = 120;
/** Spring pop, ending on `finish()` at 1080 ms. */
export const SPRIG_MORPH_POP_MS = 370;
/** Arms, feet and sparkles fade in on the card art after the pop (1080 -> 1220 ms). */
export const SPRIG_MORPH_LIMBS_MS = 140;
/** From the morph start to `finish()` (240 + 840 = 1080 ms). */
export const SPRIG_MORPH_TOTAL_MS = SPRIG_MORPH_GLIDE_MS + SPRIG_MORPH_TIGHTEN_MS + SPRIG_MORPH_POP_MS;

/** Sprig's own arc lift (splashTimeline `flightArcPx`). */
export const SPRIG_MORPH_ARC_PX = BUDDY_SPLASH_SPECS.sprig.flightArcPx;
/** Ring scale at arrival: 0.30 x the 166.9 pt ring = 50.1 pt. */
export const SPRIG_MORPH_ARRIVAL_SCALE = 0.3;
/** The disc the ring tightens into, as a fraction of the card art's body: the pop starts here. */
export const SPRIG_MORPH_DISC_SCALE = 0.8;
/** The pop spring is Sprig's landing spring: response 0.34 s, damping fraction 0.65 (stiffness 341.5, damping 24.0, mass 1). */
export const SPRIG_MORPH_SPRING = BUDDY_SPLASH_SPECS.sprig.landSpring;
/** Face opacity = min(1, p / 0.6) of the pop spring's progress p. */
export const SPRIG_MORPH_FACE_AT = 0.6;
/** Light ring: the track's 12% goes solid by half the glide's travel. */
export const SPRIG_MORPH_SOLID_AT = 0.5;

export const EASE_STANDARD = "cubic-bezier(0.2, 0.8, 0.2, 1)";
export const EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";
export const EASE_OUT_LIMBS = "cubic-bezier(0, 0, 0.58, 1)";

/** The ring's outer edge in its 174-unit box: radius 76 + half the 13 stroke = 82.5, so 165 of 174. */
export const RING_OUTER_FRACTION = 165 / 174;

/** A CSS cubic-bezier as a function of x in [0, 1]. */
export function cubicBezier(p1x: number, p1y: number, p2x: number, p2y: number): (x: number) => number {
  const coord = (t: number, a: number, b: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i += 1) {
      const t = (lo + hi) / 2;
      if (coord(t, p1x, p2x) < x) lo = t;
      else hi = t;
    }
    return coord((lo + hi) / 2, p1y, p2y);
  };
}

export const easeStandard = cubicBezier(0.2, 0.8, 0.2, 1);
export const easeIn = cubicBezier(0.4, 0, 1, 1);
export const easeOutLimbs = cubicBezier(0, 0, 0.58, 1);

/** SwiftUI spring progress at `t` seconds (underdamped; 0 at t = 0, settles at 1). */
export function springProgress(t: number, response = SPRIG_MORPH_SPRING.response, dampingFraction = SPRIG_MORPH_SPRING.dampingFraction): number {
  if (t <= 0) return 0;
  const omega = (2 * Math.PI) / response;
  const zeta = Math.min(dampingFraction, 0.999);
  const omegaD = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * t) * (Math.cos(omegaD * t) + ((zeta * omega) / omegaD) * Math.sin(omegaD * t));
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface SprigMorphGeometry {
  /** Centre of the splash ring's box, in px. */
  ringX: number;
  ringY: number;
  /** Width of the splash ring's box (176 at rest). */
  ringBox: number;
  /** Centre of Sprig's body on the card art, in px. */
  bodyX: number;
  bodyY: number;
  /** Width of Sprig's body on the card art (35.3 pt in the 56 pt slot), in px. */
  bodyW: number;
  /** The light track's resting opacity (0.12); 1 in dark, where the track is already solid. */
  trackOpacity: number;
}

/** Sprig's body on the card art, from the drawn rect of the card's art image (the img, which is 105% of the slot). */
export function sprigBodyOnArt(img: { left: number; top: number; width: number; height: number }): { x: number; y: number; w: number } {
  return {
    x: img.left + (img.width * SPRIG_BODY.cx) / SPRIG_GRID,
    y: img.top + (img.height * SPRIG_BODY.cy) / SPRIG_GRID,
    w: (img.width * SPRIG_BODY.w) / SPRIG_GRID,
  };
}

export interface SprigMorphState {
  /** Ring offset from its resting centre (px), scale of its box, opacity, and the track's opacity. */
  ringDx: number;
  ringDy: number;
  ringScale: number;
  ringOpacity: number;
  trackOpacity: number;
  /** Splash ground (canvas) opacity. */
  canvas: number;
  /** Sprig's scale relative to the card art (1 = the card art's own size), his body's opacity, face opacity, leaf scale. */
  sprigScale: number;
  bodyOpacity: number;
  faceOpacity: number;
  leafScale: number;
}

/** The whole morph at `ms` after its start (0 = 240 ms after reveal). Every keyframe below is sampled from this. */
export function sprigMorphStateAt(ms: number, g: SprigMorphGeometry): SprigMorphState {
  const ringOuter = g.ringBox * RING_OUTER_FRACTION;
  const toX = g.bodyX - g.ringX;
  const toY = g.bodyY - g.ringY;
  const glideEnd = SPRIG_MORPH_GLIDE_MS;
  const tightenEnd = glideEnd + SPRIG_MORPH_TIGHTEN_MS;
  const p = easeStandard(clamp01(ms / glideEnd));
  const state: SprigMorphState = {
    ringDx: toX * p,
    ringDy: toY * p - SPRIG_MORPH_ARC_PX * 4 * p * (1 - p),
    ringScale: 1 - (1 - SPRIG_MORPH_ARRIVAL_SCALE) * p,
    ringOpacity: 1,
    trackOpacity: g.trackOpacity + (1 - g.trackOpacity) * Math.min(1, p / SPRIG_MORPH_SOLID_AT),
    canvas: 1 - p,
    sprigScale: 0,
    bodyOpacity: 0,
    faceOpacity: 0,
    leafScale: 0,
  };
  if (ms <= glideEnd) {
    // Before the tighten Sprig is not drawn; his scale sits where the tighten picks it up.
    state.sprigScale = (ringOuter * SPRIG_MORPH_ARRIVAL_SCALE) / g.bodyW;
    return state;
  }
  if (ms < tightenEnd) {
    // The ring and Sprig's body-colour disc shrink together from 50.1 pt to 0.8 x his body and crossfade.
    const q = easeIn((ms - glideEnd) / SPRIG_MORPH_TIGHTEN_MS);
    const d = ringOuter * SPRIG_MORPH_ARRIVAL_SCALE + (SPRIG_MORPH_DISC_SCALE * g.bodyW - ringOuter * SPRIG_MORPH_ARRIVAL_SCALE) * q;
    state.ringScale = d / ringOuter;
    state.ringOpacity = 1 - q;
    state.sprigScale = d / g.bodyW;
    state.bodyOpacity = q;
    return state;
  }
  // One spring drives the pop, the face and the leaf; the face and leaf are clamped so they add no overshoot of their own.
  const x = ms >= SPRIG_MORPH_TOTAL_MS ? 1 : springProgress((ms - tightenEnd) / 1000);
  state.ringScale = (SPRIG_MORPH_DISC_SCALE * g.bodyW) / ringOuter;
  state.ringOpacity = 0;
  state.sprigScale = SPRIG_MORPH_DISC_SCALE + (1 - SPRIG_MORPH_DISC_SCALE) * x;
  state.bodyOpacity = 1;
  state.faceOpacity = clamp01(x / SPRIG_MORPH_FACE_AT);
  state.leafScale = clamp01(x);
  return state;
}

export interface MorphTrack {
  keyframes: Keyframe[];
  /** From the morph start. */
  delay: number;
  duration: number;
}

export interface SprigMorphTracks {
  /** The splash ring (`svg`): transform and opacity, glide + tighten. */
  ring: MorphTrack;
  /** The ring's track group: opacity, light only (null when the track is already solid). */
  track: MorphTrack | null;
  /** Sprig's pop group: scale about his body's centre, tighten + pop. */
  sprig: MorphTrack;
  body: MorphTrack;
  face: MorphTrack;
  leaf: MorphTrack;
}

const round = (v: number, digits = 4) => Math.round(v * 10 ** digits) / 10 ** digits;

function sample(
  from: number,
  to: number,
  g: SprigMorphGeometry,
  frame: (s: SprigMorphState) => Keyframe,
  stepMs: number,
): MorphTrack {
  const duration = to - from;
  const steps = Math.max(2, Math.ceil(duration / stepMs));
  const keyframes: Keyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const at = from + (duration * i) / steps;
    keyframes.push({ ...frame(sprigMorphStateAt(i === steps ? to : at, g)), offset: round(i / steps, 6) });
  }
  return { keyframes, delay: from, duration };
}

/** Keyframes for every layer, sampled every `stepMs` (linear between samples; the curves live in the samples). */
export function buildSprigMorphTracks(g: SprigMorphGeometry, stepMs = 1000 / 120): SprigMorphTracks {
  const glideEnd = SPRIG_MORPH_GLIDE_MS;
  const tightenEnd = glideEnd + SPRIG_MORPH_TIGHTEN_MS;
  const end = SPRIG_MORPH_TOTAL_MS;
  return {
    ring: sample(0, tightenEnd, g, (s) => ({
      transform: `translate3d(${round(s.ringDx, 2)}px, ${round(s.ringDy, 2)}px, 0) scale(${round(s.ringScale)})`,
      opacity: round(s.ringOpacity),
    }), stepMs),
    track: g.trackOpacity >= 1 ? null : sample(0, glideEnd, g, (s) => ({ opacity: round(s.trackOpacity) }), stepMs),
    sprig: sample(glideEnd, end, g, (s) => ({ transform: `scale(${round(s.sprigScale)})` }), stepMs),
    body: sample(glideEnd, tightenEnd, g, (s) => ({ opacity: round(s.bodyOpacity) }), stepMs),
    face: sample(tightenEnd, end, g, (s) => ({ opacity: round(s.faceOpacity) }), stepMs),
    leaf: sample(tightenEnd, end, g, (s) => ({ transform: `scale(${round(s.leafScale)})` }), stepMs),
  };
}
