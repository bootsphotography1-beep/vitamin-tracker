import { useEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Food } from "../data/foodTypes";
import { formatNumber } from "../lib/format";
import { foodPhotoFor } from "../lib/foodPhotos";
import { haptic } from "../lib/haptics";
import {
  LOG_MOTION_END_MS,
  cardFrameAt,
  hapticsBetween,
  particleFramesAt,
  planHaptics,
  ringFrameAt,
  type LogMotionMode,
  type LogMotionPlan,
  type RingFrame,
} from "../lib/logRingMotion";
import { scaleFood } from "../lib/nutrition";
import { labelMeal, type PendingLogMotion } from "../state/AppStateContext";
import { MICRONUTRIENT_RING_SEGMENTS } from "./diaryNutrientPreviewModel";
import { EM_DASH } from "./macroTotalsModel";
import { useReducedMotion } from "./motion/useReducedMotion";
import { segmentTargetPoint } from "./ScoreRing3D";
import "../styles/log-ring-motion.css";

declare global {
  interface Window {
    /** Inspection hook (Playwright frame captures, design review). While an
     *  animation is running, `seek(ms)` freezes it at exactly `ms` and
     *  `seek(null)` lets it run on again. Not defined while nothing plays. */
    __mikeLogMotionSeek?: (ms: number | null) => void;
  }
}

/** A motion this much older than its first frame is not played: it belongs to a
 *  screen the person already left. */
const STALE_AFTER_MS = 600;
/** A frame this late means the app was in the background: finish silently. */
const BACKGROUND_GAP_MS = 500;
/** `?pauseLogMotion=1` starts the animation frozen at 0 ms for inspection. */
const PAUSE_PARAM = "pauseLogMotion";

/** The ring is on screen, so particles have somewhere to land. A new person's
 *  "Start with Mike" checklist can push the ring below the fold even at the top
 *  of Today: then nothing flies (the card, the count-up and the segments still
 *  play), rather than particles streaming toward an off-screen target. */
function ringInView(stage: HTMLElement | null): boolean {
  if (!stage) return false;
  const rect = stage.getBoundingClientRect();
  if (rect.height <= 0) return false;
  return rect.top >= -rect.height * 0.15 && rect.bottom <= window.innerHeight + rect.height * 0.15;
}

function pausedByQuery(): boolean {
  try {
    return new URLSearchParams(window.location.search).get(PAUSE_PARAM) === "1";
  } catch {
    return false;
  }
}

export interface LogToRingMotionProps {
  motion: PendingLogMotion;
  plan: LogMotionPlan;
  /** The `.mike-score-stage` element: particles aim at its segments. */
  stageRef: RefObject<HTMLElement | null>;
  getFood: (id: string) => Food | undefined;
  /** Called only when something visible on the ring changed (score step or a
   *  segment landing), never on every frame. */
  onFrame: (frame: RingFrame) => void;
  /** The animation ended, or a tap finished it. */
  onDone: () => void;
}

function Thumb({ photo }: { photo: string | null }) {
  if (photo) return <img className="mike-food-thumb" src={photo} alt="" />;
  return (
    <span className="mike-food-thumb is-glyph" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 19c0-7 5-12 14-13-1 9-6 14-13 14Z" />
        <path d="M5 19 12 12" />
      </svg>
    </span>
  );
}

/** The log-to-ring motion (design handoff §3): a floating food card enters from
 *  the bottom of Today, its nutrients fly into the 3D ring one by one, the score
 *  counts up and the card settles under its meal. Takes 1.6 s; a tap anywhere
 *  finishes it at once. Decorative: the save confirmation row carries the
 *  announcement. */
export function LogToRingMotion({ motion, plan, stageRef, getFood, onFrame, onDone }: LogToRingMotionProps) {
  const reduced = useReducedMotion();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dotRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const latest = useRef({ plan, reduced, onFrame, onDone });
  latest.current = { plan, reduced, onFrame, onDone };
  /* Survives a StrictMode re-run of the effect, so a dev double-mount can neither
   * restart the clock nor fire the haptics twice. */
  const clock = useRef<{
    id: string;
    t0: number | null;
    offset: number;
    previous: number;
    lastNow: number | null;
    signature: string;
  } | null>(null);

  const entry = motion.entry;
  const food = getFood(entry.foodId);
  const kcal = food ? scaleFood(food, entry.grams).energy : null;
  const kcalText = kcal == null ? `${EM_DASH} kcal` : `${formatNumber(kcal, "kcal")} kcal`;
  const portionText = `${Math.round(entry.grams * 10) / 10} g`;
  const photo = foodPhotoFor({ id: entry.foodId, name: entry.name });
  const first = cardFrameAt(0, { reduced });

  useEffect(() => {
    if (clock.current?.id !== motion.id) {
      clock.current = { id: motion.id, t0: null, offset: 0, previous: -1, lastNow: null, signature: "" };
    }
    const state = clock.current;
    const paused = pausedByQuery();
    if (
      !paused && state.t0 == null && state.previous < 0 &&
      Number.isFinite(motion.startedAt) && Date.now() - motion.startedAt > STALE_AFTER_MS
    ) {
      // Picked up too late (the screen was left and came back): skip silently.
      latest.current.onDone();
      return undefined;
    }

    const { plan: activePlan, reduced: isReduced } = latest.current;
    const stage = stageRef.current;
    const flight =
      !isReduced && activePlan.particles.length > 0 && stage?.getAttribute("data-ring") === "3d" && ringInView(stage);
    const mode: LogMotionMode = { reduced: isReduced, flight };
    const events = planHaptics(activePlan, mode);

    let frozen: number | null = paused ? 0 : null;
    let raf = 0;
    let done = false;

    const paint = (elapsed: number) => {
      const card = cardRef.current;
      if (card) {
        const frame = cardFrameAt(elapsed, mode);
        card.style.opacity = String(frame.opacity);
        card.style.transform = `translate3d(0, ${frame.translateY}px, 0) scale(${frame.scale})`;
      }
      const stageEl = stageRef.current;
      if (!flight || !card || !stageEl) return;
      /* Particles launch from the top edge of the card's resting box (its layout
       * box, not the transformed one) and fly to each segment's lit face. */
      const layer = card.offsetParent?.getBoundingClientRect();
      const origin = {
        x: (layer?.left ?? 0) + card.offsetLeft + card.offsetWidth / 2,
        y: (layer?.top ?? 0) + card.offsetTop + 4,
      };
      const rect = stageEl.getBoundingClientRect();
      const targets = activePlan.particles.map((particle) =>
        segmentTargetPoint(rect, particle.segmentIndex, MICRONUTRIENT_RING_SEGMENTS, particle.after),
      );
      for (const particle of particleFramesAt(activePlan, elapsed, mode, origin, targets)) {
        const dot = dotRefs.current[particle.index];
        if (!dot) continue;
        dot.style.opacity = String(particle.opacity);
        dot.style.transform = `translate3d(${particle.x}px, ${particle.y}px, 0) scale(${particle.scale})`;
      }
    };

    const run = (raw: number) => {
      const elapsed = Math.min(LOG_MOTION_END_MS, Math.max(0, raw));
      paint(elapsed);
      const frame = ringFrameAt(activePlan, elapsed, mode, motion.startedAt);
      if (frame.signature !== state.signature) {
        state.signature = frame.signature;
        latest.current.onFrame(frame);
      }
      for (const event of hapticsBetween(events, state.previous, elapsed)) haptic(event.kind);
      state.previous = elapsed;
    };

    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("pointerdown", onTap, true);
      document.removeEventListener("visibilitychange", onVisibility);
      if (window.__mikeLogMotionSeek === seek) delete window.__mikeLogMotionSeek;
    };

    const finish = () => {
      if (done) return;
      done = true;
      stop();
      if (cardRef.current) cardRef.current.style.opacity = "0";
      latest.current.onDone();
    };

    const tick = (now: number) => {
      raf = 0;
      if (done) return;
      if (state.lastNow != null && now - state.lastNow > BACKGROUND_GAP_MS) {
        finish();
        return;
      }
      state.lastNow = now;
      if (state.t0 == null) state.t0 = now - state.offset;
      const elapsed = now - state.t0;
      run(elapsed);
      if (elapsed >= LOG_MOTION_END_MS) {
        finish();
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const seek = (ms: number | null) => {
      if (done) return;
      if (ms == null) {
        if (frozen == null) return;
        // Run on from where the frame was frozen.
        state.offset = frozen;
        state.t0 = null;
        state.lastNow = null;
        frozen = null;
        if (!raf) raf = requestAnimationFrame(tick);
        return;
      }
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      frozen = Math.min(LOG_MOTION_END_MS, Math.max(0, ms));
      run(frozen);
    };

    /* A tap anywhere finishes the animation. The tap itself is not swallowed. */
    function onTap() {
      finish();
    }
    function onVisibility() {
      if (document.hidden) finish();
    }

    window.addEventListener("pointerdown", onTap, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.__mikeLogMotionSeek = seek;

    // The first frame (and the success haptic) is on screen at 0 ms, not a
    // frame later; the clock then runs on animation frames.
    run(0);
    if (!paused) raf = requestAnimationFrame(tick);
    return stop;
  }, [motion.id, motion.startedAt, stageRef]);

  const particles = reduced ? [] : plan.particles;
  return createPortal(
    <div className="log-motion-layer" data-testid="log-motion" aria-hidden="true">
      {particles.map((particle, index) => (
        <span
          key={particle.id}
          className="log-motion-particle"
          data-testid="log-motion-particle"
          data-nutrient={particle.id}
          ref={(node) => {
            dotRefs.current[index] = node;
          }}
        />
      ))}
      <div
        className="log-motion-card"
        data-testid="log-motion-card"
        ref={cardRef}
        style={{
          opacity: first.opacity,
          transform: `translate3d(0, ${first.translateY}px, 0) scale(${first.scale})`,
        }}
      >
        <Thumb photo={photo} />
        <span className="log-motion-copy">
          <span className="log-motion-name">{entry.name}</span>
          <span className="log-motion-sub">{portionText} · {labelMeal(entry.meal)}</span>
        </span>
        <span className="log-motion-kcal">{kcalText}</span>
      </div>
    </div>,
    document.body,
  );
}
