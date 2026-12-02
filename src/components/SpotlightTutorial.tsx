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
    target: '[data-tour="midday-checkin"]',
    pose: "curious",
    title: "How do you feel at midday?",
    body: "Around lunchtime I’ll ask with one tap. In a few weeks I’ll show which nutrients actually move your energy.",
  },
  {
    target: '[data-tour="log-plus"]',
    pose: "celebrate",
    title: "Log in two taps",
    body: "Tap + to log. Foods you always pick — like your guac cups — show up first.",
  },
];

const HOLE_PAD = 6;

interface HoleRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface SpotlightTutorialProps {
  /** Called once, after Skip or after the last step. */
  onFinish: () => void;
}

/**
 * Four-step spotlight coach marks shown once after onboarding and replayable
 * from You → Help. Each step highlights one area of the Today screen, shows a
 * Mike pose, and offers Skip / Next.
 */
export function SpotlightTutorial({ onFinish }: SpotlightTutorialProps) {
  const [index, setIndex] = useState(0);
  const [hole, setHole] = useState<HoleRect | null>(null);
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
    const element = document.querySelector<HTMLElement>(step.target);
    if (!element) {
      setHole(null);
      return;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setHole(null);
      return;
    }
    setHole({
      top: rect.top - HOLE_PAD,
      left: rect.left - HOLE_PAD,
      width: rect.width + HOLE_PAD * 2,
      height: rect.height + HOLE_PAD * 2,
    });
  }, [step.target]);

  useLayoutEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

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

  const scrimStyle = hole
    ? undefined
    : { background: "color-mix(in srgb, var(--mike-ink) 40%, transparent)" };

  return createPortal(
    <div className="mike-tour" data-testid="spotlight-tutorial">
      {hole ? (
        <div
          className="mike-tour-hole"
          data-testid="spotlight-hole"
          aria-hidden="true"
          style={{ top: hole.top, left: hole.left, width: hole.width, height: hole.height }}
        />
      ) : (
        <div className="mike-tour-scrim" aria-hidden="true" style={scrimStyle} />
      )}
      <section
        className="mike-tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="spotlight-card"
        data-step={index + 1}
      >
        <div className="mike-tour-top">
          <MikeFigure expression={step.pose} size={54} className="mike-tour-figure" />
          <p className="mike-tour-count">{index + 1} of {TUTORIAL_STEPS.length}</p>
        </div>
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
    </div>,
    document.body,
  );
}
