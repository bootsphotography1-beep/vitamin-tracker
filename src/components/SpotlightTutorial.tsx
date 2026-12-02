import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../lib/haptics";
import { MikeFigure, type MikeFigureExpression } from "./motion/MikeFigure";
import { SCORE_NUTRIENT_IDS } from "./diaryNutrientPreviewModel";

interface TutorialStep {
  /** `data-tour` anchor on the Today screen. Missing anchors show the card without a spotlight. */
  target: string;
  pose: MikeFigureExpression;
  title: string;
  body: string;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    target: '[data-tour="score-ring"]',
    pose: "wave",
    title: "Meet your micronutrient score",
    body: `Hi, I’m Mike. Each segment is one of ${SCORE_NUTRIENT_IDS.length} vitamins and minerals. Macro apps stop at calories — we go all the way down.`,
  },
  {
    target: '[data-tour="calories-macros"]',
    pose: "happy",
    title: "Calories and macros, still here",
    body: "Calories left for today, plus protein, carbs and fat — right under your score, no digging.",
  },
  {
    target: '[data-tour="log-plus"]',
    pose: "celebrate",
    title: "Log in two taps",
    body: "Tap + to log. Foods you always pick — like your guac cups — show up first.",
  },
];

const RING_PAD = 6;
/** Roughly how tall Mike and his bubble stand, used to pick a side. */
const GUIDE_ROOM = 250;
/** Where a target is scrolled to, below the app header. */
const TARGET_TOP = 104;

interface SpotRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type Placement = "below" | "above" | "dock";

export interface SpotlightTutorialProps {
  /** Called once, after Skip or after the last step. */
  onFinish: () => void;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The nearest ancestor that actually scrolls (the app scrolls an inner
 *  viewport, not the window). */
function scrollParent(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    node = node.parentElement;
  }
  return null;
}

/** Bring the step's target near the top of the screen so Mike has room to
 *  stand under it. Fixed controls (the + button) are already in view. */
function bringIntoView(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const viewport = window.innerHeight;
  if (rect.top >= TARGET_TOP - 20 && rect.bottom <= viewport - GUIDE_ROOM) return;
  const scroller = scrollParent(element);
  if (!scroller || typeof scroller.scrollBy !== "function") return;
  scroller.scrollBy({ top: rect.top - TARGET_TOP, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

/**
 * The post-onboarding tour, replayable from You → Help.
 *
 * Nothing on screen is greyed out. Each step scrolls its part of Today into
 * view, draws a quiet ring around it, and Mike stands right beside it with a
 * speech bubble that holds the words and the Skip / Next buttons. Taps outside
 * the bubble are absorbed so the app underneath can't change mid-tour.
 */
export function SpotlightTutorial({ onFinish }: SpotlightTutorialProps) {
  const [index, setIndex] = useState(0);
  const [spot, setSpot] = useState<SpotRect | null>(null);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const nextRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const finishedRef = useRef(false);
  const step = TUTORIAL_STEPS[index];
  const isLast = index === TUTORIAL_STEPS.length - 1;

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinish();
  }, [onFinish]);

  const measure = useCallback(() => {
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    const element = document.querySelector<HTMLElement>(step.target);
    if (!element) {
      setSpot(null);
      return;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSpot(null);
      return;
    }
    setSpot({
      top: rect.top - RING_PAD,
      left: rect.left - RING_PAD,
      width: rect.width + RING_PAD * 2,
      height: rect.height + RING_PAD * 2,
    });
  }, [step.target]);

  useLayoutEffect(() => {
    const element = document.querySelector<HTMLElement>(step.target);
    if (element) bringIntoView(element);
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure, step.target]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish]);

  const skip = () => {
    haptic("light");
    finish();
  };

  const next = () => {
    haptic("light");
    if (isLast) {
      finish();
      return;
    }
    setIndex((current) => current + 1);
  };

  // Mike stands under the target when there is room, above it otherwise,
  // and sits above the tab bar when there is nothing to point at.
  let placement: Placement = "dock";
  if (spot) {
    const roomBelow = viewport.height - (spot.top + spot.height);
    placement = roomBelow >= GUIDE_ROOM || roomBelow >= spot.top ? "below" : "above";
  }
  const guideStyle =
    placement === "below" && spot
      ? { top: Math.min(spot.top + spot.height + 12, viewport.height - GUIDE_ROOM) }
      : placement === "above" && spot
        ? { bottom: viewport.height - spot.top + 12 }
        : undefined;
  // Mike stands on whichever side is closer to what he's talking about.
  const mikeRight = Boolean(spot && spot.left + spot.width / 2 > viewport.width * 0.6);

  return createPortal(
    <div className="mike-tour" data-testid="spotlight-tutorial" data-placement={placement}>
      <div className="mike-tour-shield" aria-hidden="true" />
      {spot ? (
        <div
          className="mike-tour-ring"
          data-testid="spotlight-ring"
          aria-hidden="true"
          style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }}
        />
      ) : null}
      <div
        className={`mike-tour-guide is-${placement}${mikeRight ? " is-mike-right" : ""}`}
        style={guideStyle}
        key={index}
      >
        <MikeFigure expression={step.pose} size={78} className="mike-tour-figure" />
        <section
          className="mike-tour-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-testid="spotlight-card"
          data-step={index + 1}
        >
          <p className="mike-tour-count">{index + 1} of {TUTORIAL_STEPS.length}</p>
          <h2 id={titleId} className="mike-tour-title">{step.title}</h2>
          <p className="mike-tour-body">{step.body}</p>
          <div className="mike-tour-actions">
            <button type="button" className="mike-tour-skip" data-testid="spotlight-skip" onClick={skip}>
              Skip tour
            </button>
            <button
              ref={nextRef}
              type="button"
              className="mike-tour-next"
              data-testid="spotlight-next"
              onClick={next}
            >
              {isLast ? "Start logging" : "Next"}
            </button>
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}
