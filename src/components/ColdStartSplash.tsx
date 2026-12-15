import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { RING_SIZE } from "./micronutrientRingGeometry";
import { MikeMascot } from "./motion/MikeMascot";
import { useReducedMotion } from "./motion/useReducedMotion";
import { readSplashFigure, splashFliesToPerch } from "../lib/splashFigure";
import { buddyById } from "./v7/buddies";
import holeLightInline from "../assets/splash/iris-hole-light.png?inline";
import holeDarkInline from "../assets/splash/iris-hole-dark.png?inline";
import capLightInline from "../assets/v7/buddies/cap-light.svg?inline";
import capDarkInline from "../assets/v7/buddies/cap-dark.svg?inline";
import sprigLightInline from "../assets/v7/buddies/sprig-light.svg?inline";
import sprigDarkInline from "../assets/v7/buddies/sprig-dark.svg?inline";
import ringoLightInline from "../assets/v7/buddies/ringo-light.svg?inline";
import ringoDarkInline from "../assets/v7/buddies/ringo-dark.svg?inline";
import type { BuddyId } from "../state/buddyStore";
import {
  BUDDY_SPLASH_SPECS,
  COLD_START_EARLY_HOLD_MS,
  COLD_START_EARLY_READY_THRESHOLD_MS,
  COLD_START_HARD_CAP_MS,
  COLD_START_IRIS_PRESENT_LATENCY_MS,
  COLD_START_IRIS_PREP_MS,
  COLD_START_QUIET_FRAME_MS,
  COLD_START_QUIET_FRAMES,
  COLD_START_QUIET_LEAD_MS,
  COLD_START_QUIET_MAX_EXTRA_MS,
  COLD_START_REDUCED_FADE_MS,
  COLD_START_REDUCED_MIN_HOLD_MS,
  COLD_START_SKIP_FADE_MS,
  DEEP_LINK_DURATION_SCALE,
  DEEP_LINK_HOLD_MS,
  NATIVE_VEIL_DISSOLVE_MS,
  buildSplashSchedule,
  computeHoldEndMs,
  computeIrisEndRadiusPx,
  splashSpringEasing,
} from "../lib/splashTimeline";
import {
  claimSplashBuddy,
  handOffToMascot,
  releaseSplashBuddy,
} from "../lib/splashMascotHandoff";
import {
  WELCOME_HEAD_ARC_PATHS,
  WELCOME_HEAD_GLOW_BLUR,
  WELCOME_HEAD_GLOW_OPACITY,
  WELCOME_HEAD_GLOW_PATH,
  WELCOME_RING_SEGMENT_PATHS,
} from "./firstmeal/welcomeRingGeometry";
import { markSplashDetail, markSplashEvent, markSplashExitReason } from "../lib/startupMarks";
import {
  SPRIG_MORPH_GLIDE_MS,
  SPRIG_MORPH_LIMBS_MS,
  SPRIG_MORPH_TIGHTEN_MS,
  SPRIG_MORPH_TOTAL_MS,
  buildSprigMorphTracks,
  sprigBodyOnArt,
  type MorphTrack,
  type SprigMorphGeometry,
} from "../lib/splashSprigMorph";
import { SPRIG_BODY, SPRIG_GRID, SPRIG_STEM_BASE, type SprigArtLayers } from "../lib/sprigArtLayers";
import { sprigArtLayers } from "./v7/sprigCoreArt";
import { preselectBuddy } from "../state/buddyStore";
import "../styles/cold-start-splash.css";

/** Cold-start splash: "Mike in the ring" -> per-buddy opening into Today.
 *
 *  Source of truth: `qa/splash-v1/motion-handoff.md` and
 *  `/Users/fin/Desktop/mike-designs/splash/spec.md` (sections 3, 5, 6, 7, 12, 13).
 *
 *  Beat 0 (t = 0, `mike:launch-reveal`): the native veil dissolves over 240 ms
 *  onto an identical web frame (the original M in the 176 pt 28-segment ring).
 *  Simultaneously, if a buddy is picked, the web M fades out and the buddy fades
 *  in over 240 ms ease-out (opacity only), and the sweep head + Satoshi 700
 *  "Mike" wordmark begin.
 *
 *  Returning launch (buddy picked & shown): per-buddy hold, anticipation squash,
 *  circular iris open (ring scales 1 -> 1.35 and fades as the opening edge),
 *  spring-driven arc flight to `[data-mascot-home]` P0 (46 pt body / 67 pt art
 *  box), and touch-down land before handing control to `handOffToMascot()` in
 *  state `home` with `skipGreeting: true`.
 *
 *  First native launch (`handoff`): the M stays; the ring glides onto the
 *  Welcome's live `svg[data-wnr-ring]` (350 ms, up to 3 s wait), no iris, no
 *  perch flight. Warm launches never mount this component.
 *
 *  True first run, when the buddy intro has replaced the Welcome (phase `morph`): the ring glides on Sprig's 40 pt arc
 *  onto Sprig's card art, tightens into his body and pops once on his landing spring as his face and leaf appear; the card
 *  art then takes over, his limbs fade in and he is preselected (docs/motion/splash-sprig-morph.md). */

export {
  BUDDY_SPLASH_SPECS,
  COLD_START_EARLY_HOLD_MS,
  COLD_START_EARLY_READY_THRESHOLD_MS,
  COLD_START_HARD_CAP_MS,
  COLD_START_REDUCED_FADE_MS,
  COLD_START_REDUCED_MIN_HOLD_MS,
  COLD_START_SKIP_FADE_MS,
  DEEP_LINK_DURATION_SCALE,
  DEEP_LINK_HOLD_MS,
  NATIVE_VEIL_DISSOLVE_MS,
};

/** Legacy exports kept for existing callers/tests. */
export const COLD_START_MIN_MS = 600;
export const COLD_START_FADE_MS = COLD_START_REDUCED_FADE_MS;
export const HANDOFF_MASCOT_MS = 200;
export const HANDOFF_RING_MS = 350;
/** The sweep head's turn, once per this long. */
export const COLD_START_HEAD_TURN_MS = 1100;
/** First-launch hand-off waits at most this long for the Welcome's ring. */
export const HANDOFF_TARGET_WAIT_MS = 3000;
/** If the Welcome ring transition never reports its end, land this much later. */
const HANDOFF_LAND_SLACK_MS = 120;
/** Poll interval when waiting between 1.2 s max wait and 2.5 s hard cap for Today to paint. */

/** The splash's ring box and figure box, in CSS px (matched to LaunchRingMark / veil). */
export const COLD_START_RING_PX = 176;
export const COLD_START_MARK_PX = 104;

/** Sent by `SceneDelegate.swift` the moment the native launch veil begins to lift. */
export const LAUNCH_REVEAL_EVENT = "mike:launch-reveal";

/** Fallback if native never answers `mikeFirstPaint` "splash". */
export const COLD_START_REVEAL_FALLBACK_MS = 1000;

/** Inline all 6 buddy SVGs in the entry chunk so Beat 0 swap never waits on a fetch. */
const INLINE_BUDDY_ART: Readonly<Record<BuddyId, { light: string; dark: string }>> = {
  cap: { light: capLightInline, dark: capDarkInline },
  sprig: { light: sprigLightInline, dark: sprigDarkInline },
  ringo: { light: ringoLightInline, dark: ringoDarkInline },
};

type FirstPaintBridge = { postMessage: (value: unknown) => void };

function firstPaintBridge(): FirstPaintBridge | null {
  try {
    const webkit = (window as unknown as {
      webkit?: { messageHandlers?: { mikeFirstPaint?: FirstPaintBridge } };
    }).webkit;
    return webkit?.messageHandlers?.mikeFirstPaint ?? null;
  } catch {
    return null;
  }
}

/** True inside the iOS app (the first-paint bridge exists). */
export function isNativeShell(): boolean {
  return firstPaintBridge() !== null;
}

function launchAlreadyRevealed(): boolean {
  try {
    return (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal === true;
  } catch {
    return false;
  }
}

/** True when a native veil is up that will answer with LAUNCH_REVEAL_EVENT. */
function waitsForNativeReveal(): boolean {
  return firstPaintBridge() !== null && !launchAlreadyRevealed();
}

/** True when this cold start was opened via a deep link or meal notification. */
export function isDeepLinkColdStart(): boolean {
  try {
    const win = window as unknown as { __mikeLaunchDeepLink?: boolean };
    if (win.__mikeLaunchDeepLink === true) return true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("deepLink") === "1" || params.has("meal")) return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * True when Today underneath has painted its surface (even a loading or empty
 * state), so the 1.2 s max wait never opens onto a blank canvas.
 */
export function hasTodayPainted(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.querySelector<HTMLElement>(
    '[data-testid="today-screen"], [data-mascot-home], .phone-shell, .desktop-shell',
  );
  if (!el) return false;
  if (el.hidden) return false;
  const style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) {
    return false;
  }
  const bodyRect = document.body?.getBoundingClientRect?.();
  const hasRealLayout = Boolean(bodyRect && bodyRect.width > 0);
  if (hasRealLayout) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  return true;
}

/** Tell the native veil the splash has painted (fonts ready, capped at 400 ms,
 *  plus two frames) so it can lift. */
function announceSplashPainted(): () => void {
  let cancelled = false;
  let raf1 = 0;
  let raf2 = 0;
  const post = () => {
    if (cancelled) return;
    try {
      markSplashEvent("paint-posted");
      firstPaintBridge()?.postMessage("splash");
    } catch {
      // not inside the iOS shell
    }
  };
  const afterFrames = () => {
    if (cancelled) return;
    if (typeof requestAnimationFrame === "function") {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(post);
      });
    } else {
      post();
    }
  };
  const fontsReady = typeof document !== "undefined" ? document.fonts?.ready : undefined;
  let capTimer = 0;
  if (fontsReady) {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(capTimer);
      afterFrames();
    };
    capTimer = window.setTimeout(done, 400);
    fontsReady.then(done, done);
  } else {
    afterFrames();
  }
  return () => {
    cancelled = true;
    window.clearTimeout(capTimer);
    if (raf1) cancelAnimationFrame(raf1);
    if (raf2) cancelAnimationFrame(raf2);
  };
}

let coldStartDone = false;

/** True until the first cold launch's splash has finished in this JS context. */
export function shouldShowColdStartSplash(): boolean {
  return !coldStartDone;
}

export function markColdStartDone(): void {
  coldStartDone = true;
}

/** Test helper: pretend the page has just cold-started. */
export function resetColdStartSplashForTest(): void {
  coldStartDone = false;
  // The unit tests drive time with fake timers and no frame loop, so the idle gate is off unless a test turns it on.
  quietGateEnabled = false;
}

let quietGateEnabled = true;
export function setColdStartQuietGateForTest(on: boolean): void {
  quietGateEnabled = on;
}

/** `?splash=1` keeps the splash on screen so it can be inspected (Playwright). */
export function isColdStartSplashHeld(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("splash") === "1";
  } catch {
    return false;
  }
}

/** The live Welcome ring: the measurable target of the first-launch hand-off. */
/** Perf marks only: what the handoff looks for, as a short string. */
function welcomeRingDiag(): string {
  const ring = document.querySelector<SVGElement>("svg[data-wnr-ring]");
  const rect = ring?.getBoundingClientRect();
  const step = document.querySelector("[data-step]")?.getAttribute("data-step") ?? "none";
  return `ring=${ring ? 1 : 0} w=${Math.round(rect?.width ?? -1)} h=${Math.round(rect?.height ?? -1)} welcome=${document.querySelector(".lf-welcome") ? 1 : 0} overlay=${document.querySelector('[data-testid="fm-overlay"]') ? 1 : 0} step=${step}`;
}

/**
 * True once the hydrated app is showing the first-run intro (the buddy step) instead of the Welcome. On a true first run the intro
 * comes first (`showsIntro` in App.tsx), and the fast shell's Welcome is gone by then, so the Welcome ring the splash glides
 * onto does not exist yet and will not until the intro is done. Waiting for it can only run out HANDOFF_TARGET_WAIT_MS.
 */
function introReplacedWelcome(): boolean {
  return document.querySelector(".v7-intro") !== null;
}

/** True once the first-launch welcome without a nutrient ring is mounted (InspicadoWelcome, `data-layout="inspicado"`). */
function inspicadoWelcomeUp(): boolean {
  return document.querySelector('[data-testid="fm-welcome"][data-layout="inspicado"]') !== null;
}

function welcomeRingTarget(): DOMRect | null {
  const ring = document.querySelector<SVGElement>("svg[data-wnr-ring]");
  const rect = ring?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

/** The selected buddy card's art is drawn at this scale (intro.css, `.v7-buddy-card[aria-checked="true"] .v7-art`). */
export const SELECTED_ART_SCALE = 1.04;

/** Set on <html> while the splash owns Sprig's card art ("owned": hidden) and while his limbs fade in after it ("limbs"). */
export const SPRIG_MORPH_ATTR = "data-sprig-morph";

interface SprigMorphPlan {
  geometry: SprigMorphGeometry;
  /** Where Sprig's card art image lands (its selected size), in px. */
  box: { left: number; top: number; width: number; height: number };
  layers: SprigArtLayers;
}

/**
 * Sprig's card art in the first-run intro, measured at rest. The intro mounts under the opaque splash and its own entrance
 * (cards rising in) may still be running; it is finished first, so the intro sits still under the fading canvas and the
 * measured rect is where the card art stays.
 */
function sprigCardTarget(): { art: DOMRect; img: DOMRect; theme: "light" | "dark"; still: boolean } | null {
  const intro = document.querySelector<HTMLElement>(".v7-intro");
  const art = intro?.querySelector<HTMLElement>('.v7-buddy-card[data-buddy="sprig"] .v7-art');
  if (!intro || !art) return null;
  try {
    for (const animation of intro.getAnimations?.({ subtree: true }) ?? []) {
      const end = animation.effect?.getComputedTiming().endTime;
      if (typeof end === "number" && Number.isFinite(end) && animation.playState !== "finished") animation.finish();
    }
  } catch {
    // an engine without getAnimations measures as it is
  }
  for (const img of Array.from(art.querySelectorAll<HTMLImageElement>("img.v7-art-full"))) {
    const rect = img.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        art: art.getBoundingClientRect(),
        img: rect,
        theme: img.classList.contains("v7-art-dark") ? "dark" : "light",
        still: intro.getAttribute("data-motion") === "still",
      };
    }
  }
  return null;
}

function setSprigMorphAttr(value: "owned" | "limbs"): void {
  document.documentElement.setAttribute(SPRIG_MORPH_ATTR, value);
}

/** Gives Sprig's card art back to the intro, unless his limbs are fading in (that clears itself). */
function releaseSprigCardArt(): void {
  const html = document.documentElement;
  if (html.getAttribute(SPRIG_MORPH_ATTR) === "owned") html.removeAttribute(SPRIG_MORPH_ATTR);
}

let limbsTimer = 0;
/** After the morph lands: the card art shows his body at once and fades his limbs in, then goes back to normal. */
function fadeInSprigLimbs(): void {
  setSprigMorphAttr("limbs");
  window.clearTimeout(limbsTimer);
  limbsTimer = window.setTimeout(() => {
    const html = document.documentElement;
    if (html.getAttribute(SPRIG_MORPH_ATTR) === "limbs") html.removeAttribute(SPRIG_MORPH_ATTR);
  }, SPRIG_MORPH_LIMBS_MS + 60);
}

const WORDMARK_LETTERS = ["M", "i", "k", "e"];

export type SplashPhase =
  | "veiled"
  | "hold"
  | "squash"
  | "iris"
  | "flight"
  | "land"
  | "fading"
  | "handoff"
  | "morph";

export type SplashExitReason = "none" | "skip" | "reduced" | "hard-cap" | "handoff-fallback";

export interface ColdStartSplashProps {
  /** The app has painted and its saved data is loaded. */
  ready: boolean;
  /** Fired once the splash has finished (or immediately on a warm launch). */
  onDone?: () => void;
  /** Keep the splash up indefinitely. Defaults to the `?splash=1` query param. */
  hold?: boolean;
  /** Optional override for fallback crossfade duration (defaults to 200 ms). */
  fadeMs?: number;
  /** First native launch: glide the ring onto the Welcome's ring instead of
   *  opening into Today. */
  handoff?: boolean;
  /** Fired in the commit that removes the splash after a hand-off (or a
   *  crossfade standing in for it), so the Welcome can start its sweep at once. */
  onLanded?: () => void;
  /** Deep-link or notification cold start: 160 ms hold, no squash, 0.75x speed. */
  deepLink?: boolean;
  /** Override iris rendering mode (defaults to `@property` when supported, else SVG `<mask>`). */
  irisMode?: "property" | "svg";
}

/**
 * Runs `run` on the first moment the main thread has had COLD_START_QUIET_FRAMES calm frames in a row (at most
 * COLD_START_QUIET_MAX_EXTRA_MS later). A compositor animation or transition that is started on a frame that then stalls
 * is first presented late and catches up, which reads as a jump; Today finishing its mount is exactly such a stall.
 * Returns a cancel function.
 */
function whenMainThreadCalm(run: () => void): () => void {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    run();
    return () => {};
  }
  let rafId = 0;
  let calm = 0;
  let done = false;
  let last = performance.now();
  const startedAt = last;
  const go = () => {
    if (done) return;
    done = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(capId);
    run();
  };
  const capId = window.setTimeout(go, COLD_START_QUIET_MAX_EXTRA_MS + 100);
  const tick = () => {
    const now = performance.now();
    calm = now - last <= COLD_START_QUIET_FRAME_MS ? calm + 1 : 0;
    last = now;
    if (calm >= COLD_START_QUIET_FRAMES || now - startedAt >= COLD_START_QUIET_MAX_EXTRA_MS) {
      go();
      return;
    }
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);
  return () => {
    done = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(capId);
  };
}

/**
 * Calls `run` at `dueMs` from now, or, if the main thread is not idle then, at the first moment it has had
 * COLD_START_QUIET_FRAMES calm frames in a row (at most COLD_START_QUIET_MAX_EXTRA_MS later). The idle check starts
 * COLD_START_QUIET_LEAD_MS before `dueMs`, so an idle app is not delayed at all. Returns a cancel function.
 */
function runWhenIdle(dueMs: number, run: () => void): () => void {
  const hasFrames = quietGateEnabled && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function";
  if (!hasFrames) {
    const id = window.setTimeout(run, dueMs);
    return () => window.clearTimeout(id);
  }
  let rafId = 0;
  let calm = 0;
  let due = false;
  let done = false;
  let last = 0;
  let dueAt = 0;
  const go = () => {
    if (done) return;
    done = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(leadId);
    window.clearTimeout(dueId);
    window.clearTimeout(capId);
    run();
  };
  const tick = () => {
    const now = performance.now();
    calm = now - last <= COLD_START_QUIET_FRAME_MS ? calm + 1 : 0;
    last = now;
    if (calm >= COLD_START_QUIET_FRAMES && due) {
      go();
      return;
    }
    if (due && now - dueAt >= COLD_START_QUIET_MAX_EXTRA_MS) {
      go();
      return;
    }
    rafId = window.requestAnimationFrame(tick);
  };
  const leadId = window.setTimeout(() => {
    last = performance.now();
    rafId = window.requestAnimationFrame(tick);
  }, Math.max(0, dueMs - COLD_START_QUIET_LEAD_MS));
  const dueId = window.setTimeout(() => {
    due = true;
    dueAt = performance.now();
    if (!rafId) {
      last = dueAt;
      rafId = window.requestAnimationFrame(tick);
    } else if (calm >= COLD_START_QUIET_FRAMES) {
      go();
    }
  }, dueMs);
  const capId = window.setTimeout(go, dueMs + COLD_START_QUIET_MAX_EXTRA_MS + 150);
  return () => {
    done = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(leadId);
    window.clearTimeout(dueId);
    window.clearTimeout(capId);
  };
}

/** The hole bitmap's start scale (its CSS rest scale too): a 20 pt hole on the farthest-corner tile, hidden behind the buddy. */
const HOLE_START_SCALE = 0.04;

export function ColdStartSplash({
  ready,
  onDone,
  hold,
  fadeMs = COLD_START_REDUCED_FADE_MS,
  handoff = false,
  onLanded,
  deepLink: deepLinkProp,
  irisMode: irisModeProp,
}: ColdStartSplashProps) {
  const reduced = useReducedMotion();
  // Read synchronously once so the first web frame matches the native launch frame.
  const [figure] = useState(readSplashFigure);
  const buddy = figure === "mark" ? null : buddyById(figure);
  const buddyArt = figure === "mark" ? null : INLINE_BUDDY_ART[figure];
  const fliesToPerch = splashFliesToPerch(figure);
  const [active] = useState(shouldShowColdStartSplash);
  const [veiled] = useState(() => shouldShowColdStartSplash() && waitsForNativeReveal());
  const [revealed, setRevealed] = useState(!veiled);
  const [deepLink, setDeepLink] = useState(() => deepLinkProp ?? isDeepLinkColdStart());
  const [useCssIris] = useState(() =>
    irisModeProp ? irisModeProp === "property" : true,
  );

  // The hole's five transform animations run as Web Animations that this component starts itself, on a frame boundary and
  // with an explicit start time, so their clock starts on the frame that carries them and not whenever the style happened to
  // resolve. Engines without element.animate (and jsdom) keep the declarative CSS animations (`is-iris-active`).
  const [useWaapiIris] = useState(
    () => useCssIris && typeof document !== "undefined" && typeof document.createElement("div").animate === "function",
  );
  const pinnedIrisRef = useRef<{ stop: () => void } | null>(null);
  const idleCancelRef = useRef<() => void>(() => {});
  const afterIrisRef = useRef<() => void>(() => {});

  // Opening sequence states
  const [phase, setPhase] = useState<SplashPhase>(() => (veiled ? "veiled" : "hold"));
  const [exitReason, setExitReason] = useState<SplashExitReason>("none");
  const [activeFadeMs, setActiveFadeMs] = useState<number>(fadeMs);
  const [irisStarted, setIrisStarted] = useState(false);
  const [irisDone, setIrisDone] = useState(false);
  const [flightStarted, setFlightStarted] = useState(false);
  const [landStarted, setLandStarted] = useState(false);

  // First run with the buddy intro showing: the ring-to-Sprig morph (Web Animations; a plain CSS landing without them).
  const [morph, setMorph] = useState<SprigMorphPlan | null>(null);
  const [morphLanded, setMorphLanded] = useState(false);
  const [useWaapiMorph] = useState(
    () => typeof document !== "undefined" && typeof document.createElement("div").animate === "function",
  );
  const morphActiveRef = useRef(false);
  const trackRef = useRef<SVGGElement>(null);
  const sprigPopRef = useRef<HTMLDivElement>(null);
  const sprigBodyRef = useRef<HTMLDivElement>(null);
  const sprigFaceRef = useRef<HTMLDivElement>(null);
  const sprigLeafRef = useRef<HTMLDivElement>(null);

  // First-launch Welcome handoff states
  const [minElapsed, setMinElapsed] = useState(false);
  const [armed, setArmed] = useState(false);
  const [gone, setGone] = useState(!active);
  const skipRequestedRef = useRef(false);

  const held = hold ?? isColdStartSplashHeld();

  const rootRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<SVGSVGElement>(null);
  const buddyAnchorRef = useRef<HTMLDivElement>(null);
  const irisCircleRef = useRef<SVGCircleElement>(null);
  const irisAnimRef = useRef<Animation | null>(null);
  const seqTimersRef = useRef<number[]>([]);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onLandedRef = useRef(onLanded);
  onLandedRef.current = onLanded;
  const finishedRef = useRef(false);
  // Perf marks only: which path ended the splash.
  const exitPathRef = useRef<string>("unknown");
  const finishVia = useCallback((path: string) => () => {
    if (!finishedRef.current) exitPathRef.current = path;
    finishRef.current();
  }, []);
  const finishRef = useRef<() => void>(() => {});
  const handedOffRef = useRef(false);
  const openingStartedRef = useRef(false);
  // t = 0 is stamped in a layout effect, in the commit that removes `is-awaiting-reveal` (that commit starts the
  // swap), so React's render latency after the reveal event is not counted against the storyboard times. It is
  // never taken from an animation frame: frame callbacks can arrive hundreds of ms late on a busy main thread,
  // and that would stretch the whole opening.
  const revealedAtRef = useRef<number | null>(null);
  const readyAtRef = useRef<number | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth || 402 : 402,
    h: typeof window !== "undefined" ? window.innerHeight || 874 : 874,
  }));

  const schedule = useMemo(() => buildSplashSchedule(figure, { deepLink }), [figure, deepLink]);

  const springStyles = useMemo(() => {
    if (figure === "mark") {
      return {
        flight: splashSpringEasing(0.35, 0.85),
        land: splashSpringEasing(0.3, 0.62),
      };
    }
    const spec = BUDDY_SPLASH_SPECS[figure];
    return {
      flight: splashSpringEasing(spec.flightSpring.response, spec.flightSpring.dampingFraction, {
        noOvershoot: spec.flightNoOvershoot,
      }),
      land: splashSpringEasing(spec.landSpring.response, spec.landSpring.dampingFraction),
    };
  }, [figure]);

  const clearSequenceTimers = useCallback(() => {
    for (const id of seqTimersRef.current) window.clearTimeout(id);
    seqTimersRef.current = [];
    pinnedIrisRef.current?.stop();
    pinnedIrisRef.current = null;
    idleCancelRef.current();
    idleCancelRef.current = () => {};
    if (irisAnimRef.current) {
      try {
        irisAnimRef.current.cancel();
      } catch {
        // ignore
      }
      irisAnimRef.current = null;
    }
  }, []);

  const performMascotHandoffOnce = useCallback(() => {
    if (handedOffRef.current || handoff || !fliesToPerch) return;
    handedOffRef.current = true;
    handOffToMascot({ skipGreeting: true });
  }, [handoff, fliesToPerch]);

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    markSplashEvent("finish");
    markSplashExitReason(exitPathRef.current);
    clearSequenceTimers();
    markColdStartDone();
    document.documentElement.removeAttribute("data-splash-fade");
    document.documentElement.style.removeProperty("--splash-fade-ms");
    releaseSprigCardArt();
    setGone(true);
    onLandedRef.current?.();
    onDoneRef.current?.();
  }, [clearSequenceTimers]);
  finishRef.current = finish;

  // Claim exclusive ownership of the buddy layer on Today while the splash owns
  // the visible buddy; release synchronously in the commit that removes the splash.
  useLayoutEffect(() => {
    if (!active || handoff || !fliesToPerch) return;
    if (!gone) {
      if (!handedOffRef.current) claimSplashBuddy();
    } else {
      performMascotHandoffOnce();
    }
  }, [active, handoff, fliesToPerch, gone, performMascotHandoffOnce]);

  // Always release on unmount (including when parent unmounts in the same commit as finish()).
  useLayoutEffect(() => {
    return () => {
      clearSequenceTimers();
      document.documentElement.removeAttribute("data-splash-fade");
      document.documentElement.style.removeProperty("--splash-fade-ms");
      releaseSprigCardArt();
      if (finishedRef.current) {
        performMascotHandoffOnce();
      } else {
        releaseSplashBuddy();
      }
    };
  }, [clearSequenceTimers, performMascotHandoffOnce]);

  // Keep prop deepLink in sync if passed dynamically.
  useEffect(() => {
    if (deepLinkProp !== undefined) setDeepLink(deepLinkProp);
  }, [deepLinkProp]);

  // Listen for deep-link arrival while still in veiled/hold so it compresses the splash.
  useEffect(() => {
    if (!active || handoff || deepLink) return;
    const onDeepLink = () => {
      if (!openingStartedRef.current) setDeepLink(true);
    };
    window.addEventListener("mike:deep-link", onDeepLink);
    return () => window.removeEventListener("mike:deep-link", onDeepLink);
  }, [active, handoff, deepLink]);

  // Warm launch: nothing to show.
  useEffect(() => {
    if (!active) {
      onLandedRef.current?.();
      onDoneRef.current?.();
    }
  }, [active]);

  // Native launch veil handshake (unchanged: mikeFirstPaint "splash" -> mike:launch-reveal).
  useEffect(() => {
    if (!active || revealed) return;
    markSplashEvent("mounted");
    const reveal = () => {
      markSplashEvent("reveal-event");
      if (isDeepLinkColdStart()) setDeepLink(true);
      setRevealed(true);
      setPhase((prev) => (prev === "veiled" ? "hold" : prev));
    };
    window.addEventListener(LAUNCH_REVEAL_EVENT, reveal);
    const stopAnnouncing = announceSplashPainted();
    const fallback = window.setTimeout(reveal, COLD_START_REVEAL_FALLBACK_MS);
    if (launchAlreadyRevealed()) reveal();
    return () => {
      window.removeEventListener(LAUNCH_REVEAL_EVENT, reveal);
      stopAnnouncing();
      window.clearTimeout(fallback);
    };
  }, [active, revealed]);

  useLayoutEffect(() => {
    if (active && revealed && revealedAtRef.current === null) {
      revealedAtRef.current = Date.now();
      markSplashEvent("reveal-start");
    }
  }, [active, revealed]);

  // Stamp the exact elapsed ms from t = 0 when `ready` first becomes true (0 when it was ready before t = 0).
  useEffect(() => {
    if (!active || !revealed || !ready) return;
    if (readyAtRef.current === null) {
      const origin = revealedAtRef.current ?? Date.now();
      readyAtRef.current = Math.max(0, Date.now() - origin);
    }
  }, [active, revealed, ready]);

  // Start a plain opacity crossfade (skip 160 ms, Reduce Motion 200 ms, hard cap 200 ms).
  const startCrossfade = useCallback(
    (reason: SplashExitReason, durationMs: number) => {
      if (finishedRef.current) return;
      clearSequenceTimers();
      openingStartedRef.current = true;
      // Release Today's P0 buddy immediately so it is seated in its slot as Today fades in.
      performMascotHandoffOnce();
      // A morph cut short (Reduce Motion turned on mid-way): the intro's own Sprig shows again, preselected, as it fades in.
      if (morphActiveRef.current) {
        morphActiveRef.current = false;
        releaseSprigCardArt();
        preselectBuddy("sprig");
      }
      // Today's buddy fades in over the same window the splash (and its flying buddy) fades out, so the
      // skip and Reduce Motion exits are a crossfade and the buddy does not pop into its slot.
      const html = document.documentElement;
      html.style.setProperty("--splash-fade-ms", `${durationMs}ms`);
      html.setAttribute("data-splash-fade", "true");
      setExitReason(reason);
      setActiveFadeMs(durationMs);
      setPhase("fading");
      const id = window.setTimeout(finishVia("crossfade:" + reason), durationMs);
      seqTimersRef.current.push(id);
    },
    [clearSequenceTimers, finish, finishVia, performMascotHandoffOnce],
  );

  // Trigger the SVG <mask> <circle> WAAPI fallback when @property is unavailable.
  const animateSvgIris = useCallback(
    (endRadiusPx: number, durationMs: number, easing: string) => {
      const circle = irisCircleRef.current;
      if (!circle) return;
      if (typeof circle.animate === "function") {
        try {
          const anim = circle.animate([{ r: "0px" }, { r: `${endRadiusPx}px` }], {
            duration: durationMs,
            easing,
            fill: "forwards",
          });
          irisAnimRef.current = anim;
          return;
        } catch {
          // Fall through to attribute fallback if engine lacks CSS `r` animation.
        }
      }
      circle.setAttribute("r", String(endRadiusPx));
    },
    [],
  );

  // Starts the iris hole on its own clock. The five animations are created paused at 0 (so nothing of them is left to set up),
  // and on the next animation frame they are started with an explicit start time: that frame's time plus the pipeline's
  // latency (COLD_START_IRIS_PRESENT_LATENCY_MS). A frame is on screen about two refreshes after the callback that set it up,
  // and an animation whose clock started at the callback is already that far along in its first presented frame, which is
  // the "hole already open" first frame; started in the future, the first frame that shows it is at 0. `afterStart` runs one frame later and carries everything else that changes at the
  // iris beat (ring, wordmark and buddy exits), so the first frame the hole is on screen is not also the heaviest commit of the
  // opening.
  const startPinnedIris = useCallback(
    (endRadiusPx: number, durationMs: number, easing: string, afterStart: () => void): boolean => {
      const backdrop = rootRef.current?.querySelector<HTMLElement>(".cold-start-splash__backdrop");
      if (!backdrop || typeof window.requestAnimationFrame !== "function") return false;
      const R = endRadiusPx;
      const r0 = HOLE_START_SCALE * R; // the hole's radius when the iris starts: the panels start there and move out with the bitmap's edge
      const defs: Array<[string, string, string]> = [
        [".cold-start-splash__veil--left", `translate3d(${0.5 - r0}px, 0, 0)`, `translate3d(${0.5 - R}px, 0, 0)`],
        [".cold-start-splash__veil--right", `translate3d(${r0 - 0.5}px, 0, 0)`, `translate3d(${R - 0.5}px, 0, 0)`],
        [".cold-start-splash__veil--top", `translate3d(0, ${0.5 - r0}px, 0)`, `translate3d(0, ${0.5 - R}px, 0)`],
        [".cold-start-splash__veil--bottom", `translate3d(0, ${r0 - 0.5}px, 0)`, `translate3d(0, ${R - 0.5}px, 0)`],
        [".cold-start-splash__hole--light", `scale(${HOLE_START_SCALE}) translateZ(0)`, "scale(1) translateZ(0)"],
        [".cold-start-splash__hole--dark", `scale(${HOLE_START_SCALE}) translateZ(0)`, "scale(1) translateZ(0)"],
      ];
      const anims: Animation[] = [];
      try {
        for (const [sel, from, to] of defs) {
          const el = backdrop.querySelector<HTMLElement>(sel);
          if (!el) continue;
          const a = el.animate([{ transform: from }, { transform: to }], { duration: durationMs, easing, fill: "both" });
          a.pause();
          a.currentTime = 0;
          anims.push(a);
        }
      } catch {
        anims.forEach((a) => a.cancel());
        return false;
      }
      if (anims.length === 0) return false;
      let stopped = false;
      let rafA = 0;
      let rafB = 0;
      let rafC = 0;
      const timelineNow = () => (document.timeline?.currentTime as number | null | undefined) ?? performance.now();
      // The first part of the ramp is hidden behind the ring and buddy (about 105 pt of the 516 pt, which the ramp reaches after 20% of its duration for the linear buddies and 30% for Sprig). While it runs, a frame
      // that arrives late (a long commit or a stalled main thread) is not allowed to eat the hole's clock: the start time is
      // moved on by the stall, so the hole is still at 0 when it first shows instead of having caught up with the wall clock.
      const hiddenMs = durationMs * (easing === "linear" ? 0.24 : 0.32);
      rafA = window.requestAnimationFrame((ts) => {
        if (stopped) return;
        let startAt = timelineNow() + COLD_START_IRIS_PRESENT_LATENCY_MS;
        for (const a of anims) {
          a.currentTime = 0;
          a.play();
          try {
            a.startTime = startAt;
          } catch {
            // the animation keeps the start time it was given by play()
          }
        }
        let last = performance.now();
        const watch = () => {
          if (stopped) return;
          const now = performance.now();
          const delta = now - last;
          last = now;
          if (delta > COLD_START_QUIET_FRAME_MS + 2) {
            startAt += delta - 17;
            for (const a of anims) {
              try {
                a.startTime = startAt;
              } catch {
                // ignore
              }
            }
          }
          if (timelineNow() - startAt < hiddenMs) rafC = window.requestAnimationFrame(watch);
        };
        rafB = window.requestAnimationFrame(() => {
          if (stopped) return;
          afterStart();
          watch();
        });
        void ts;
      });
      void Promise.all(anims.map((a) => a.finished))
        .then(() => {
          if (!stopped) setIrisDone(true);
        })
        .catch(() => {});
      pinnedIrisRef.current = {
        stop: () => {
          stopped = true;
          window.cancelAnimationFrame(rafA);
          window.cancelAnimationFrame(rafB);
          window.cancelAnimationFrame(rafC);
          for (const a of anims) {
            try {
              a.cancel();
            } catch {
              // ignore
            }
          }
        },
      };
      return true;
    },
    [],
  );

  // Returning launch: start Beats 2 -> 3 -> 4 -> 5.
  const startOpeningSequence = useCallback(() => {
    if (openingStartedRef.current || finishedRef.current) return;
    openingStartedRef.current = true;

    const vw = typeof window !== "undefined" ? window.innerWidth || 402 : 402;
    const vh = typeof window !== "undefined" ? window.innerHeight || 874 : 874;
    setViewport({ w: vw, h: vh });
    const irisEndPx = computeIrisEndRadiusPx(vw, vh);

    const rootEl = rootRef.current;
    if (rootEl) {
      // The CSS iris is five transform animations (see the backdrop rules): the hole radius ends at --iris-end, centred on the ring.
      rootEl.style.setProperty("--iris-end", `${irisEndPx}px`);
      rootEl.style.setProperty("--iris-r0", `${HOLE_START_SCALE * irisEndPx}px`);
      rootEl.style.setProperty("--iris-cx", `${vw / 2}px`);
      rootEl.style.setProperty("--iris-cy", `${vh / 2 - 27}px`);
      rootEl.style.setProperty("--splash-squash-ms", `${schedule.squashMs}ms`);
      rootEl.style.setProperty("--splash-iris-ms", `${schedule.irisMs}ms`);
      rootEl.style.setProperty("--splash-iris-ease", schedule.irisEase);
      rootEl.style.setProperty("--splash-ring-exit-ms", `${schedule.ringExitMs}ms`);
      rootEl.style.setProperty("--splash-wordmark-exit-ms", `${schedule.wordmarkExitMs}ms`);
      rootEl.style.setProperty("--splash-land-down-ms", `${schedule.landSquashMs}ms`);
      rootEl.style.setProperty("--splash-land-up-ms", `${schedule.landReboundMs}ms`);
      rootEl.style.setProperty("--splash-spring-land", springStyles.land);
    }

    const runIris = () => {
      if (finishedRef.current) return;
      afterIrisRef.current();
      const begin = () => {
        setPhase("iris");
        setIrisStarted(true);
      };
      if (useWaapiIris && startPinnedIris(irisEndPx, schedule.irisMs, schedule.irisEase, () => !finishedRef.current && begin())) {
        // done is set when the animations finish; this timer is only a backstop if they never report
        const doneId = window.setTimeout(() => setIrisDone(true), schedule.irisMs + 1500);
        seqTimersRef.current.push(doneId);
        return;
      }
      begin();
      if (!useCssIris) {
        animateSvgIris(irisEndPx, schedule.irisMs, schedule.irisEase);
      }
      const doneId = window.setTimeout(() => setIrisDone(true), schedule.irisMs);
      seqTimersRef.current.push(doneId);
    };

    // Beat 4 (flight) -> Beat 5 (land). No buddy art travels over Today: the buddy leaves in place with the ring
    // (CSS, from the iris start), and at the storyboard's landing beat the mascot takes over in the header and fades
    // in, so the splash ends on the buddy settled in the header and nothing roams over Today in between.
    // These beats are timed from the iris actually starting (`afterIris`), so an iris held back by a busy main thread
    // takes the landing with it instead of the buddy landing before the hole has opened.
    // With the pinned (Web Animations) iris the beat's callback runs one frame early: the hole starts on the next animation
    // frame and the phase label one frame after that, so the label (what the storyboard checks measure) is on the beat.
    const irisPrepMs = useWaapiIris ? COLD_START_IRIS_PREP_MS : 0;
    afterIrisRef.current = () => {
      const sinceIris = (offsetMs: number) => Math.max(0, offsetMs - schedule.irisOffsetMs + irisPrepMs);
      if (fliesToPerch && schedule.flightOffsetMs !== null && schedule.landOffsetMs !== null) {
        const flightId = window.setTimeout(() => {
          if (finishedRef.current) return;
          setPhase("flight");
          setFlightStarted(true);
        }, sinceIris(schedule.flightOffsetMs));
        seqTimersRef.current.push(flightId);

        const landId = window.setTimeout(() => {
          if (finishedRef.current) return;
          setPhase("land");
          setLandStarted(true);
          const html = document.documentElement;
          html.style.setProperty("--splash-fade-ms", `${Math.max(schedule.landMs, 120)}ms`);
          html.setAttribute("data-splash-fade", "true");
          performMascotHandoffOnce();
        }, sinceIris(schedule.landOffsetMs));
        seqTimersRef.current.push(landId);

        const endId = window.setTimeout(
          finishVia("opening-land"),
          sinceIris(Math.max(schedule.landOffsetMs + schedule.landMs, schedule.irisOffsetMs + schedule.irisMs)),
        );
        seqTimersRef.current.push(endId);
      } else {
        // Returning user with buddy turned off in Settings (`figure === "mark"`):
        // iris opens, M fades out cleanly, no perch flight.
        const endId = window.setTimeout(finishVia("opening-mark"), sinceIris(schedule.openSequenceMs));
        seqTimersRef.current.push(endId);
      }
    };

    // Beat 2 (squash) -> Beat 3 (iris)
    if (schedule.squashMs > 0) {
      setPhase("squash");
      // The iris must not start while Today is still loading: idle gate at the iris beat itself (a squash after the hold),
      // checked from 110 ms before it, so a quiet app starts it on the exact time and a busy one waits (at most 400 ms).
      idleCancelRef.current = runWhenIdle(Math.max(0, schedule.irisOffsetMs - irisPrepMs), runIris);
    } else {
      runIris();
    }

  }, [animateSvgIris, finish, fliesToPerch, schedule, springStyles, useCssIris]);

  // Returning launch hold controller: early ready, nominal hold, max wait 1.2 s, hard cap 2.5 s.
  useEffect(() => {
    if (!active || !revealed || held || handoff || openingStartedRef.current || finishedRef.current) {
      return;
    }

    const origin = revealedAtRef.current ?? Date.now();
    const elapsed = Math.max(0, Date.now() - origin);

    const openNow = () => {
      if (openingStartedRef.current || finishedRef.current) return;
      if (reduced) {
        startCrossfade("reduced", COLD_START_REDUCED_FADE_MS);
      } else {
        startOpeningSequence();
      }
    };

    if (ready) {
      const readyAt = readyAtRef.current ?? elapsed;
      const targetAt = computeHoldEndMs({
        nominalHoldMs: schedule.nominalHoldMs,
        readyAtMs: readyAt,
        reduced,
        deepLink,
      });

      // The iris must not start while Today is still loading (a stalled frame at its start, or a stalled commit, makes the hole
      // jump ahead). It starts on the hold's exact end when the main thread is idle by then, and as soon as it is idle otherwise.
      const wait = Math.max(0, targetAt - elapsed);
      if (reduced || schedule.squashMs > 0) {
        // (the idle gate then runs at the iris beat itself, a squash later: see startOpeningSequence)
        const id = window.setTimeout(openNow, wait);
        return () => window.clearTimeout(id);
      }
      return runWhenIdle(wait, openNow);
    }

    // Today is not ready: the splash stays idle on its hold (nothing starts, the iris least of all) until it is, or until
    // the hard cap, when it crossfades cleanly.
    const hardCapWait = Math.max(0, COLD_START_HARD_CAP_MS - elapsed);
    const hardCapId = window.setTimeout(() => {
      if (!openingStartedRef.current && !finishedRef.current) {
        startCrossfade(reduced ? "reduced" : "hard-cap", COLD_START_REDUCED_FADE_MS);
      }
    }, hardCapWait);
    return () => {
      window.clearTimeout(hardCapId);
    };
  }, [active, revealed, ready, held, handoff, reduced, deepLink, schedule.nominalHoldMs, startCrossfade, startOpeningSequence]);

  // Reduce Motion turned on live mid-flight (or mid-handoff): finish with a 200 ms crossfade.
  useEffect(() => {
    if (!reduced || finishedRef.current) return;
    if (phase === "squash" || phase === "iris" || phase === "flight" || phase === "land" || phase === "handoff" || phase === "morph") {
      startCrossfade("reduced", COLD_START_REDUCED_FADE_MS);
    }
  }, [reduced, phase, startCrossfade]);

  // ---- First native launch (`handoff === true`): existing Welcome ring glide ----

  const handoffHoldMs = handoff ? (veiled ? NATIVE_VEIL_DISSOLVE_MS : 0) : 0;

  useEffect(() => {
    if (!active || !revealed || !handoff) return;
    if (handoffHoldMs <= 0) {
      markSplashEvent("reveal-end");
      setMinElapsed(true);
      return;
    }
    const id = window.setTimeout(() => {
      markSplashEvent("reveal-end");
      setMinElapsed(true);
    }, handoffHoldMs);
    return () => window.clearTimeout(id);
  }, [active, revealed, handoff, handoffHoldMs]);

  useEffect(() => {
    if (!active || !handoff || !minElapsed || !ready || held) return;
    markSplashEvent("armed");
    setArmed(true);
  }, [active, handoff, minElapsed, ready, held]);

  useLayoutEffect(() => {
    if (!handoff || !armed || phase === "handoff" || phase === "fading" || phase === "morph") return;
    let timer = 0;
    const startedAt = Date.now();
    const look = () => {
      markSplashDetail("first-look", welcomeRingDiag);
      const ring = ringRef.current;
      // True first run: the buddy intro has replaced the Welcome. The ring becomes Sprig on his card.
      const sprig = ring && introReplacedWelcome() ? sprigCardTarget() : null;
      if (sprig && ring) {
        const layers = sprigArtLayers()[sprig.theme];
        if (reduced || !layers) {
          // Reduce Motion (or art this build cannot split): the plain crossfade, onto Sprig already picked.
          markSplashEvent("intro-up");
          setArmed(false);
          preselectBuddy("sprig");
          startCrossfade(reduced ? "reduced" : "handoff-fallback", reduced ? COLD_START_REDUCED_FADE_MS : fadeMs);
          return;
        }
        markSplashEvent("sprig-found");
        const from = ring.getBoundingClientRect();
        // He lands at his selected size: the preselect that follows must not pop his art a second time.
        const s = sprig.still ? 1 : SELECTED_ART_SCALE;
        const cx = sprig.art.left + sprig.art.width / 2;
        const cy = sprig.art.top + sprig.art.height / 2;
        const box = {
          left: cx + (sprig.img.left - cx) * s,
          top: cy + (sprig.img.top - cy) * s,
          width: sprig.img.width * s,
          height: sprig.img.height * s,
        };
        const body = sprigBodyOnArt(box);
        const ringX = from.left + from.width / 2;
        const ringY = from.top + from.height / 2;
        const trackOpacity = Number.parseFloat(getComputedStyle(ring).getPropertyValue("--cold-start-track-opacity"));
        // Straight-line landing for engines without Web Animations (the arc needs them).
        const style = ring.style;
        style.setProperty("--cold-start-dx", `${body.x - ringX}px`);
        style.setProperty("--cold-start-dy", `${body.y - ringY}px`);
        style.setProperty("--cold-start-scale", "0.3");
        morphActiveRef.current = true;
        setArmed(false);
        setMorph({
          geometry: {
            ringX,
            ringY,
            ringBox: from.width,
            bodyX: body.x,
            bodyY: body.y,
            bodyW: body.w,
            trackOpacity: Number.isFinite(trackOpacity) ? Math.min(1, Math.max(0, trackOpacity)) : 1,
          },
          box,
          layers,
        });
        setPhase("morph");
        return;
      }
      // The "What's in your meal?" welcome has no ring to land on: the ring cross-fades into it (a 160 ms fade under Reduce Motion).
      if (ring && inspicadoWelcomeUp()) {
        markSplashEvent("welcome-up");
        setArmed(false);
        startCrossfade(reduced ? "reduced" : "handoff-fallback", reduced ? COLD_START_REDUCED_FADE_MS : fadeMs);
        return;
      }
      const target = welcomeRingTarget();
      if (target && ring && reduced) {
        setArmed(false);
        startCrossfade("reduced", COLD_START_REDUCED_FADE_MS);
        return;
      }
      if (target && ring) {
        markSplashEvent("target-found");
        const from = ring.getBoundingClientRect();
        const style = ring.style;
        style.setProperty("--cold-start-dx", `${target.left + target.width / 2 - (from.left + from.width / 2)}px`);
        style.setProperty("--cold-start-dy", `${target.top + target.height / 2 - (from.top + from.height / 2)}px`);
        style.setProperty("--cold-start-scale", String(target.width / from.width));
        setPhase("handoff");
        return;
      }
      // No Welcome ring to land on: the intro has taken its place, or the wait ran out. Either way the existing fallback
      // crossfade runs now; waiting longer cannot make a ring appear.
      const introUp = introReplacedWelcome();
      if (introUp || Date.now() - startedAt >= HANDOFF_TARGET_WAIT_MS) {
        markSplashEvent(introUp ? "intro-up" : "target-wait-timeout");
        markSplashDetail("at-timeout", welcomeRingDiag);
        setArmed(false);
        startCrossfade("handoff-fallback", fadeMs);
        return;
      }
      timer = window.setTimeout(look, 16);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [handoff, armed, phase, reduced, fadeMs, startCrossfade]);

  useEffect(() => {
    if (phase !== "handoff") return;
    markSplashEvent("handoff-start");
    const id = window.setTimeout(finishVia("handoff-timer"), HANDOFF_RING_MS + HANDOFF_LAND_SLACK_MS);
    return () => window.clearTimeout(id);
  }, [phase, finishVia]);

  // The morph: every layer runs on one clock from this commit (t = 240 ms after reveal), so nothing drifts apart. At the
  // end (1080 ms) the card art takes over in the commit that removes the splash, Sprig is preselected, and his limbs fade in.
  useLayoutEffect(() => {
    if (phase !== "morph" || !morph) return;
    markSplashEvent("morph-start");
    setSprigMorphAttr("owned");
    const land = () => {
      if (finishedRef.current || !morphActiveRef.current) return;
      morphActiveRef.current = false;
      fadeInSprigLimbs();
      preselectBuddy("sprig");
      finishVia("morph-land")();
    };
    if (useWaapiMorph) {
      const tracks = buildSprigMorphTracks({ ...morph.geometry });
      const run = (el: Element | null, track: MorphTrack | null): Animation | null => {
        if (!el || !track) return null;
        try {
          return el.animate(track.keyframes, { duration: track.duration, delay: track.delay, fill: "both", easing: "linear" });
        } catch {
          return null;
        }
      };
      run(ringRef.current, tracks.ring);
      run(trackRef.current, tracks.track);
      run(sprigBodyRef.current, tracks.body);
      run(sprigFaceRef.current, tracks.face);
      run(sprigLeafRef.current, tracks.leaf);
      run(sprigPopRef.current, tracks.sprig)?.finished.then(land, () => {});
    } else {
      const id = window.setTimeout(() => setMorphLanded(true), SPRIG_MORPH_GLIDE_MS);
      seqTimersRef.current.push(id);
    }
    // The landing's own clock is the pop's end; this is the backstop (and the clock without Web Animations).
    const endId = window.setTimeout(land, SPRIG_MORPH_TOTAL_MS + (useWaapiMorph ? SPRIG_MORPH_TIGHTEN_MS : 0));
    seqTimersRef.current.push(endId);
  }, [phase, morph, useWaapiMorph, finishVia]);

  // Tap to skip: swallow the tap on the splash canvas and jump to a 160 ms crossfade. A tap that arrives
  // before the swap has painted is remembered and skips the moment it does; pointer-down, pointer-up and
  // click all count, so a tap is never lost to whichever event the platform delivers.
  const requestSkip = () => {
    if (handoff || held || phase === "fading" || finishedRef.current) return;
    // Not yet revealed, or Today is not mounted yet: remember the tap. The crossfade then starts the moment there is a
    // Today under the splash to fade to (a fade to an empty screen followed by Today popping in is a cut, not a fade).
    if (!revealed || !ready) {
      skipRequestedRef.current = true;
      return;
    }
    startCrossfade("skip", COLD_START_SKIP_FADE_MS);
  };

  // A tap that was waiting for the swap or for Today to mount: the crossfade starts on the first calm frames after that (Today
  // finishing its mount stalls the main thread, and a transition started on a stalled frame is first presented half way).
  const skipGateRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!skipRequestedRef.current || !active || !revealed || !ready || handoff || held || finishedRef.current) return;
    skipRequestedRef.current = false;
    skipGateRef.current = whenMainThreadCalm(() => {
      if (!finishedRef.current) startCrossfade("skip", COLD_START_SKIP_FADE_MS); // a tap wins over whatever beat is playing
    });
  }, [active, revealed, ready, handoff, held, startCrossfade]);
  useEffect(() => () => skipGateRef.current(), []);

  // QA hooks (seeded localStorage keys, absent in normal use). `mike:qa:iris-probe` = "1": a ring pattern sits directly under the
  // splash, so the hole's size is measurable frame by frame in a screen recording (Today's own content is mostly blank canvas).
  // `mike:qa:iris-probe` or `mike:qa:splash-beacon` = "1": a small square in the top-left corner whose colour is the splash phase,
  // so a recording carries the JS clock (it is painted over in the published clips).
  useEffect(() => {
    if (!active) return;
    let probeOn = false;
    let beaconOn = false;
    let frameLogOn = false;
    try {
      probeOn = window.localStorage.getItem("mike:qa:iris-probe") === "1";
      beaconOn = probeOn || window.localStorage.getItem("mike:qa:splash-beacon") === "1";
      frameLogOn = window.localStorage.getItem("mike:qa:frame-log") === "1";
    } catch {
      return;
    }
    if (!beaconOn && !frameLogOn) return;
    const cleanups: Array<() => void> = [];
    if (frameLogOn) {
      // `mike:qa:frame-log` = "1": the main thread's view of the splash, written to localStorage `qa:framelog` when it unmounts:
      // every animation frame (time, gap since the previous, the hole animation's currentTime), every stretch of 25 ms or more in which
      // a 5 ms timer did not run (main-thread blocks, with their start and length) and every phase change.
      const t0 = performance.now();
      const events: Array<Array<string | number>> = [];
      let last = t0;
      let lastTick = t0;
      let rafId = 0;
      const frame = () => {
        const n = performance.now();
        const a = document.querySelector(".cold-start-splash__hole")?.getAnimations?.()[0];
        events.push(["f", Math.round((n - t0) * 10) / 10, Math.round((n - last) * 10) / 10, a ? Math.round(Number(a.currentTime)) : -1]);
        last = n;
        rafId = window.requestAnimationFrame(frame);
      };
      rafId = window.requestAnimationFrame(frame);
      const tick = window.setInterval(() => {
        const n = performance.now();
        if (n - lastTick > 25) events.push(["block", Math.round((lastTick - t0) * 10) / 10, Math.round((n - lastTick) * 10) / 10]);
        lastTick = n;
      }, 5);
      let lastPhase = "";
      const mark = () => {
        const ph = document.querySelector('[data-testid="cold-start-splash"]')?.getAttribute("data-phase") ?? "";
        if (ph !== lastPhase) {
          lastPhase = ph;
          events.push(["phase", Math.round((performance.now() - t0) * 10) / 10, ph]);
        }
      };
      const mo = new MutationObserver(mark);
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
      mark();
      cleanups.push(() => {
        window.cancelAnimationFrame(rafId);
        window.clearInterval(tick);
        mo.disconnect();
        try {
          window.localStorage.setItem("qa:framelog", JSON.stringify({ t0Epoch: Date.now() - (performance.now() - t0), events }));
        } catch {
          // ignore
        }
      });
    }
    // `mike:qa:stall-ms` = "100" and `mike:qa:stall-at-ms` = "120": a controlled experiment, the main thread is blocked for 100 ms
    // 120 ms after the iris phase begins, to see whether the hole keeps opening while the main thread is blocked.
    let stallMs = 0;
    let stallAt = 0;
    try {
      stallMs = Number(window.localStorage.getItem("mike:qa:stall-ms")) || 0;
      stallAt = Number(window.localStorage.getItem("mike:qa:stall-at-ms")) || 0;
    } catch {
      // ignore
    }
    if (stallMs > 0) {
      let armed = true;
      const stallObserver = new MutationObserver(() => {
        const ph = document.querySelector('[data-testid="cold-start-splash"]')?.getAttribute("data-phase");
        if (armed && ph === "iris") {
          armed = false;
          window.setTimeout(() => {
            const end = performance.now() + stallMs;
            while (performance.now() < end) {
              // busy
            }
          }, stallAt);
        }
      });
      stallObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
      cleanups.push(() => stallObserver.disconnect());
    }
    if (!beaconOn) return () => cleanups.forEach((c) => c());
    if (probeOn) {
      const probe = document.createElement("div");
      probe.setAttribute("data-testid", "splash-qa-probe");
      probe.style.cssText =
        "position:fixed;inset:0;z-index:2147482999;pointer-events:none;background:repeating-radial-gradient(circle at 50% calc(50% - 27px),#000 0 4px,#fff 4px 8px)";
      document.body.appendChild(probe);
      cleanups.push(() => probe.remove());
    }
    const colours: Record<string, string> = {
      veiled: "#ffffff", hold: "#ff0000", squash: "#00ff00", iris: "#0000ff", flight: "#ff00ff", land: "#ffff00", fading: "#00ffff", handoff: "#ff8000", morph: "#8000ff",
    };
    const beacon = document.createElement("div");
    beacon.setAttribute("data-testid", "splash-qa-beacon");
    beacon.style.cssText = "position:fixed;left:6px;top:64px;width:14px;height:14px;z-index:2147483600;pointer-events:none;background:#808080";
    document.body.appendChild(beacon);
    const paint = () => {
      const ph = document.querySelector('[data-testid="cold-start-splash"]')?.getAttribute("data-phase") ?? "veiled";
      beacon.style.background = colours[ph] ?? "#808080";
    };
    const mo = new MutationObserver(paint);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
    paint();
    cleanups.push(() => {
      mo.disconnect();
      beacon.remove();
    });
    return () => cleanups.forEach((c) => c());
  }, [active]);

  // QA hook for the simulator, where an XCUITest tap waits for the app to be idle and so can never land during the
  // animated splash: a seeded localStorage key fires a synthetic pointerdown on the splash that many ms after t = 0.
  // It goes through the same React handler a finger does. Absent in normal use.
  useEffect(() => {
    if (!active || !revealed || handoff) return;
    let afterMs = Number.NaN;
    try {
      afterMs = Number(window.localStorage.getItem("mike:qa:splash-tap-after-ms"));
    } catch {
      return;
    }
    if (!Number.isFinite(afterMs) || afterMs <= 0) return;
    const id = window.setTimeout(() => {
      rootRef.current?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch" }));
    }, afterMs);
    return () => window.clearTimeout(id);
  }, [active, revealed, handoff]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (handoff || held || phase === "fading" || finishedRef.current) return;
    event.preventDefault();
    requestSkip();
  };

  const swallowPointerEvent = (event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (phase === "fading" && exitReason === "skip") {
      event.preventDefault();
      return;
    }
    requestSkip();
  };

  if (gone) return null;

  const isFading = phase === "fading";
  const isSkipping = isFading && exitReason === "skip";
  const isHanding = phase === "handoff";
  const isMorph = phase === "morph" && morph !== null;
  const hasBuddy = buddy !== null && !handoff;
  const isMarkExit = !hasBuddy && !handoff && irisStarted;

  const rootClassName = [
    "cold-start-splash",
    hasBuddy ? "has-buddy" : "",
    isFading ? "is-fading" : "",
    isSkipping ? "is-skipping" : "",
    isHanding ? "is-handoff" : "",
    isMorph ? "is-morph" : "",
    isMorph && useWaapiMorph ? "is-morph-waapi" : "",
    isMorph && morphLanded ? "is-morph-landed" : "",
    reduced ? "is-still" : "",
    revealed ? "" : "is-awaiting-reveal",
    deepLink ? "is-deep-link" : "",
    irisStarted && !isFading ? "is-iris-started" : "",
    flightStarted && !isFading ? "is-flight-started" : "",
    landStarted && !isFading ? "is-land-started" : "",
    isMarkExit && !isFading ? "is-mark-exit" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const rootStyle = {
    transitionDuration: `${activeFadeMs}ms`,
    "--cold-start-fade-ms": `${activeFadeMs}ms`,
  } as CSSProperties;

  return (
    <div
      ref={rootRef}
      className={rootClassName}
      data-testid="cold-start-splash"
      data-phase={phase}
      data-figure={figure}
      data-flies-to-perch={fliesToPerch ? "true" : "false"}
      data-motion={reduced ? "still" : "animated"}
      data-launch={handoff ? "first" : deepLink ? "deep-link" : "cold"}
      data-exit={exitReason}
      data-iris-mode={useCssIris ? "property" : "svg"}
      data-iris-engine={useWaapiIris ? "waapi" : "css"}
      style={rootStyle}
      role="img"
      aria-label="Mike is opening"
      onPointerDown={handlePointerDown}
      onPointerUp={swallowPointerEvent}
      onClick={swallowPointerEvent}
    >
      {/* Layer 4 (below ring/wordmark/buddy): solid v7 ground with circular iris opening */}
      <div
        className={`cold-start-splash__backdrop${useCssIris ? " is-iris-css" : " is-iris-svg"}${irisStarted && !isFading && !useWaapiIris ? " is-iris-active" : ""}${irisDone && !isFading ? " is-iris-done" : ""}`}
        data-testid="cold-start-backdrop"
        aria-hidden="true"
      >
        {useCssIris ? (
          <>
            <div className="cold-start-splash__veil cold-start-splash__veil--left" data-testid="cold-start-veil-left" />
            <div className="cold-start-splash__veil cold-start-splash__veil--right" data-testid="cold-start-veil-right" />
            <div className="cold-start-splash__veil cold-start-splash__veil--top" data-testid="cold-start-veil-top" />
            <div className="cold-start-splash__veil cold-start-splash__veil--bottom" data-testid="cold-start-veil-bottom" />
            <img className="cold-start-splash__hole cold-start-splash__hole--light" data-testid="cold-start-hole" src={holeLightInline} alt="" decoding="sync" draggable={false} />
            <img className="cold-start-splash__hole cold-start-splash__hole--dark" data-testid="cold-start-hole-dark" src={holeDarkInline} alt="" decoding="sync" draggable={false} />
          </>
        ) : (
          <svg
            className="cold-start-splash__iris-svg"
            data-testid="cold-start-iris-svg"
            viewBox={`0 0 ${viewport.w} ${viewport.h}`}
            preserveAspectRatio="none"
            focusable="false"
          >
            <defs>
              <mask id="cold-start-iris-mask" maskUnits="userSpaceOnUse">
                <rect x="0" y="0" width={viewport.w} height={viewport.h} fill="#FFFFFF" />
                <circle
                  ref={irisCircleRef}
                  data-testid="cold-start-iris-circle"
                  cx={viewport.w / 2}
                  cy={viewport.h / 2 - 27}
                  r="0"
                  fill="#000000"
                />
              </mask>
            </defs>
            <rect
              className="cold-start-splash__iris-fill"
              x="0"
              y="0"
              width={viewport.w}
              height={viewport.h}
              mask="url(#cold-start-iris-mask)"
            />
          </svg>
        )}
      </div>

      {/* Layer 3: 28-segment ring (opening edge), original M, and Satoshi 700 wordmark */}
      <div className="cold-start-splash__stack" aria-hidden="true">
        <div className="cold-start-splash__figure">
          <svg
            ref={ringRef}
            className="cold-start-splash__ring"
            data-testid="cold-start-ring"
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            focusable="false"
            onTransitionEnd={(event) => {
              if (isHanding && event.target === event.currentTarget && event.propertyName === "transform") finishVia("handoff-transitionend")();
            }}
          >
            <g ref={trackRef} className="cold-start-splash__track">
              {WELCOME_RING_SEGMENT_PATHS.map((d, index) => (
                <path key={index} className="cold-start-splash__seg" d={d} />
              ))}
            </g>
            {reduced ? null : (
              <g className="cold-start-splash__head" data-testid="cold-start-head">
                <defs>
                  <filter id="cold-start-head-glow-blur" filterUnits="userSpaceOnUse" x="-40" y="-40" width="254" height="254">
                    <feGaussianBlur stdDeviation={WELCOME_HEAD_GLOW_BLUR} />
                  </filter>
                </defs>
                <g className="cold-start-splash__head-turn" style={{ animationDuration: `${COLD_START_HEAD_TURN_MS}ms` }}>
                  <path
                    className="cold-start-splash__head-glow"
                    d={WELCOME_HEAD_GLOW_PATH}
                    filter="url(#cold-start-head-glow-blur)"
                    style={{ opacity: WELCOME_HEAD_GLOW_OPACITY }}
                  />
                  {WELCOME_HEAD_ARC_PATHS.map((arc) => (
                    <path key={arc.d} className="cold-start-splash__head-arc" d={arc.d} style={{ opacity: arc.opacity }} />
                  ))}
                </g>
              </g>
            )}
          </svg>
          <div className="cold-start-splash__mascot" data-testid="cold-start-mascot">
            <div className="cold-start-splash__m" data-testid="cold-start-m">
              <MikeMascot size={COLD_START_MARK_PX} pose="smile" variant="stage" />
            </div>
          </div>
        </div>
        <p className="cold-start-splash__wordmark">
          {WORDMARK_LETTERS.map((letter, index) => (
            <span
              key={index}
              className="cold-start-splash__letter"
              style={{ "--cold-start-letter": index } as CSSProperties}
            >
              {letter}
            </span>
          ))}
        </p>
      </div>

      {/* First run: the Sprig the ring becomes, drawn over his card art from the same paths (body, leaf, face; no limbs) */}
      {morph ? (
        <div
          className="cold-start-splash__sprig"
          data-testid="cold-start-sprig"
          aria-hidden="true"
          style={{ left: morph.box.left, top: morph.box.top, width: morph.box.width, height: morph.box.height }}
        >
          <div ref={sprigPopRef} className="cold-start-splash__sprig-pop" style={{ transformOrigin: gridOrigin(SPRIG_BODY.cx, SPRIG_BODY.cy) }}>
            <div ref={sprigBodyRef} className="cold-start-splash__sprig-layer cold-start-splash__sprig-body" data-sprig-layer="body">
              <SprigLayerSvg markup={morph.layers.parts.body} />
            </div>
            <div
              ref={sprigLeafRef}
              className="cold-start-splash__sprig-layer cold-start-splash__sprig-leaf"
              data-sprig-layer="leaf"
              style={{ transformOrigin: gridOrigin(SPRIG_STEM_BASE.x, SPRIG_STEM_BASE.y) }}
            >
              <SprigLayerSvg markup={morph.layers.parts.leaf} />
            </div>
            <div ref={sprigFaceRef} className="cold-start-splash__sprig-layer cold-start-splash__sprig-face" data-sprig-layer="face">
              <SprigLayerSvg markup={morph.layers.parts.face} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Layer 2 (above iris mask, ignores taps): fixed buddy overlay for swap, squash, flight & land */}
      {hasBuddy && buddy && buddyArt ? (
        <div className="cold-start-splash__buddy-overlay" data-testid="cold-start-buddy-overlay" aria-hidden="true">
          <div ref={buddyAnchorRef} className="cold-start-splash__buddy-anchor">
            <div className="cold-start-splash__flight-move">
              <div className="cold-start-splash__flight-arc">
                <div className="cold-start-splash__flight-scale">
                  <div className="cold-start-splash__flight-rot">
                    <div
                      className="cold-start-splash__buddy"
                      data-testid="cold-start-buddy"
                      data-buddy={buddy.id}
                    >
                      <div className="cold-start-splash__buddy-body">
                        <img
                          className="v7-art-light"
                          src={buddyArt.light}
                          alt=""
                          width={COLD_START_MARK_PX}
                          height={COLD_START_MARK_PX}
                          decoding="sync"
                          loading="eager"
                        />
                        <img
                          className="v7-art-dark"
                          src={buddyArt.dark}
                          alt=""
                          width={COLD_START_MARK_PX}
                          height={COLD_START_MARK_PX}
                          decoding="sync"
                          loading="eager"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** A point on Sprig's 107.1 grid as a CSS transform-origin of a box drawn at the grid's size. */
function gridOrigin(x: number, y: number): string {
  return `${((x / SPRIG_GRID) * 100).toFixed(3)}% ${((y / SPRIG_GRID) * 100).toFixed(3)}%`;
}

/** One layer of Sprig's card art (trusted, bundled markup) on the card art's own grid. */
function SprigLayerSvg({ markup }: { markup: string }) {
  return (
    <svg
      viewBox={`0 0 ${SPRIG_GRID} ${SPRIG_GRID}`}
      width="100%"
      height="100%"
      fill="none"
      focusable="false"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
