import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { t, useT } from "../../i18n";
import { setVisibleInterval } from "../../lib/visibleInterval";
import "../../styles/lattice-loader.css";

/**
 * Mike's "Mike is thinking" loader: a port of ReactBits' LatticeLoader
 * (refs/mike-animations/LatticeLoader.tsx) without Tailwind. Zero
 * dependencies: React plus CSS keyframes in lattice-loader.css.
 *
 * A 3x3 or 4x4 dot grid runs a wave, beside a status word and a live
 * stopwatch. When `status` turns "done" or "error" the wave fades out and
 * the grid draws a check or a cross, the word cross-blurs to the done or
 * error label and the stopwatch stops.
 */
export type LatticeStatus = "working" | "done" | "error";
export type LatticePatternName = "arrow" | "dots" | "orbit" | "ripple" | "snake" | "spiral" | "sweep" | "spin" | "rain" | "pulse";
export type LatticeGrid = 3 | 4;

type Pattern = { cells: (number | null)[]; loop: number; scale: number; lit?: number };

const PATTERNS: Record<LatticePatternName, Partial<Record<LatticeGrid, Pattern>>> = {
  arrow: { 3: { cells: [1, 2, 3, 0, 1, 2, 1, 2, 3], loop: 7.2, scale: 1 } },
  dots: { 3: { cells: [0, 1, 2, 0, 1, 2, 0, 1, 2], loop: 3, scale: 2.4 } },
  ripple: { 3: { cells: [2, 1, 2, 1, 0, 1, 2, 1, 2], loop: 4.8, scale: 1.5 } },
  spiral: { 3: { cells: [0, 1, 2, 7, 8, 3, 6, 5, 4], loop: 9, scale: 1.2, lit: 0.35 } },
  orbit: {
    3: { cells: [0, 1, 2, 7, null, 3, 6, 5, 4], loop: 8, scale: 1.2 },
    4: { cells: [0, 1, 2, 3, 11, null, null, 4, 10, null, null, 5, 9, 8, 7, 6], loop: 6, scale: 1.2, lit: 0.45 },
  },
  snake: {
    3: { cells: [0, 1, 2, 5, 4, 3, 6, 7, 8], loop: 9, scale: 1, lit: 0.35 },
    4: { cells: [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12], loop: 16, scale: 1, lit: 0.25 },
  },
  sweep: { 4: { cells: [0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 6], loop: 5, scale: 1, lit: 0.45 } },
  spin: { 4: { cells: [0, 0, 1, 1, 0, 0, 1, 1, 3, 3, 2, 2, 3, 3, 2, 2], loop: 4, scale: 1.6, lit: 0.35 } },
  rain: { 4: { cells: [0, 2, 1, 3, 1, 3, 2, 4, 2, 4, 3, 5, 3, 5, 4, 6], loop: 4, scale: 1.2, lit: 0.35 } },
  pulse: { 4: { cells: [2, 1, 1, 2, 1, 0, 0, 1, 1, 0, 0, 1, 2, 1, 1, 2], loop: 2.4, scale: 2.5, lit: 0.45 } },
};
const DEFAULT_PATTERN: Record<LatticeGrid, LatticePatternName> = { 3: "orbit", 4: "sweep" };
const MARKS: Record<LatticeGrid, Record<"done" | "error", number[]>> = {
  3: { done: [2, 3, 5, 7], error: [0, 2, 4, 6, 8] },
  4: { done: [7, 8, 10, 13], error: [0, 3, 5, 6, 9, 10, 12, 15] },
};

export function resolvePattern(name: LatticePatternName, grid: LatticeGrid): Pattern {
  return PATTERNS[name]?.[grid] ?? (PATTERNS[DEFAULT_PATTERN[grid]][grid] as Pattern);
}

/** "4.2s", then "1m 3.0s" past a minute. Input is tenths of a second. */
export function formatLatticeTime(ds: number): string {
  return ds < 600 ? `${(ds / 10).toFixed(1)}s` : `${Math.floor(ds / 600)}m ${((ds % 600) / 10).toFixed(1)}s`;
}
const spoken = (ds: number) =>
  ds < 600
    ? t("{seconds} seconds", { seconds: (ds / 10).toFixed(1) })
    : t("{minutes} minutes {seconds} seconds", { minutes: Math.floor(ds / 600), seconds: ((ds % 600) / 10).toFixed(1) });

export interface LatticeLoaderProps {
  label?: string;
  doneLabel?: string;
  errorLabel?: string;
  status?: LatticeStatus;
  pattern?: LatticePatternName;
  grid?: LatticeGrid;
  shape?: "square" | "round";
  color?: string;
  cellSize?: number;
  gap?: number;
  fontSize?: number;
  /** Milliseconds per wave step. */
  step?: number;
  idleOpacity?: number;
  showTimer?: boolean;
  /** Seconds already spent, when the caller owns the clock. */
  elapsed?: number;
  className?: string;
  style?: CSSProperties;
  testId?: string;
  /** The host already has its own live region: no role or spoken status here. */
  quiet?: boolean;
}

export function LatticeLoader({
  label,
  doneLabel,
  errorLabel,
  status = "working",
  pattern = "orbit",
  grid = 3,
  shape = "round",
  color = "var(--mike-accent)",
  cellSize = 6,
  gap = 2,
  fontSize = 15,
  step = 90,
  idleOpacity = 0.18,
  showTimer = true,
  elapsed,
  className = "",
  style,
  testId = "lattice-loader",
  quiet = false,
}: LatticeLoaderProps) {
  const t = useT();
  const resolvedLabel = label ?? t("Thinking");
  const resolvedDoneLabel = doneLabel ?? t("Done in");
  const resolvedErrorLabel = errorLabel ?? t("Stopped after");
  const n: LatticeGrid = grid === 4 ? 4 : 3;
  const pat = resolvePattern(pattern, n);
  const d = step * pat.scale;
  const cycle = Math.round(pat.loop * d);
  const lit = String(Math.round((pat.lit ?? 0.62) * 100));

  const timerRef = useRef<HTMLSpanElement>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const dsRef = useRef(0);
  const markRef = useRef<"done" | "error">("done");
  const mark = status === "working" ? markRef.current : status;
  markRef.current = mark;
  const [announce, setAnnounce] = useState(() => t("{label}, in progress", { label: resolvedLabel }));

  const paint = (ds: number) => {
    dsRef.current = ds;
    if (timerRef.current) timerRef.current.textContent = formatLatticeTime(ds);
  };

  // The stopwatch writes straight to the DOM every 100 ms: no re-render per tick.
  // It rests while the page is hidden and reads once on return (the elapsed
  // time is computed from the clock, so it lands on the right value).
  useLayoutEffect(() => {
    if (elapsed != null) {
      paint(Math.round(elapsed * 10));
      return undefined;
    }
    if (status !== "working") return undefined;
    const startedAt = performance.now();
    paint(0);
    return setVisibleInterval(() => paint(Math.floor((performance.now() - startedAt) / 100)), 100);
  }, [status, elapsed]);

  // The wave is an infinite CSS animation; while the page is hidden it keeps
  // the compositor busy for a screen nobody can see. Pause every animation
  // under the root while hidden and let them run again on return.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof root.getAnimations !== "function") return undefined;
    // Only what this paused runs again: play() would restart a finished one.
    let rested: Animation[] = [];
    const sync = () => {
      if (document.hidden) {
        rested = root.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running");
        rested.forEach((animation) => animation.pause());
      } else {
        rested.forEach((animation) => animation.play());
        rested = [];
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    if (status === "working") setAnnounce(t("{label}, in progress", { label: resolvedLabel }));
    else {
      const statusLabel = status === "done" ? resolvedDoneLabel : resolvedErrorLabel;
      setAnnounce(showTimer ? t("{label} {time}", { label: statusLabel, time: spoken(dsRef.current) }) : statusLabel);
    }
  }, [status, resolvedLabel, resolvedDoneLabel, resolvedErrorLabel, showTimer, t]);

  return (
    <span
      ref={rootRef}
      role={quiet ? undefined : "status"}
      className={`ll-root ${className}`.trim()}
      data-status={status}
      data-shape={shape}
      data-testid={testId}
      style={{
        "--ll-n": n,
        "--ll-cell": `${cellSize}px`,
        "--ll-gap": `${gap}px`,
        "--ll-font": `${fontSize}px`,
        "--ll-color": color,
        "--ll-idle": idleOpacity,
        "--ll-cycle": `${cycle}ms`,
        ...style,
      } as CSSProperties}
    >
      <span className="ll-grid" aria-hidden="true">
        <span className="ll-run">
          {pat.cells.map((unit, i) => (
            <span
              key={i}
              className="ll-cell"
              data-hole={unit == null ? "" : undefined}
              data-lit={unit == null ? undefined : lit}
              style={unit == null ? undefined : { animationDelay: `${Math.round(unit * d) - cycle * 2}ms` }}
            />
          ))}
        </span>
        <span className="ll-mark">
          {pat.cells.map((_, i) => (
            <span key={i} className="ll-cell" data-on={MARKS[n][mark].includes(i) ? "" : undefined} />
          ))}
        </span>
      </span>
      <span className="ll-words" aria-hidden="true">
        <span className="ll-text" data-active={status === "working" ? "" : undefined}>{resolvedLabel}</span>
        <span className="ll-text" data-active={status === "done" ? "" : undefined}>{resolvedDoneLabel}</span>
        <span className="ll-text" data-active={status === "error" ? "" : undefined}>{resolvedErrorLabel}</span>
      </span>
      {showTimer ? (
        <span ref={timerRef} className="ll-timer" aria-hidden="true">0.0s</span>
      ) : null}
      {quiet ? null : <span className="ll-sr">{announce}</span>}
    </span>
  );
}

/** "Thinking…" -> "Thinking": the moving grid already says it is still going. */
export function latticeLabel(text: string | null | undefined, fallback?: string): string {
  const trimmed = (text ?? "").trim().replace(/(?:\u2026|\.{3})$/, "").trim();
  return trimmed || fallback || t("Thinking");
}
