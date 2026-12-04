import { useEffect, useRef, useState, type CSSProperties } from "react";
import { MikeMascot } from "./motion/MikeMascot";
import { useReducedMotion } from "./motion/useReducedMotion";
import "../styles/cold-start-splash.css";

/** Cold-start splash (HANDOFF §5): shown from launch until the app has painted
 *  and loaded saved data. At least COLD_START_MIN_MS, then a COLD_START_FADE_MS
 *  cross-fade into the app. Warm launches (the app is still in memory) skip it. */
export const COLD_START_MIN_MS = 600;
export const COLD_START_FADE_MS = 240;

/** Inside the iOS app a native launch veil sits over the web view until the
 *  splash has painted, then dissolves over ~240 ms. The splash's own motion
 *  (the hop, the dots, the wordmark's letter-by-letter reveal) must not run
 *  under that veil, or it has already played by the time anyone can see it
 *  (the wordmark then seems to brighten as one piece). The splash tells the
 *  native side it has painted, holds its motion paused, and starts it when the
 *  native side answers with this event (sent as the veil begins to lift). */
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

/** The wordmark is revealed one letter at a time (CSS staggers each letter by
 *  its index). The letters are plain inline text, so the wordmark still reads
 *  "Mike" to anything that reads the DOM; the splash itself is a labelled image. */
const WORDMARK_LETTERS = ["M", "i", "k", "e"];

export interface ColdStartSplashProps {
  /** The app has painted and its saved data is loaded. */
  ready: boolean;
  /** Fired once the splash has finished fading (or immediately on a warm launch). */
  onDone?: () => void;
  /** Keep the splash up indefinitely. Defaults to the `?splash=1` query param. */
  hold?: boolean;
  minMs?: number;
  fadeMs?: number;
}

export function ColdStartSplash({
  ready,
  onDone,
  hold,
  minMs = COLD_START_MIN_MS,
  fadeMs = COLD_START_FADE_MS,
}: ColdStartSplashProps) {
  const reduced = useReducedMotion();
  const [active] = useState(shouldShowColdStartSplash);
  /** False while a native veil still covers the splash: its motion is paused
   *  and the minimum hold has not started. Always true outside the iOS shell. */
  const [revealed, setRevealed] = useState(() => !(shouldShowColdStartSplash() && waitsForNativeReveal()));
  const [minElapsed, setMinElapsed] = useState(false);
  const [fading, setFading] = useState(false);
  const [gone, setGone] = useState(!active);
  const held = hold ?? isColdStartSplashHeld();
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // Warm launch: nothing to show.
  useEffect(() => {
    if (!active) onDoneRef.current?.();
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

  // The minimum hold counts from the moment the splash can be seen.
  useEffect(() => {
    if (!active || !revealed) return;
    const id = window.setTimeout(() => setMinElapsed(true), minMs);
    return () => window.clearTimeout(id);
  }, [active, revealed, minMs]);

  useEffect(() => {
    if (active && minElapsed && ready && !held) setFading(true);
  }, [active, minElapsed, ready, held]);

  useEffect(() => {
    if (!fading) return;
    const id = window.setTimeout(() => {
      markColdStartDone();
      setGone(true);
      onDoneRef.current?.();
    }, fadeMs);
    return () => window.clearTimeout(id);
  }, [fading, fadeMs]);

  if (gone) return null;

  return (
    <div
      className={`cold-start-splash${fading ? " is-fading" : ""}${reduced ? " is-still" : ""}${revealed ? "" : " is-awaiting-reveal"}`}
      data-testid="cold-start-splash"
      data-phase={fading ? "fading" : revealed ? "hold" : "veiled"}
      data-motion={reduced ? "still" : "animated"}
      style={{ transitionDuration: `${fadeMs}ms` }}
      role="img"
      aria-label="Mike is opening"
    >
      <div className="cold-start-splash__glow" aria-hidden="true" />
      <div className="cold-start-splash__stack" aria-hidden="true">
        <div className="cold-start-splash__mascot" data-testid="cold-start-mascot">
          <MikeMascot size={150} pose="smile" variant="stage" />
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
        <div className="cold-start-splash__dots" data-testid="cold-start-dots">
          <span className="cold-start-splash__dot" />
          <span className="cold-start-splash__dot" />
          <span className="cold-start-splash__dot" />
        </div>
      </div>
    </div>
  );
}
