import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { RING_SIZE } from "./micronutrientRingGeometry";
import { MikeMascot } from "./motion/MikeMascot";
import { useReducedMotion } from "./motion/useReducedMotion";
import { readSplashFigure, splashFliesToPerch } from "../lib/splashFigure";
import { buddyById } from "./v7/buddies";
import {
  WELCOME_HEAD_ARC_PATHS,
  WELCOME_HEAD_GLOW_BLUR,
  WELCOME_HEAD_GLOW_OPACITY,
  WELCOME_HEAD_GLOW_PATH,
  WELCOME_RING_SEGMENT_PATHS,
} from "./firstmeal/welcomeRingGeometry";
import "../styles/cold-start-splash.css";

/** Cold-start splash: Mike inside the Welcome's own nutrient ring (an unlit
 *  28-segment track), with a sweep head circling while the app loads and the
 *  "Mike" wordmark under it. Light: a 12% green track and a white head. Dark:
 *  a solid white track (never lit) and a bright Mike green head with a soft
 *  green glow.
 *
 *  Returning launch: shown from launch until the app has painted and loaded
 *  saved data, at least COLD_START_MIN_MS, then it dissolves into Today
 *  (COLD_START_FADE_MS: opacity, a little blur, a little shrink).
 *
 *  First native launch (`handoff`): the Welcome is already mounted underneath.
 *  The mascot fades and shrinks to .9 (HANDOFF_MASCOT_MS) while the ring's
 *  track glides to the live size and place of the Welcome's `svg[data-wnr-ring]`
 *  (HANDOFF_RING_MS). When it lands the splash unmounts in the same commit that
 *  releases the Welcome's sweep, so one empty track is on screen throughout.
 *  No minimum hold. Warm launches never reach this component. */
export const COLD_START_MIN_MS = 600;
export const COLD_START_FADE_MS = 250;
export const HANDOFF_MASCOT_MS = 200;
export const HANDOFF_RING_MS = 350;
/** The sweep head's turn, once per this long. */
export const COLD_START_HEAD_TURN_MS = 1100;
/** The native veil dissolves over 240 ms once the splash has painted. A first
 *  launch's hand-off starts after it, so the veil's identical mark is never
 *  seen sliding off a moving one. */
export const NATIVE_VEIL_DISSOLVE_MS = 240;
/** The hand-off waits at most this long (wall clock) for the Welcome's ring to
 *  be on screen, the splash staying up and circling meanwhile; then it
 *  crossfades. The lightweight shell is swapped for the full app, whose Welcome
 *  can take over a second to paint on a cold launch. A shorter bound let the
 *  splash fade out into an empty canvas (the Welcome under it is held back and
 *  shows nothing) and the ring jump in when it finally rendered. */
export const HANDOFF_TARGET_WAIT_MS = 3000;
/** If the ring's own transition never reports its end, land this much later. */
const HANDOFF_LAND_SLACK_MS = 120;

/** The splash's ring box and mascot, in CSS px (kept in step with
 *  cold-start-splash.css and the native LaunchRingMark / veil). */
export const COLD_START_RING_PX = 176;
export const COLD_START_MARK_PX = 104;

/** Inside the iOS app a native launch veil sits over the web view until the
 *  splash has painted, then dissolves over ~240 ms. The splash's own motion
 *  (the sweep head, the wordmark's letter-by-letter reveal) must not run
 *  under that veil, or it has already played by the time anyone can see it.
 *  The splash tells the native side it has painted, holds its motion paused,
 *  and starts it when the native side answers with this event (sent as the
 *  veil begins to lift). */
export const LAUNCH_REVEAL_EVENT = "mike:launch-reveal";

/** The splash never waits longer than this, from mount, for the answer (an
 *  older native shell, a dropped message): it reveals itself and carries on. */
export const COLD_START_REVEAL_FALLBACK_MS = 1000;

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

/** True inside the iOS app (the first-paint bridge exists). A fresh first
 *  launch hands off through the splash there; standalone web goes straight to
 *  the Welcome. */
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

/** Tell the native veil the splash has painted (fonts ready, two frames), so it
 *  can lift. The "splash" body keeps this apart from the app's own first-paint
 *  message, which also releases queued deep links. */
function announceSplashPainted(): () => void {
  let cancelled = false;
  let raf1 = 0;
  let raf2 = 0;
  const post = () => {
    if (cancelled) return;
    try {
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
}

/** `?splash=1` keeps the splash on screen so it can be inspected (Playwright).
 *  Normal launches never pass it. */
export function isColdStartSplashHeld(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("splash") === "1";
  } catch {
    return false;
  }
}

/** The live Welcome ring: the measurable target of the hand-off. */
function welcomeRingTarget(): DOMRect | null {
  const ring = document.querySelector<SVGElement>("svg[data-wnr-ring]");
  const rect = ring?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

/** The wordmark is revealed one letter at a time (CSS staggers each letter by
 *  its index). The letters are plain inline text, so the wordmark still reads
 *  "Mike" to anything that reads the DOM; the splash itself is a labelled image. */
const WORDMARK_LETTERS = ["M", "i", "k", "e"];

export interface ColdStartSplashProps {
  /** The app has painted and its saved data is loaded. */
  ready: boolean;
  /** Fired once the splash has finished (or immediately on a warm launch). */
  onDone?: () => void;
  /** Keep the splash up indefinitely. Defaults to the `?splash=1` query param. */
  hold?: boolean;
  /** Returning launch only: the minimum time the splash stays up once seen. */
  minMs?: number;
  fadeMs?: number;
  /** First native launch: glide the ring onto the Welcome's ring instead of
   *  dissolving into Today. Has no minimum hold. */
  handoff?: boolean;
  /** Fired in the commit that removes the splash after a hand-off (or a
   *  crossfade standing in for it), so the Welcome can start its sweep at once. */
  onLanded?: () => void;
}

export function ColdStartSplash({
  ready,
  onDone,
  hold,
  minMs = COLD_START_MIN_MS,
  fadeMs = COLD_START_FADE_MS,
  handoff = false,
  onLanded,
}: ColdStartSplashProps) {
  const reduced = useReducedMotion();
  // The picked buddy (or the original M). Read once, synchronously, so the first frame is right; the swap itself is motion work.
  const [figure] = useState(readSplashFigure);
  const buddy = figure === "mark" ? null : buddyById(figure);
  const [active] = useState(shouldShowColdStartSplash);
  /** False while a native veil still covers the splash: its motion is paused
   *  and the hold has not started. Always true outside the iOS shell. */
  const [veiled] = useState(() => shouldShowColdStartSplash() && waitsForNativeReveal());
  const [revealed, setRevealed] = useState(!veiled);
  const [minElapsed, setMinElapsed] = useState(false);
  const [fading, setFading] = useState(false);
  /** The hand-off has been asked for; it looks for the Welcome's ring first. */
  const [armed, setArmed] = useState(false);
  /** The ring is gliding to the Welcome's ring. */
  const [handing, setHanding] = useState(false);
  const [gone, setGone] = useState(!active);
  const held = hold ?? isColdStartSplashHeld();
  const ringRef = useRef<SVGSVGElement>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onLandedRef = useRef(onLanded);
  onLandedRef.current = onLanded;
  const finishedRef = useRef(false);
  /** A first launch has no minimum hold; it only lets the native veil finish
   *  dissolving (it is a separate layer, identical to this one). */
  const holdMs = handoff ? (veiled ? NATIVE_VEIL_DISSOLVE_MS : 0) : minMs;

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    markColdStartDone();
    setGone(true);
    onLandedRef.current?.();
    onDoneRef.current?.();
  };

  // Warm launch: nothing to show.
  useEffect(() => {
    if (!active) {
      onLandedRef.current?.();
      onDoneRef.current?.();
    }
  }, [active]);

  useEffect(() => {
    if (!active || revealed) return;
    const reveal = () => setRevealed(true);
    window.addEventListener(LAUNCH_REVEAL_EVENT, reveal);
    const stopAnnouncing = announceSplashPainted();
    const fallback = window.setTimeout(reveal, COLD_START_REVEAL_FALLBACK_MS);
    // The answer may have landed between the first render and this effect.
    if (launchAlreadyRevealed()) reveal();
    return () => {
      window.removeEventListener(LAUNCH_REVEAL_EVENT, reveal);
      stopAnnouncing();
      window.clearTimeout(fallback);
    };
  }, [active, revealed]);

  // The hold counts from the moment the splash can be seen.
  useEffect(() => {
    if (!active || !revealed) return;
    if (holdMs <= 0) {
      setMinElapsed(true);
      return;
    }
    const id = window.setTimeout(() => setMinElapsed(true), holdMs);
    return () => window.clearTimeout(id);
  }, [active, revealed, holdMs]);

  useEffect(() => {
    if (!active || !minElapsed || !ready || held) return;
    // A first native launch always waits for the Welcome's ring to exist (also
    // under Reduce Motion, where the splash then crossfades instead of gliding):
    // fading out first would show the empty canvas until the Welcome paints.
    if (handoff) setArmed(true);
    else setFading(true);
  }, [active, minElapsed, ready, held, handoff]);

  // Reduce Motion switched on while the ring was already gliding: it stays
  // where it is and the splash crossfades.
  useEffect(() => {
    if (!reduced || !handing) return;
    setHanding(false);
    setFading(true);
  }, [reduced, handing]);

  // Find the Welcome's ring (it may be mid-swap between the shell and the app),
  // measure it live, and start the glide. If it never shows, crossfade instead.
  useLayoutEffect(() => {
    if (!armed || handing || fading) return;
    let timer = 0;
    const startedAt = Date.now();
    const look = () => {
      const target = welcomeRingTarget();
      const ring = ringRef.current;
      if (target && ring && reduced) {
        // Reduce Motion: the Welcome is there, so a plain crossfade onto it.
        setArmed(false);
        setFading(true);
        return;
      }
      if (target && ring) {
        const from = ring.getBoundingClientRect();
        const style = ring.style;
        style.setProperty("--cold-start-dx", `${target.left + target.width / 2 - (from.left + from.width / 2)}px`);
        style.setProperty("--cold-start-dy", `${target.top + target.height / 2 - (from.top + from.height / 2)}px`);
        style.setProperty("--cold-start-scale", String(target.width / from.width));
        setHanding(true);
        return;
      }
      if (Date.now() - startedAt >= HANDOFF_TARGET_WAIT_MS) {
        setArmed(false);
        setFading(true);
        return;
      }
      timer = window.setTimeout(look, 16);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [armed, handing, fading, reduced]);

  // Landing: the ring's transition normally ends it; the timer covers a
  // transition that never reports (display off, throttled page).
  useEffect(() => {
    if (!handing) return;
    const id = window.setTimeout(finish, HANDOFF_RING_MS + HANDOFF_LAND_SLACK_MS);
    return () => window.clearTimeout(id);
    // `finish` only touches refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handing]);

  useEffect(() => {
    if (!fading) return;
    const id = window.setTimeout(finish, fadeMs);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fading, fadeMs]);

  if (gone) return null;

  const phase = handing ? "handoff" : fading ? "fading" : revealed ? "hold" : "veiled";

  return (
    <div
      className={`cold-start-splash${fading ? " is-fading" : ""}${handing ? " is-handoff" : ""}${reduced ? " is-still" : ""}${revealed ? "" : " is-awaiting-reveal"}`}
      data-testid="cold-start-splash"
      data-phase={phase}
      data-figure={figure}
      data-flies-to-perch={splashFliesToPerch(figure) ? "true" : "false"}
      data-motion={reduced ? "still" : "animated"}
      style={{ transitionDuration: `${fadeMs}ms` }}
      role="img"
      aria-label="Mike is opening"
    >
      <div className="cold-start-splash__stack" aria-hidden="true">
        <div className="cold-start-splash__figure">
          <svg
            ref={ringRef}
            className="cold-start-splash__ring"
            data-testid="cold-start-ring"
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            focusable="false"
            onTransitionEnd={(event) => {
              if (handing && event.target === event.currentTarget && event.propertyName === "transform") finish();
            }}
          >
            <g className="cold-start-splash__track">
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
            <div className="cold-start-splash__hop">
              <MikeMascot size={COLD_START_MARK_PX} pose="smile" variant="stage" />
            </div>
            {buddy ? (
              <div className="cold-start-splash__buddy" data-testid="cold-start-buddy" data-buddy={buddy.id} aria-hidden="true">
                <img className="v7-art-light" src={buddy.light} alt="" width={COLD_START_MARK_PX} height={COLD_START_MARK_PX} />
                <img className="v7-art-dark" src={buddy.dark} alt="" width={COLD_START_MARK_PX} height={COLD_START_MARK_PX} />
              </div>
            ) : null}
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
    </div>
  );
}
