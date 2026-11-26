import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import { getNutrientReference, type NutritionProfile } from "../lib/nutrientReference";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { activeTableLabel } from "./reference/referenceState";
import { FieldIcon } from "./ui/FieldIcon";
import { MealIcon } from "./ui/MealIcon";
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

type StepTheme = "sky" | "gold" | "rose" | "emerald" | "teal" | "mint";

interface TutorialStep {
  icon: ComponentProps<typeof FieldIcon>["name"];
  theme: StepTheme;
  roleLabel: string;
  title: string;
  summary: string;
  tip?: string;
  /** Scannable real-food source pills instead of dense blocks of gray prose. */
  foodChips?: string[];
  /** Nutrients whose logged amount today is shown from real totals only. */
  featured?: NutrientId[];
}

/** Copy checked against MICRONUTRIENT_EDUCATION and NUTRIENTS. Honest
 *  nutrition guide with distinct color themes per nutrient family — zero
 *  dosing promises, zero diagnosis, real logged values only. */
const STEPS: TutorialStep[] = [
  {
    icon: "chart",
    theme: "sky",
    roleLabel: "Overview",
    title: "How Mike tracks nutrients",
    summary: "Macros (protein, carbs, fat, fiber) fuel energy and structure. Essential vitamins and minerals support bones, blood, immunity and nerves.",
    tip: "A dash (—) means no logged food reported an amount; a 0 means the source explicitly reported zero. General nutrition info, not medical advice.",
    foodChips: ["4 core macros", "30 vitamins & minerals", "— = unreported", "0 = reported zero"],
  },
  {
    icon: "sun",
    theme: "gold",
    roleLabel: "Bones & immunity",
    title: "Bone & immune pair: Vitamin D & Calcium",
    summary: "Vitamin D helps your gut absorb calcium. Together they keep bones strong and muscles firing smoothly.",
    foodChips: ["Fatty fish", "Egg yolks", "Fortified milk", "Plant drinks", "Calcium-set tofu"],
    featured: ["vitaminD", "calcium"],
  },
  {
    icon: "heart",
    theme: "rose",
    roleLabel: "Oxygen & energy",
    title: "Oxygen & energy: Iron & Vitamin B12",
    summary: "Iron carries oxygen in red blood cells while Vitamin B12 keeps red blood cells and nerves running.",
    tip: "Pairing plant iron with vitamin C (like citrus or peppers) boosts absorption.",
    foodChips: ["Lean meat", "Seafood", "Beans & lentils", "Eggs", "Dairy", "Fortified foods"],
    featured: ["iron", "vitaminB12"],
  },
  {
    icon: "leaf",
    theme: "emerald",
    roleLabel: "Repair & defense",
    title: "Cell repair & defense: Vitamin C & Folate (B9)",
    summary: "Vitamin C builds collagen and backs up immune defense. Folate helps build DNA and renew cells.",
    foodChips: ["Citrus", "Bell peppers", "Strawberries", "Broccoli", "Leafy greens", "Lentils"],
    featured: ["vitaminC", "folateDfe"],
  },
  {
    icon: "spark",
    theme: "teal",
    roleLabel: "Nerves & rhythm",
    title: "Nerves, muscles & fluids: Magnesium & Potassium",
    summary: "Magnesium powers hundreds of energy enzymes for muscles and nerves. Potassium balances fluids and heart rhythm.",
    foodChips: ["Nuts & seeds", "Potatoes", "Bananas", "Beans", "Yogurt", "Leafy greens"],
    featured: ["magnesium", "potassium"],
  },
  {
    icon: "book",
    theme: "mint",
    roleLabel: "Your dashboard",
    title: "Tap any nutrient to drill in",
    summary: "Every row compares what you logged today against the daily target for someone your age.",
    tip: "Tap any row to see which foods gave it to you today and where the daily target comes from.",
    foodChips: ["Food breakdown", "Daily targets", "Trusted sources"],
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

function coveragePercent(id: NutrientId, total: NutrientTotal | undefined, profile: NutritionProfile): number | null {
  if (!total || total.sum == null) return null;
  const ref = getNutrientReference(id, profile);
  const target = profile.referenceMode !== "general" && ref.dri && ref.driComparable && ref.dri.value > 0
    ? ref.dri.value
    : ref.fdaDailyValue && ref.dvComparable && ref.fdaDailyValue > 0
      ? ref.fdaDailyValue
      : null;
  if (!target) return null;
  return Math.round((total.sum / target) * 100);
}

/** A vibrant, tactile six-card stacked deck explaining essential nutrients. */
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
  const touchStart = useRef<{ x: number; y: number } | null>(null);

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

  useEffect(() => {
    if (!open || enterDir === null) return;
    const frame = requestAnimationFrame(() => setEnterDir(null));
    return () => cancelAnimationFrame(frame);
  }, [open, step, enterDir]);

  useEffect(() => {
    if (!open) return;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [open, step]);

  const goNext = useCallback(() => {
    if (step === STEPS.length - 1) {
      close();
      return;
    }
    setDir("next");
    setEnterDir("next");
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  }, [step, close]);

  const goBack = useCallback(() => {
    if (step === 0) return;
    setDir("prev");
    setEnterDir("prev");
    setStep((s) => Math.max(0, s - 1));
  }, [step]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (step < STEPS.length - 1) goNext();
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goBack();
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

  const onTouchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  };

  const onTouchEnd = (event: ReactTouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || event.changedTouches.length === 0) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
    if (dx < 0 && step < STEPS.length - 1) goNext();
    else if (dx > 0 && step > 0) goBack();
  };

  if (!open) return null;

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;
  const still = prefersReducedMotion();
  const bodyStyle: CSSProperties = still
    ? { transition: "none", transform: "none", opacity: 1 }
    : {
        transition: "transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease",
        transform: enterDir === "next"
          ? "translateX(28px) scale(0.97)"
          : enterDir === "prev"
            ? "translateX(-28px) scale(0.97)"
            : "translateX(0) scale(1)",
        opacity: enterDir ? 0.25 : 1,
      };

  return createPortal(
    <div className="mike-nt-layer" data-testid="nutrients-tutorial-layer" data-theme={current.theme}>
      <div
        className="mike-nt-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mike-nt-title"
        data-testid="nutrients-tutorial"
        data-theme={current.theme}
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onDialogKeyDown}
      >
        <header className="mike-nt-top">
          {isLast ? (
            <button type="button" className="mike-close-btn mike-nt-close" aria-label="Close" onClick={close}>
              <FieldIcon name="close" size={18} />
            </button>
          ) : (
            <button type="button" className="mike-nt-skip" onClick={close}>
              Skip
            </button>
          )}
          <div className="mike-nt-progress" role="presentation">
            <span
              className="mike-nt-progress-fill"
              style={{ transform: `scaleX(${(step + 1) / STEPS.length})` }}
            />
          </div>
          <p className="mike-nt-count" aria-live="polite">{step + 1} of {STEPS.length}</p>
        </header>

        <div
          className="mike-nt-scroll"
          ref={scrollRef}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {/* Physical stacked-card deck (Duolingo-inspired layered depth) */}
          <div className="mike-nt-deck" data-remaining={STEPS.length - 1 - step}>
            <div className="mike-nt-body mike-nt-card" key={step} data-dir={dir} data-step={step + 1} data-theme={current.theme} style={bodyStyle}>
              <div className="mike-nt-hero-band">
                <div className="mike-nt-emblem" aria-hidden="true">
                  {current.icon === "sun" ? (
                    <MealIcon meal="lunch" size={34} />
                  ) : current.icon === "spark" ? (
                    <MealIcon meal="snacks" size={34} />
                  ) : (
                    <FieldIcon name={current.icon} size={30} />
                  )}
                </div>
                <span className="mike-nt-role-pill">{current.roleLabel}</span>
              </div>

              <h2 id="mike-nt-title" className="mike-nt-step-title">{current.title}</h2>
              <p className="mike-nt-copy">{current.summary}</p>

              {current.tip ? (
                <p className="mike-nt-tip">{current.tip}</p>
              ) : null}

              {current.foodChips && current.foodChips.length > 0 ? (
                <div className="mike-nt-chips-block">
                  <p className="mike-nt-chips-label">
                    {current.featured ? "Rich whole-food sources" : "What you’ll see"}
                  </p>
                  <div className="mike-nt-chips">
                    {current.foodChips.map((chip) => (
                      <span key={chip} className="mike-nt-chip">{chip}</span>
                    ))}
                  </div>
                </div>
              ) : null}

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
                      const pct = coveragePercent(id, total, profile);
                      const fill = pct == null ? 0 : Math.min(1, Math.max(pct > 0 ? 0.06 : 0, pct / 100));
                      return (
                        <div className="mike-nt-today-item" key={id}>
                          <div className="mike-nt-today-row">
                            <dt>{label}</dt>
                            <dd>
                              {amount}
                              {pct != null ? <span className="mike-nt-today-pct"> · {pct}%</span> : null}
                            </dd>
                          </div>
                          <span className="mike-nt-today-track" role="presentation">
                            <span className="mike-nt-today-fill" style={{ transform: `scaleX(${fill})` }} />
                          </span>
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
                <div className="mike-nt-ref-box">
                  <p className="mike-nt-copy mike-nt-reference">Your active reference: {activeTableLabel(profile)}.</p>
                  <p className="mike-nt-today-note">General nutrition reference, not medical advice.</p>
                </div>
              ) : null}
            </div>
          </div>

          {/* Step dot indicators */}
          <div className="mike-nt-dots" aria-hidden="true">
            {STEPS.map((s, idx) => (
              <span key={s.title} className={`mike-nt-dot${idx === step ? " is-active" : idx < step ? " is-done" : ""}`} />
            ))}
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
