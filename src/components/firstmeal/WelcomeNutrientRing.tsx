import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { useT } from "../../i18n";
import { NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import { familyColor, familyOfRingIndex, NUTRIENT_FAMILIES } from "../../lib/nutrientFamilies";
import {
  arcPath,
  polar,
  RING_NUTRIENT_ORDER,
  RING_SIZE,
  segmentPath,
} from "../micronutrientRingGeometry";
import {
  WELCOME_HEAD_GLOW_BLUR,
  WELCOME_HEAD_GLOW_OPACITY,
  WELCOME_HEAD_GLOW_PATH,
  WELCOME_HEAD_TAIL,
} from "./welcomeRingGeometry";
import "../../styles/welcome-nutrient-ring.css";

/** The first-run Welcome hero: the Today score ring drawn flat (28 segments,
 *  the same geometry, starting at 12 o'clock) that lights up one micronutrient
 *  at a time. It imports only the ring's geometry and the nutrient names, never
 *  the diary model, ScoreRing3D or three.js, so the first launch stays light.
 *
 *  Every moving part is a CSS animation of transform, opacity or filter whose
 *  delay is computed here from one timeline, so the reveal can be joined at
 *  any moment (`--wnr-elapsed`): the fast launch shell hands the same timeline
 *  to the hydrated app and nothing restarts or plays twice. */

/* ---- The timeline (ms from the first frame of the reveal) ---- */

/** 0-300: the empty track fades in (28 segments at 12%), in the stylesheet.
 *  300-2300: one clockwise revolution of the bright head. In the dark
 *  appearance the track is solid white and each segment turns from white to the
 *  Mike green over 400 ms (--wnr-seg-ms in the stylesheet) as the head passes it (the last one ends
 *  at about 2700, well inside REVEAL_MS). */
export const SWEEP_START_MS = 300;
export const SWEEP_MS = 2000;
/** The head's easing, CSS `ease-in-out`. The segment times below invert it, so
 *  each segment lights exactly as the head passes. */
const SWEEP_EASE = [0.42, 0, 0.58, 1] as const;
export const SWEEP_END_MS = SWEEP_START_MS + SWEEP_MS;
/** 2300-2700: one soft pulse of the whole ring (scale 1, 1.02, 1), in the
 *  stylesheet. The headline blurs in as the pulse settles; the actions never
 *  wait (see ACTIONS_IN_MS). */
export const HEADLINE_IN_MS = 2600;
/** The Get started / Sign in buttons are live from the first frame, so they
 *  enter at once instead of waiting three seconds behind the ring. */
export const ACTIONS_IN_MS = 120;
/** The reveal, headline included (it ends at 3080), is over: the idle highlight
 *  starts. */
export const REVEAL_MS = 3100;

/** The fraction of the revolution (0..1) reached after `fraction` of the sweep's
 *  time, and its inverse, for the CSS cubic-bezier above. */
function sweepProgressAt(timeFraction: number): number {
  const [x1, y1, x2, y2] = SWEEP_EASE;
  const bez = (u: number, a: number, b: number) =>
    3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (bez(mid, x1, x2) < timeFraction) lo = mid;
    else hi = mid;
  }
  return bez((lo + hi) / 2, y1, y2);
}

/** The time (ms from the start of the reveal) at which the head, easing as it
 *  does, has covered `progress` of the revolution. */
export function sweepTimeAt(progress: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (sweepProgressAt(mid) < progress) lo = mid;
    else hi = mid;
  }
  return Math.round(SWEEP_START_MS + SWEEP_MS * ((lo + hi) / 2));
}

/* ---- The 28 segments ---- */

const SYMBOLS: Record<string, string> = {
  vitaminA: "A",
  vitaminC: "C",
  vitaminD: "D",
  vitaminE: "E",
  vitaminK: "K",
  thiamin: "B1",
  riboflavin: "B2",
  niacin: "B3",
  pantothenicAcid: "B5",
  vitaminB6: "B6",
  biotin: "B7",
  folateDfe: "B9",
  vitaminB12: "B12",
  choline: "Ch",
  calcium: "Ca",
  phosphorus: "P",
  magnesium: "Mg",
  iron: "Fe",
  zinc: "Zn",
  potassium: "K",
  copper: "Cu",
  manganese: "Mn",
  selenium: "Se",
  iodine: "I",
  fluoride: "F",
  chloride: "Cl",
  molybdenum: "Mo",
  chromium: "Cr",
};

export interface RingSegmentSpec {
  id: NutrientId;
  symbol: string;
  name: string;
  /** When the head passes this segment's centre (ms into the reveal). */
  litAt: number;
  /** Where the symbol sits, as a fraction of the ring box, and which way is out. */
  x: number;
  y: number;
  ux: number;
  uy: number;
  /** The middle of the segment's arc in ring units: where it grows from. */
  originX: number;
  originY: number;
}

const COUNT = RING_NUTRIENT_ORDER.length;
/** Symbols sit on an orbit 118 / 216 of a ring diameter from the centre. In
 *  fractions of the hero box (the ring is 1 / 1.185 of it), so the orbit scales
 *  with the ring diameter set in the stylesheet (216 to 300 pt). */
const LABEL_RADIUS = 0.461;

export const RING_SEGMENTS: readonly RingSegmentSpec[] = RING_NUTRIENT_ORDER.map((id, index) => {
  const turn = (index + 0.5) / COUNT;
  const angle = turn * 2 * Math.PI;
  const ux = Math.sin(angle);
  const uy = -Math.cos(angle);
  const mid = polar(-90 + turn * 360);
  return {
    id,
    symbol: SYMBOLS[id],
    name: NUTRIENT_MAP[id].label,
    litAt: sweepTimeAt(turn),
    x: 0.5 + LABEL_RADIUS * ux,
    y: 0.5 + LABEL_RADIUS * uy,
    ux,
    uy,
    originX: mid.x,
    originY: mid.y,
  };
});

export const FAMILY_LIGHT_TIMES = new Map(NUTRIENT_FAMILIES.map((family) => {
  const first = RING_SEGMENTS.findIndex((_, index) => familyOfRingIndex(index) === family);
  return [family, RING_SEGMENTS[first].litAt];
}));

const pct = (value: number) => `${(value * 100).toFixed(3)}%`;
const ms = (value: number) => `${Math.round(value)}ms`;

/** The centre changes at 28 moments, one per segment, and the head's easing
 *  makes them as close as ~40 ms mid-sweep. Each change crossfades over the
 *  time until the next one (at most 160 ms), so there are never more than two
 *  numbers or two names on screen at once. `NUMBER_CHANGES[k]` is when the
 *  count goes from k to k + 1; `NAME_CHANGES[k]` is when name k replaces the
 *  one before it, and the last one is the "vitamins & minerals" caption. */
const NUMBER_CHANGES = RING_SEGMENTS.map((segment) => segment.litAt);
const NAME_CHANGES = [...NUMBER_CHANGES, SWEEP_END_MS];
const CHANGE_MAX_MS = 160;
const CHANGE_MIN_MS = 40;
const changeDuration = (times: readonly number[], index: number) =>
  Math.max(CHANGE_MIN_MS, Math.min(CHANGE_MAX_MS, (times[index + 1] ?? Infinity) - times[index]));

/* ---- The reveal's state: shared by the fast shell and the hydrated app ---- */

/** The one piece of Welcome state that survives the fast launch shell handing
 *  over to the full app (the Welcome mounts twice, once in each). It is the
 *  reveal's own timeline, not any hero's pose: whoever mounts next joins it
 *  `now - revealStartedAt` ms in, or shows the finished ring. */
export interface WelcomeHandoffState {
  /** performance.now() of the first frame of the reveal; null before it began. */
  revealStartedAt: number | null;
  /** The reveal has finished or was skipped; it never plays again. */
  revealDone: boolean;
  /** A cold-start splash owns the first native launch: the reveal stays at its
   *  first frame until the splash's ring has landed on this ring (it then
   *  clears this flag and dispatches SPLASH_LANDED_EVENT). The splash owns the
   *  bound, so there is no second timer here. */
  holdForSplash?: boolean;
  /** The launch had a splash: the track is already on screen (the splash's
   *  ring landed on it), so it does not fade in a second time. */
  fromSplash?: boolean;
}

/** Sent by the first-launch shell when the cold-start splash's ring has landed
 *  on the Welcome ring and the splash is gone. */
export const SPLASH_LANDED_EVENT = "mike:splash-landed";

/** The native launch veil (iOS shell) covers the screen until the web layer's
 *  first paint is answered with this window event (the same one the returning
 *  user's cold-start splash waits for). */
const LAUNCH_REVEAL_EVENT = "mike:launch-reveal";

/** The reveal never waits longer than this, from mount, for the veil to lift
 *  (an older shell, a dropped message): it starts on its own. Same bound as the
 *  cold-start splash. */
export const WELCOME_LAUNCH_HOLD_MAX_MS = 1000;

/** True while a native launch veil is up and has not yet announced that it is
 *  lifting. Outside the iOS shell (no first-paint bridge) it is never up. */
function nativeVeilUp(): boolean {
  try {
    const w = window as unknown as {
      __mikeLaunchReveal?: boolean;
      webkit?: { messageHandlers?: { mikeFirstPaint?: unknown } };
    };
    return w.webkit?.messageHandlers?.mikeFirstPaint != null && w.__mikeLaunchReveal !== true;
  } catch {
    return false;
  }
}

export interface WelcomeReveal {
  /** "playing" runs the choreography; "static" is the finished ring. */
  mode: "playing" | "static";
  /** How far into the reveal this mount joined it, in ms. */
  elapsed: number;
  /** Changes on every replay so the ring's animations restart. */
  run: number;
  /** True while the first-arrival entrance (headline, actions) is running. */
  arriving: boolean;
  /** How far into the first arrival this mount joined it, in ms. */
  arrivalElapsed: number;
  /** True while a fresh first launch waits for the native veil to lift: the
   *  timeline is held at its first frame so the sweep is seen from its start,
   *  not joined a second in behind the veil. */
  held: boolean;
  replay: () => void;
}

interface RevealInit {
  mode: "playing" | "static";
  elapsed: number;
}

function initialReveal(reduced: boolean, settled: boolean, handoff: WelcomeHandoffState | undefined): RevealInit {
  if (reduced || settled || handoff?.revealDone) return { mode: "static", elapsed: 0 };
  if (handoff && handoff.revealStartedAt != null) {
    const elapsed = performance.now() - handoff.revealStartedAt;
    return elapsed >= REVEAL_MS ? { mode: "static", elapsed: 0 } : { mode: "playing", elapsed: Math.max(0, elapsed) };
  }
  return { mode: "playing", elapsed: 0 };
}

/** Decides whether this Welcome plays the reveal, joins one that is already
 *  running, or shows the finished ring. Under Reduce Motion, on a return from a
 *  later step (`settled`) and once the shared timeline is done, it is always the
 *  finished ring, immediately, with no counter and no sweep. */
export function useWelcomeReveal(
  reduced: boolean,
  settled: boolean,
  handoff: WelcomeHandoffState | undefined,
): WelcomeReveal {
  const [init] = useState(() => initialReveal(reduced, settled, handoff));
  const [mode, setMode] = useState(init.mode);
  const [elapsed, setElapsed] = useState(init.elapsed);
  const [arriving, setArriving] = useState(init.mode === "playing");
  const [run, setRun] = useState(0);
  // A fresh first launch under the native veil: the clock has not started
  // anywhere yet, and the veil still covers the screen. Every mount (the fast
  // shell, then the hydrated app) reads the same window state, so they agree.
  const [held, setHeld] = useState(
    () =>
      init.mode === "playing" &&
      handoff !== undefined &&
      handoff.revealStartedAt == null &&
      (handoff.holdForSplash === true || nativeVeilUp()),
  );

  // The splash landing, the veil lifting (or the bound running out) releases the hold.
  useEffect(() => {
    if (!held) return;
    const release = () => setHeld(false);
    if (handoff?.holdForSplash) {
      window.addEventListener(SPLASH_LANDED_EVENT, release);
      // The landing may have happened between the first render and this effect.
      if (!handoff.holdForSplash) release();
      return () => window.removeEventListener(SPLASH_LANDED_EVENT, release);
    }
    window.addEventListener(LAUNCH_REVEAL_EVENT, release);
    const id = window.setTimeout(release, WELCOME_LAUNCH_HOLD_MAX_MS);
    // The answer may have landed between the first render and this effect.
    if (!nativeVeilUp()) release();
    return () => {
      window.removeEventListener(LAUNCH_REVEAL_EVENT, release);
      window.clearTimeout(id);
    };
  }, [held, handoff]);

  // The first visible frame of the reveal starts the shared clock: the first
  // frame of the first mount, or the frame the veil releases it.
  useLayoutEffect(() => {
    if (!handoff) return;
    if (init.mode === "static") {
      handoff.revealDone = true;
    } else if (!held && handoff.revealStartedAt == null) {
      handoff.revealStartedAt = performance.now();
    }
  }, [handoff, init.mode, held]);

  // Reduce Motion switched on while the reveal was playing: show the finished ring.
  useEffect(() => {
    if (!reduced) return;
    setMode("static");
    setArriving(false);
    if (handoff) handoff.revealDone = true;
  }, [reduced, handoff]);

  useEffect(() => {
    if (mode !== "playing" || held) return;
    const id = window.setTimeout(() => {
      setMode("static");
      setArriving(false);
      if (handoff) handoff.revealDone = true;
    }, Math.max(0, REVEAL_MS - elapsed));
    return () => window.clearTimeout(id);
    // A replay changes `run`, which restarts this timer from zero.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, run, handoff, held]);

  const replay = useCallback(() => {
    setElapsed(0);
    setRun((value) => value + 1);
    setMode("playing");
  }, []);

  return {
    mode: reduced ? "static" : mode,
    elapsed,
    run,
    arriving: arriving && !reduced,
    arrivalElapsed: init.elapsed,
    held: held && !reduced && mode === "playing",
    replay,
  };
}

/* ---- The ring ---- */

const HEAD_TAIL = WELCOME_HEAD_TAIL;

const IDLE_TAIL = { start: -26, end: 0 } as const;

/** The page's own entrances, in the same timeline (read by the stylesheet from
 *  the Welcome's root). */
export const WELCOME_ENTRANCE_STYLE = {
  "--wnr-headline-at": ms(HEADLINE_IN_MS),
  "--wnr-actions-at": ms(ACTIONS_IN_MS),
} as CSSProperties;

export interface WelcomeNutrientRingProps {
  reveal: WelcomeReveal;
  /** The app's Reduce Motion answer: no button, no sweep, no idle. */
  reduced: boolean;
}

export function WelcomeNutrientRing({ reveal, reduced }: WelcomeNutrientRingProps) {
  const t = useT();
  const playing = reveal.mode === "playing";
  const style = {
    "--wnr-elapsed": ms(reveal.elapsed),
    "--wnr-sweep-at": ms(SWEEP_START_MS),
    "--wnr-sweep-ms": ms(SWEEP_MS),
    "--wnr-pulse-at": ms(SWEEP_END_MS),
  } as CSSProperties;

  const body = (
    <span className="wnr-body" key={reveal.run}>
      <svg
        className="wnr-svg"
        data-wnr-ring="true"
        viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
        aria-hidden="true"
        focusable="false"
      >
        <g className="wnr-track">
          {RING_SEGMENTS.map((segment, index) => (
            <path key={segment.id} className="wnr-track-seg" d={segmentPath(index, COUNT)} />
          ))}
        </g>
        <g className="wnr-lit">
          {RING_SEGMENTS.map((segment, index) => (
            <path
              key={segment.id}
              className="wnr-seg"
              d={segmentPath(index, COUNT)}
              style={{
                "--at": ms(FAMILY_LIGHT_TIMES.get(familyOfRingIndex(index)) ?? segment.litAt),
                "--wnr-family": familyColor(familyOfRingIndex(index)),
                "--ox": `${segment.originX.toFixed(2)}px`,
                "--oy": `${segment.originY.toFixed(2)}px`,
              } as CSSProperties}
            />
          ))}
        </g>
        {!reduced ? (
          <>
            <defs>
              {/* Dark appearance: the head's soft green glow. Stays in the head's own turn. */}
              <filter id="wnr-head-glow-blur" filterUnits="userSpaceOnUse" x="-40" y="-40" width="254" height="254">
                <feGaussianBlur stdDeviation={WELCOME_HEAD_GLOW_BLUR} />
              </filter>
            </defs>
            <g className="wnr-head" aria-hidden="true">
              <g className="wnr-head-turn">
                <path
                  className="wnr-head-glow"
                  d={WELCOME_HEAD_GLOW_PATH}
                  filter="url(#wnr-head-glow-blur)"
                  style={{ opacity: WELCOME_HEAD_GLOW_OPACITY }}
                />
                {HEAD_TAIL.map((arc) => (
                  <path
                    key={arc.start}
                    className="wnr-head-arc"
                    d={arcPath(-90 + arc.start, -90 + arc.end)}
                    style={{ opacity: arc.opacity }}
                  />
                ))}
              </g>
            </g>
            {/* The idle highlight only brightens the segments, never their gaps. */}
            <mask id="wnr-idle-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={RING_SIZE} height={RING_SIZE}>
              {RING_SEGMENTS.map((segment, index) => (
                <path key={segment.id} className="wnr-mask-seg" d={segmentPath(index, COUNT)} />
              ))}
            </mask>
            <g className="wnr-idle" mask="url(#wnr-idle-mask)" aria-hidden="true">
              <g className="wnr-idle-turn">
                <path className="wnr-idle-arc" d={arcPath(-90 + IDLE_TAIL.start, -90 + IDLE_TAIL.end)} />
              </g>
            </g>
          </>
        ) : null}
      </svg>

      <span className="wnr-center" aria-hidden="true">
        <span className="wnr-nums">
          {Array.from({ length: COUNT + 1 }, (_, n) => (
            <span
              key={n}
              className="wnr-num"
              data-first={n === 0 ? "true" : undefined}
              data-last={n === COUNT ? "true" : undefined}
              style={{
                ...(n > 0 ? { "--in": ms(NUMBER_CHANGES[n - 1]), "--in-ms": ms(changeDuration(NUMBER_CHANGES, n - 1)) } : null),
                ...(n < COUNT ? { "--out": ms(NUMBER_CHANGES[n]), "--out-ms": ms(changeDuration(NUMBER_CHANGES, n)) } : null),
              } as CSSProperties}
            >
              <span>{n}</span>
            </span>
          ))}
        </span>
        <span className="wnr-names">
          {RING_SEGMENTS.map((segment, index) => (
            <span
              key={segment.id}
              className="wnr-name"
              style={{
                "--in": ms(NAME_CHANGES[index]),
                "--in-ms": ms(changeDuration(NAME_CHANGES, index)),
                "--out": ms(NAME_CHANGES[index + 1]),
                "--out-ms": ms(changeDuration(NAME_CHANGES, index + 1)),
              } as CSSProperties}
            >
              <span>{t(segment.name)}</span>
            </span>
          ))}
          <span
            className="wnr-name wnr-caption"
            style={{ "--in": ms(SWEEP_END_MS), "--in-ms": ms(CHANGE_MAX_MS) } as CSSProperties}
          >
            <span>{t("vitamins & minerals")}</span>
          </span>
        </span>
      </span>

      <span className="wnr-symbols" aria-hidden="true">
        {RING_SEGMENTS.map((segment) => (
          <span
            key={segment.id}
            className="wnr-sym"
            style={{
              left: pct(segment.x),
              top: pct(segment.y),
              "--at": ms(segment.litAt),
              "--ux": segment.ux.toFixed(4),
              "--uy": segment.uy.toFixed(4),
            } as CSSProperties}
          >
            <span className="wnr-sym-pop">
              <span className="wnr-sym-base">{segment.symbol}</span>
              <span className="wnr-sym-lit">{segment.symbol}</span>
            </span>
          </span>
        ))}
      </span>
    </span>
  );

  const common = {
    className: "wnr",
    "data-testid": "wnr-ring",
    "data-reveal": playing ? "playing" : "static",
    "data-motion": reduced ? "still" : "animated",
    style,
  } as const;

  // Under Reduce Motion there is nothing to replay, so the ring is a picture,
  // not a button that does nothing.
  if (reduced) {
    return (
      <div {...common} role="img" aria-label={t("{count} vitamins and minerals", { count: COUNT })}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      {...common}
      aria-label={t("{count} vitamins and minerals. Replay the reveal.", { count: COUNT })}
      onClick={reveal.replay}
    >
      {body}
    </button>
  );
}
