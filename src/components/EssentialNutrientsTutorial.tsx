import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { activeTableLabel } from "./reference/referenceState";
import { FieldIcon } from "./ui/FieldIcon";
import "../styles/mike-nutrients-tutorial.css";

/** One small durable flag: the guide auto-opens once, then stays available
 *  from its own button. A blocked/full localStorage never breaks the sheet. */
export const NUTRIENTS_TUTORIAL_SEEN_KEY = "mike:nutrients-tutorial-seen:v1";

export function hasSeenNutrientsTutorial(): boolean {
  try {
    return window.localStorage.getItem(NUTRIENTS_TUTORIAL_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markNutrientsTutorialSeen(): void {
  try {
    window.localStorage.setItem(NUTRIENTS_TUTORIAL_SEEN_KEY, "1");
  } catch {
    // Private browsing / blocked storage: the sheet still works for this visit.
  }
}

interface TutorialStep {
  icon: ComponentProps<typeof FieldIcon>["name"];
  title: string;
  body: string[];
  /** Nutrients whose logged amount today is shown from real totals only. */
  featured?: NutrientId[];
}

/** Copy checked against MICRONUTRIENT_EDUCATION and NUTRIENTS. No supplement
 *  dosing, no treatment promise, no diagnosis — just what each pair does and
 *  where it is found in real food. */
const STEPS: TutorialStep[] = [
  {
    icon: "chart",
    title: "How Mike tracks nutrients",
    body: [
      "Macros — protein, carbs, fat and fiber — fuel energy and build structure.",
      "Essential micronutrients — vitamins and minerals — support bones, blood, immunity and nerves.",
      "A dash (—) means no logged food reported an amount; a 0 means the food source explicitly reported zero. General nutrition info, not medical advice.",
    ],
  },
  {
    icon: "sun",
    title: "Bone & immune pair: Vitamin D & Calcium",
    body: [
      "Vitamin D helps your gut absorb calcium. Together they support bones and muscles.",
      "Real food sources: fatty fish, egg yolks, fortified milk or plant drinks, dairy, and calcium-set tofu.",
    ],
    featured: ["vitaminD", "calcium"],
  },
  {
    icon: "heart",
    title: "Oxygen & energy: Iron & Vitamin B12",
    body: [
      "Iron carries oxygen in red blood cells. Vitamin B12 supports red blood cells and nerves.",
      "Tip: vitamin C from plant foods improves iron absorption.",
      "Real food sources: meat, seafood, beans, lentils, eggs, dairy and fortified foods.",
    ],
    featured: ["iron", "vitaminB12"],
  },
  {
    icon: "leaf",
    title: "Cell repair & defense: Vitamin C & Folate (B9)",
    body: [
      "Vitamin C builds collagen and supports immunity. Folate helps make DNA and supports cell division.",
      "Real food sources: citrus, peppers, strawberries, broccoli, leafy greens, beans and lentils.",
    ],
    featured: ["vitaminC", "folateDfe"],
  },
  {
    icon: "spark",
    title: "Nerves, muscles & fluids: Magnesium & Potassium",
    body: [
      "Magnesium powers energy enzymes and supports normal muscle and nerve function. Potassium balances fluids and heart rhythm.",
      "Real food sources: nuts, seeds, potatoes, bananas, beans, yogurt and leafy greens.",
    ],
    featured: ["magnesium", "potassium"],
  },
  {
    icon: "book",
    title: "Tap any nutrient to drill in",
    body: [
      "Every row shows your daily coverage against your active reference table — FDA Daily Value or NASEM DRI.",
      "Tap a nutrient to see which foods contributed today and read the NIH and NASEM sources behind it.",
    ],
  },
];

type Direction = "next" | "prev";

export interface EssentialNutrientsTutorialProps {
  open: boolean;
  onClose: () => void;
  /** The selected day's real totals — never synthesised numbers. */
  totals: Record<NutrientId, NutrientTotal>;
  profile: NutritionProfile;
  /** Focus returns to the trigger (or the page heading) when the sheet closes. */
  returnFocusRef?: RefObject<HTMLElement>;
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** A six-step modal sheet explaining the essential nutrients. It owns its own
 *  step and direction, and reports only close back to the screen. */
export function EssentialNutrientsTutorial({
  open,
  onClose,
  totals,
  profile,
  returnFocusRef,
}: EssentialNutrientsTutorialProps) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<Direction>("next");
  const [enterDir, setEnterDir] = useState<Direction | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    markNutrientsTutorialSeen();
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement as HTMLElement | null;
    restoreRef.current = active && active !== document.body ? active : (returnFocusRef?.current ?? null);
    setStep(0);
    setDir("next");
    setEnterDir(null);
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      restoreRef.current?.focus({ preventScroll: true });
      restoreRef.current = null;
    };
  }, [open, returnFocusRef]);

  // The new step renders at a small offset, then settles to zero on the next
  // frame. No startViewTransition, no snap-back, and the direction follows
  // the person's Back/Next or swipe intent.
  useEffect(() => {
    if (!open || enterDir === null) return;
    const frame = requestAnimationFrame(() => setEnterDir(null));
    return () => cancelAnimationFrame(frame);
  }, [open, step, enterDir]);

  useEffect(() => {
    if (!open) return;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [open, step]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const goNext = () => {
    if (step === STEPS.length - 1) {
      close();
      return;
    }
    setDir("next");
    setEnterDir("next");
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const goBack = () => {
    if (step === 0) return;
    setDir("prev");
    setEnterDir("prev");
    setStep((s) => Math.max(0, s - 1));
  };

  if (!open) return null;

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;
  const still = prefersReducedMotion();
  const bodyStyle: CSSProperties = still
    ? { transition: "none", transform: "none", opacity: 1 }
    : {
        transition: "transform 200ms var(--mike-ease), opacity 200ms ease",
        transform: enterDir === "next" ? "translateX(14px)" : enterDir === "prev" ? "translateX(-14px)" : "translateX(0)",
        opacity: enterDir ? .82 : 1,
      };

  return createPortal(
    <div className="mike-nt-layer" data-testid="nutrients-tutorial-layer">
      <div
        className="mike-nt-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mike-nt-title"
        data-testid="nutrients-tutorial"
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onDialogKeyDown}
      >
        <header className="mike-nt-top">
          <p className="mike-nt-count" aria-live="polite">{step + 1} of {STEPS.length}</p>
          <button type="button" className="mike-nt-skip" onClick={close}>
            {isLast ? "Close" : "Skip"}
          </button>
        </header>

        <div className="mike-nt-progress" role="presentation">
          <span
            className="mike-nt-progress-fill"
            style={{ transform: `scaleX(${(step + 1) / STEPS.length})` }}
          />
        </div>

        <div className="mike-nt-scroll" ref={scrollRef}>
          <div className="mike-nt-body" key={step} data-dir={dir} data-step={step + 1} style={bodyStyle}>
            <div className="mike-nt-emblem" aria-hidden="true">
              <FieldIcon name={current.icon} size={24} />
            </div>
            <h2 id="mike-nt-title" className="mike-nt-step-title">{current.title}</h2>
            {current.body.map((text) => (
              <p key={text} className="mike-nt-copy">{text}</p>
            ))}

            {current.featured ? (
              <div className="mike-nt-today" aria-label="Your logged amounts today">
                <p className="mike-nt-today-title">In your diary today</p>
                <dl className="mike-nt-today-list">
                  {current.featured.map((id) => {
                    const total = totals[id];
                    const amount = formatAmountWithUnit(
                      total?.sum ?? null,
                      total?.unit ?? NUTRIENT_MAP[id].unit,
                    );
                    const label = total?.label ?? NUTRIENT_MAP[id].label;
                    return (
                      <div className="mike-nt-today-row" key={id}>
                        <dt>{label}</dt>
                        <dd>{amount}</dd>
                      </div>
                    );
                  })}
                </dl>
                <p className="mike-nt-today-note">
                  0 = reported zero in logged foods · — = not reported (never guessed). General nutrition info, not medical advice.
                </p>
              </div>
            ) : null}

            {isLast ? (
              <>
                <p className="mike-nt-copy mike-nt-reference">Your active reference: {activeTableLabel(profile)}.</p>
                <p className="mike-nt-today-note">General nutrition reference, not medical advice.</p>
              </>
            ) : null}
          </div>
        </div>

        <footer className="mike-nt-actions">
          <button
            type="button"
            className="mike-nt-btn mike-nt-btn-quiet"
            onClick={goBack}
            disabled={step === 0}
          >
            Back
          </button>
          <button type="button" className="mike-nt-btn mike-nt-btn-primary" onClick={goNext}>
            {isLast ? "Explore my nutrients" : "Next"}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
