import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { Icon } from "./ui/Icon";
import { createPortal } from "react-dom";
import type { NutrientId } from "../data/nutrients";
import type { MicronutrientSegment } from "./diaryNutrientPreviewModel";
import { ringTargetPoint, segmentTopColor } from "./ScoreRing3D";
import { gaugeShapeOf } from "./micronutrientGaugeGeometry";
import { haptic } from "../lib/haptics";
import { useReducedMotion } from "./motion/useReducedMotion";
import { t, useT } from "../i18n";
import "../styles/nutrient-map.css";

const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** One tile's flight, ring segment -> grid slot. */
const OPEN_MS = 420;
/** Closing is one cross-fade (owner, round 6): the grid fades 1 -> 0 and eases to 0.98 while the
 *  dim lifts and the ring fades/scales back in from 0.96, all in the same CLOSE_MS and easing. No
 *  tile flies back and none is animated on close. Reduce Motion: a plain 120 ms cross-fade. */
const CLOSE_MS = 220;
const CLOSE_REDUCED_MS = 120;
const CLOSE_GRID_SCALE = 0.98;
const CLOSE_RING_SCALE = 0.96;
/** If the map is closed before the opening ring-hole has shut, the hole shuts this fast first, then the cross-fade runs. */
const CLOSE_SETTLE_MS = 70;
/** Gap between two tile launches; capped so the last tile lands by OPEN_TOTAL_MAX_MS. */
const STAGGER_MS = 12;
const OPEN_TOTAL_MAX_MS = 850;
/** Each tile's flight is two beats, so full-size tiles never cross one another mid-expand:
 *  1. TRAVEL (first TRAVEL_END of the flight): the tile is a segment-sized chip, filled with its
 *     segment's colour (the cover below), and glides flat from the ring to the centre of its slot;
 *  2. BLOOM (from BLOOM_START): it grows in place, inside its own slot, from chip to full tile while
 *     the cover fades out. It only starts growing once the chip is within ~2 px of the slot
 *     centre, so a tile is never large away from its slot and two big tiles never overlap. */
const TRAVEL_END = 0.6;
const BLOOM_START = 0.52;
/** The cover (chip colour) is gone by this fraction of the flight. */
const COVER_GONE_AT = 0.9;
/** A small rock (out and back to flat) during the bloom only: never edge-on, never a lean
 *  that reaches a neighbouring slot, and flat while the chip travels. */
const FLIP_FROM_DEG = 14;
/** Opacity at launch (the ring segment has just left this frame, so it starts nearly solid). */
const FADE_FROM = 0.7;
const FADE_IN_AT = 0.2;
/** Today dims to --mike-canvas this fast, everywhere except the ring's hole. */
const DIM_MS = 200;
/** The hole closes this fast once the last segment has left. */
const HOLE_CLOSE_MS = 160;
const SEGMENT_PX = 22;
const FLIGHT_SAMPLES = 14;
const hexCss = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;

/** Travel easing: a plain ease-out, so the chip keeps gliding until it arrives and does not park
 *  in its slot waiting for the bloom. */
const glide = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

/** y(x) of cubic-bezier(0.2, 0.8, 0.2, 1), solved so the flight can be sampled into
 *  linear keyframes: that lets the flip finish at 40% of the *time* while the move
 *  keeps the owner's easing (a keyframe offset alone would be in eased progress). */
function ease(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const [x1, y1, x2, y2] = [0.2, 0.8, 0.2, 1];
  const axis = (a: number, b: number, u: number) => 3 * a * (1 - u) * (1 - u) * u + 3 * b * (1 - u) * u * u + u * u * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 24; i++) {
    u = (lo + hi) / 2;
    if (axis(x1, x2, u) < t) lo = u; else hi = u;
  }
  return axis(y1, y2, u);
}

function flightKeyframes(dx: number, dy: number, scale: number): Keyframe[] {
  return Array.from({ length: FLIGHT_SAMPLES + 1 }, (_, i) => {
    const time = i / FLIGHT_SAMPLES;
    // The chip glides to the slot centre, then blooms in place (eased).
    const move = glide(time / TRAVEL_END);
    const grown = Math.min(1, Math.max(0, (time - BLOOM_START) / (1 - BLOOM_START)));
    const bloom = ease(grown);
    const turn = FLIP_FROM_DEG * Math.sin(Math.PI * grown);
    return {
      offset: time,
      opacity: FADE_FROM + (1 - FADE_FROM) * Math.min(1, time / FADE_IN_AT),
      transform: `translate3d(${(dx * (1 - move)).toFixed(2)}px, ${(dy * (1 - move)).toFixed(2)}px, 0) scale(${(scale + (1 - scale) * bloom).toFixed(4)}) rotateY(${turn.toFixed(2)}deg)`,
    };
  });
}

/** The chip's colour cover: solid for the whole travel, fading out through the bloom. */
function coverKeyframes(): Keyframe[] {
  return [
    { opacity: 1, offset: 0 },
    { opacity: 1, offset: BLOOM_START },
    { opacity: 0, offset: COVER_GONE_AT },
    { opacity: 0, offset: 1 },
  ];
}

function prefersDark(): boolean {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function nutrientMapStatus(segment: MicronutrientSegment): { percent: string; word: string } {
  if (segment.state === "unknown") return { percent: "—", word: t("No data yet") };
  const pct = Math.round(Math.max(0, segment.coverage) * 100);
  if (segment.coverage >= 1) return { percent: "100%", word: t("Covered") };
  if (pct === 0) return { percent: "0%", word: t("Missing") };
  return { percent: `${pct}%`, word: pct >= 50 ? t("Getting there") : t("Low") };
}

export interface NutrientMapProps {
  segments: MicronutrientSegment[];
  stage: HTMLElement | null;
  coveredText: string;
  onClose: () => void;
  onOpenNutrient: (id: NutrientId, map: HTMLDivElement) => void;
  setHiddenSegments: (count: number) => void;
}

export function NutrientMap({ segments, stage, coveredText, onClose, onOpenNutrient, setHiddenSegments }: NutrientMapProps) {
  const t = useT();
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<(HTMLDivElement | null)[]>([]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const raf = useRef<number | null>(null);
  const animations = useRef<Animation[]>([]);
  const dark = prefersDark();
  // The flight starts once per open; a parent re-render must never restart it.
  const latest = useRef({ segments, setHiddenSegments });
  latest.current = { segments, setHiddenSegments };
  const canAnimate = !reduced && typeof Element.prototype.animate === "function";

  const setHole = (root: HTMLElement, radius: number) => {
    root.style.setProperty("--nm-hole-r", `${radius.toFixed(1)}px`);
  };

  useLayoutEffect(() => {
    haptic("light");
    closeRef.current?.focus({ preventScroll: true });
    const root = rootRef.current;
    const backdrop = backdropRef.current;
    if (!root || !canAnimate || !stage) return;
    const count = latest.current.segments.length;
    // Capture all geometry before any tile animation or ring change.
    const stageBox = stage.getBoundingClientRect();
    const metrics = tileRefs.current.map((tile, index) => {
      if (!tile) return null;
      const rect = tile.getBoundingClientRect();
      const point = ringTargetPoint(stageBox, index, count, latest.current.segments[index]?.coverage ?? 0, gaugeShapeOf(stage));
      return {
        tile,
        inner: tile.firstElementChild as HTMLElement | null,
        cover: tile.querySelector<HTMLElement>(".nm-cover"),
        dx: point.x - (rect.left + rect.width / 2),
        dy: point.y - (rect.top + rect.height / 2),
        scale: SEGMENT_PX / Math.max(1, rect.width),
      };
    });
    const holeR = Math.max(stageBox.width, stageBox.height) / 2 + 4;
    root.style.setProperty("--nm-hole-x", `${(stageBox.left + stageBox.width / 2).toFixed(1)}px`);
    root.style.setProperty("--nm-hole-y", `${(stageBox.top + stageBox.height / 2).toFixed(1)}px`);
    setHole(root, holeR);
    // Today dims to the canvas colour, fast, except over the ring.
    if (backdrop?.animate) {
      animations.current.push(backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DIM_MS, easing: EASE, fill: "both" }));
    }
    // Launch one tile at a time; tile i and ring segment i switch on the same callback.
    const stagger = Math.min(STAGGER_MS, (OPEN_TOTAL_MAX_MS - OPEN_MS) / Math.max(1, count - 1));
    let next = 0;
    let startTime: number | null = null;
    let lastLaunchAt: number | null = null;
    const frame = (time: number) => {
      if (closing.current) return;
      startTime ??= time;
      const due = Math.min(count, Math.floor((time - startTime) / stagger) + 1);
      while (next < due) {
        const index = next++;
        latest.current.setHiddenSegments(index + 1);
        const metric = metrics[index];
        if (!metric?.tile || !metric.inner) continue;
        delete metric.tile.dataset.waiting;
        animations.current.push(metric.inner.animate(flightKeyframes(metric.dx, metric.dy, metric.scale), { duration: OPEN_MS, easing: "linear", fill: "both" }));
        if (metric.cover?.animate) {
          const cover = metric.cover;
          const fade = cover.animate(coverKeyframes(), { duration: OPEN_MS, easing: "linear", fill: "both" });
          // Once the chip colour has faded out it is dropped from painting for good.
          fade.onfinish = () => { cover.style.display = "none"; };
          animations.current.push(fade);
        }
        if (index === count - 1) lastLaunchAt = time;
      }
      if (lastLaunchAt != null) {
        // The last segment has left: the hole closes, nothing of Today's ring is left to show.
        const closed = Math.min(1, (time - lastLaunchAt) / HOLE_CLOSE_MS);
        setHole(root, holeR * (1 - ease(closed)));
        if (closed >= 1) { root.dataset.openSettled = "true"; return; }
      }
      raf.current = requestAnimationFrame(frame);
    };
    tileRefs.current.forEach((tile) => { if (tile) tile.dataset.waiting = "true"; });
    // The first tile goes out in this same commit, before the first paint.
    frame(performance.now());
    return () => {
      if (raf.current != null) cancelAnimationFrame(raf.current);
      animations.current.forEach((animation) => animation.cancel());
      animations.current = [];
      latest.current.setHiddenSegments(0);
    };
  }, [canAnimate, stage]);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    haptic("selection");
    const root = rootRef.current;
    if (raf.current != null) cancelAnimationFrame(raf.current);
    if (!root || typeof root.animate !== "function") {
      animations.current.forEach((animation) => animation.cancel());
      latest.current.setHiddenSegments(0);
      onClose();
      return;
    }
    // Only a close during the opening unwind has a ring-hole open; it shuts first (CLOSE_SETTLE_MS),
    // then the cross-fade starts (as an animation delay, so nothing is re-measured).
    const startHole = canAnimate ? parseFloat(root.style.getPropertyValue("--nm-hole-r")) || 0 : 0;
    const settle = startHole > 0.5 ? CLOSE_SETTLE_MS : 0;
    const duration = canAnimate ? CLOSE_MS : CLOSE_REDUCED_MS;
    const timing: KeyframeAnimationOptions = { duration, delay: settle, easing: EASE, fill: "both" };
    const run = (element: Element | null | undefined, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      const animation = element?.animate?.(keyframes, options);
      if (animation) animations.current.push(animation);
    };
    if (canAnimate) {
      // The grid (title row included) fades out and eases back; the opaque dim lifts with it.
      run(root.querySelector(".nm-content"), [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: `scale(${CLOSE_GRID_SCALE})` },
      ], timing);
      const backdrop = backdropRef.current;
      if (backdrop) run(backdrop, [{ opacity: getComputedStyle(backdrop).opacity }, { opacity: 0 }], timing);
      // The ring fades and scales back in under it (the stage has no transform of its own).
      run(stage, [
        { opacity: 0, transform: `scale(${CLOSE_RING_SCALE})` },
        { opacity: 1, transform: "scale(1)" },
      ], { ...timing, fill: "backwards" });
    } else {
      // Reduce Motion: the whole (opaque) map fades over the ring, which fades in, opacity only.
      run(root, [{ opacity: 1 }, { opacity: 0 }], timing);
      run(stage, [{ opacity: 0 }, { opacity: 1 }], { ...timing, fill: "backwards" });
    }
    // The whole ring is restored at once; the stage's fade (from 0) and the dim keep it from showing early.
    latest.current.setHiddenSegments(0);
    const total = settle + duration;
    const start = performance.now();
    const step = (time: number) => {
      const elapsed = time - start;
      if (settle > 0 && elapsed < settle) setHole(root, startHole * (1 - ease(Math.min(1, elapsed / settle))));
      if (elapsed < total) { raf.current = requestAnimationFrame(step); return; }
      onClose();
    };
    raf.current = requestAnimationFrame(step);
  }, [canAnimate, onClose, stage]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  useEffect(() => () => {
    if (raf.current != null) cancelAnimationFrame(raf.current);
    latest.current.setHiddenSegments(0);
  }, []);

  return createPortal(
    <div className="nm-root" ref={rootRef} role="dialog" aria-modal="true" aria-labelledby="nm-title" data-testid="nutrient-map" data-page-swipe-ignore>
      <div className={`nm-backdrop${canAnimate ? "" : " is-opaque"}`} ref={backdropRef} aria-hidden="true" />
      <div className="nm-content">
        <div className="nm-head">
          <div><h2 id="nm-title" className="nm-title">{t("Your nutrients today")}</h2><p className="nm-sub">{coveredText}</p></div>
          <button type="button" className="nm-close" ref={closeRef} onClick={close} aria-label={t("Close")} data-testid="nutrient-map-close">
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="nm-grid" data-testid="nutrient-map-grid">
          {segments.map((segment, index) => {
            const color = hexCss(segmentTopColor(segment.coverage, dark, segment.group));
            const status = nutrientMapStatus(segment);
            /* Earlier tiles sit above later ones: a chip still travelling to a later slot passes
             * under the tiles that have already bloomed, never over them. */
            return <div key={segment.id} className="nm-tile" style={{ zIndex: segments.length - index }} ref={(el) => { tileRefs.current[index] = el; }}>
              <button type="button" className="nm-tile-inner" style={{ "--nm-c": color, "--nm-fill": `${Math.round(Math.min(1, Math.max(0, segment.coverage)) * 100)}%` } as CSSProperties}
                aria-label={status.percent === "—"
                  ? t("{label}: no data yet", { label: t(segment.label) })
                  : t("{label}: {percent} of your target, {word}", { label: t(segment.label), percent: status.percent, word: status.word.toLowerCase() })}
                data-testid={`nutrient-map-tile-${segment.id}`} data-state={segment.state}
                onClick={() => {
                  const map = rootRef.current;
                  if (closing.current || !map) return;
                  // A tap during the opening flight: pin each chip colour's current strength inline, so the
                  // frozen copy the detail hop makes (it clones the DOM, not the animations) matches the screen.
                  map.querySelectorAll<HTMLElement>(".nm-cover").forEach((cover) => { if (cover.style.display !== "none") cover.style.opacity = getComputedStyle(cover).opacity; });
                  haptic("selection");
                  onOpenNutrient(segment.id, map);
                }}>
                <span className="nm-face nm-front"><span className="nm-label">{t(segment.label)}</span><span className="nm-pct">{status.percent}</span><span className="nm-word">{status.word}</span><span className="nm-bar" aria-hidden="true"><span className="nm-bar-fill" /></span>{canAnimate ? <span className="nm-cover" aria-hidden="true" style={{ position: "absolute", inset: 0, borderRadius: "inherit", background: color, pointerEvents: "none" }} /> : null}</span>
                <span className="nm-face nm-back" aria-hidden="true" />
              </button>
            </div>;
          })}
        </div>
      </div>
    </div>, document.body,
  );
}
