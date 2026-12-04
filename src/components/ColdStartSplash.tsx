import { useEffect, useRef, useState, type CSSProperties } from "react";
import { MikeMascot } from "./motion/MikeMascot";
import { useReducedMotion } from "./motion/useReducedMotion";
import "../styles/cold-start-splash.css";

/** Cold-start splash (HANDOFF §5): shown from launch until the app has painted
 *  and loaded saved data. At least COLD_START_MIN_MS, then a COLD_START_FADE_MS
 *  cross-fade into the app. Warm launches (the app is still in memory) skip it. */
export const COLD_START_MIN_MS = 600;
export const COLD_START_FADE_MS = 240;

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
    if (!active) return;
    const id = window.setTimeout(() => setMinElapsed(true), minMs);
    return () => window.clearTimeout(id);
  }, [active, minMs]);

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
      className={`cold-start-splash${fading ? " is-fading" : ""}${reduced ? " is-still" : ""}`}
      data-testid="cold-start-splash"
      data-phase={fading ? "fading" : "hold"}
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
