import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { NutrientId } from "../data/nutrients";
import type { MicronutrientSegment } from "./diaryNutrientPreviewModel";
import { segmentTargetPoint, segmentTopColor } from "./ScoreRing3D";
import { haptic } from "../lib/haptics";
import { useReducedMotion } from "./motion/useReducedMotion";
import "../styles/nutrient-map.css";

/* Tap the score ring: its 28 squares flip over and fly out of the ring into a
 * full-screen grid, one tile per nutrient, coloured like the ring (red missing →
 * amber → green covered). Close, and they fly back into the ring. */

const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const OPEN_MS = 520;
const CLOSE_MS = 260;
const STAGGER_MS = 14;
const SEGMENT_PX = 22;

const hexCss = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;

function prefersDark(): boolean {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function nutrientMapStatus(segment: MicronutrientSegment): { percent: string; word: string } {
  if (segment.state === "unknown") return { percent: "—", word: "No data yet" };
  const pct = Math.round(Math.max(0, segment.coverage) * 100);
  if (segment.coverage >= 1) return { percent: "100%", word: "Covered" };
  if (pct === 0) return { percent: "0%", word: "Missing" };
  return { percent: `${pct}%`, word: pct >= 50 ? "Getting there" : "Low" };
}

export interface NutrientMapProps {
  segments: MicronutrientSegment[];
  /** The ring's stage: tiles start from (and return to) their segment on it. */
  stage: HTMLElement | null;
  coveredText: string;
  onClose: () => void;
  onOpenNutrient: (id: NutrientId) => void;
}

export function NutrientMap({ segments, stage, coveredText, onClose, onOpenNutrient }: NutrientMapProps) {
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<(HTMLDivElement | null)[]>([]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const dark = prefersDark();

  /** Transform that puts a tile back on its ring segment, face down. */
  const ringFrame = useCallback((tile: HTMLElement, index: number) => {
    if (!stage) return "scale(0.2) rotateY(180deg)";
    const start = segmentTargetPoint(stage.getBoundingClientRect(), index, segments.length, segments[index]?.coverage ?? 0);
    const rect = tile.getBoundingClientRect();
    const dx = start.x - (rect.left + rect.width / 2);
    const dy = start.y - (rect.top + rect.height / 2);
    const s = SEGMENT_PX / Math.max(1, rect.width);
    return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${s.toFixed(3)}) rotateY(180deg)`;
  }, [stage, segments]);

  useLayoutEffect(() => {
    haptic("light");
    closeRef.current?.focus({ preventScroll: true });
    const root = rootRef.current;
    if (!root?.animate) return;
    root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 160 : 260, easing: "linear", fill: "both" });
    if (reduced) return;
    tileRefs.current.forEach((tile, index) => {
      const inner = tile?.firstElementChild as HTMLElement | null;
      if (!tile || !inner?.animate) return;
      inner.animate(
        [{ transform: ringFrame(tile, index) }, { transform: "translate3d(0, 0, 0) scale(1) rotateY(0deg)" }],
        { duration: OPEN_MS, delay: index * STAGGER_MS, easing: EASE, fill: "both" },
      );
    });
  }, [reduced, ringFrame]);

  const close = useCallback((after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    haptic("selection");
    const root = rootRef.current;
    const done = () => { onClose(); after?.(); };
    if (!root?.animate) { done(); return; }
    // The title and backdrop leave at once so nothing lingers over Today; the
    // tiles carry on flying back into the ring.
    const head = root.querySelector<HTMLElement>(".nm-head");
    head?.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: "linear", fill: "both" });
    const fade = root.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: reduced ? 120 : 240, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "both",
    });
    if (!reduced) {
      tileRefs.current.forEach((tile, index) => {
        const inner = tile?.firstElementChild as HTMLElement | null;
        if (!tile || !inner?.animate) return;
        inner.animate(
          [{ transform: "translate3d(0, 0, 0) scale(1) rotateY(0deg)" }, { transform: ringFrame(tile, index) }],
          { duration: CLOSE_MS, delay: (segments.length - 1 - index) * 2, easing: EASE, fill: "both" },
        );
      });
    }
    fade.onfinish = done;
  }, [onClose, reduced, ringFrame, segments.length]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return createPortal(
    <div className="nm-root" ref={rootRef} role="dialog" aria-modal="true" aria-labelledby="nm-title" data-testid="nutrient-map" data-page-swipe-ignore>
      <div className="nm-head">
        <div>
          <h2 id="nm-title" className="nm-title">Your nutrients today</h2>
          <p className="nm-sub">{coveredText}</p>
        </div>
        <button type="button" className="nm-close" ref={closeRef} onClick={() => close()} aria-label="Close" data-testid="nutrient-map-close">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
      <div className="nm-grid" data-testid="nutrient-map-grid">
        {segments.map((segment, index) => {
          const color = hexCss(segmentTopColor(segment.coverage, dark));
          const status = nutrientMapStatus(segment);
          return (
            <div key={segment.id} className="nm-tile" ref={(el) => { tileRefs.current[index] = el; }}>
              <button
                type="button"
                className="nm-tile-inner"
                style={{ "--nm-c": color, "--nm-fill": `${Math.round(Math.min(1, Math.max(0, segment.coverage)) * 100)}%` } as CSSProperties}
                aria-label={`${segment.label}: ${status.percent === "—" ? "no data yet" : `${status.percent} of your target, ${status.word.toLowerCase()}`}`}
                data-testid={`nutrient-map-tile-${segment.id}`}
                data-state={segment.state}
                onClick={() => close(() => onOpenNutrient(segment.id))}
              >
                <span className="nm-face nm-front">
                  <span className="nm-label">{segment.label}</span>
                  <span className="nm-pct">{status.percent}</span>
                  <span className="nm-word">{status.word}</span>
                  <span className="nm-bar" aria-hidden="true"><span className="nm-bar-fill" /></span>
                </span>
                <span className="nm-face nm-back" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
