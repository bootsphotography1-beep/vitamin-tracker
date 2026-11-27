import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { buildProgressRow } from "./nutrientProgressModel";
import "../styles/mike-nutrients-tutorial.css";

/* ---------------------------------------------------------------------------
 * The guide is ADAPTIVE. It asks how familiar the person is with macros and
 * with micronutrients, then shows only the panels that answer earns:
 *
 *   macros    beginner → Protein/Carbs/Fat one-liners, then Fiber
 *             basics   → one "How Mike tracks macros" card
 *             advanced → straight on to the micronutrient question
 *   micros    beginner → Key vitamins & minerals, then Reading your bars
 *             basics   → one "Micronutrients in Mike" card
 *             advanced → the guide is done
 *
 * The two answers are stored as {macros, micros} under one localStorage key.
 * A question that was never answered stays null — nothing is guessed, and the
 * Daily nutrients screen keeps its fullest explanation until the person says
 * otherwise. Re-opening the guide always shows the saved answers, so a choice
 * can be changed later.
 * ------------------------------------------------------------------------ */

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

/** How well the person knows the nutrient families. */
export type NutrientsFamiliarityLevel = "beginner" | "basics" | "advanced";

/** The two saved answers. A null question was never answered. */
export interface NutrientsFamiliarity {
  macros: NutrientsFamiliarityLevel | null;
  micros: NutrientsFamiliarityLevel | null;
}

export const NUTRIENTS_FAMILIARITY_KEY = "mike:nutrients-familiarity:v1";

const FAMILIARITY_LEVELS: readonly NutrientsFamiliarityLevel[] = ["beginner", "basics", "advanced"];

/** The three answers both questions offer, in the order they are offered. */
export const NUTRIENTS_FAMILIARITY_OPTIONS: ReadonlyArray<{
  level: NutrientsFamiliarityLevel;
  label: string;
}> = [
  { level: "beginner", label: "New to them" },
  { level: "basics", label: "Know the basics" },
  { level: "advanced", label: "Track them closely" },
];

function isFamiliarityLevel(value: unknown): value is NutrientsFamiliarityLevel {
  return typeof value === "string" && (FAMILIARITY_LEVELS as readonly string[]).includes(value);
}

/** The saved answers, or two nulls when nothing was answered yet. A blocked,
 *  full or corrupt localStorage never breaks the screen. */
export function readNutrientsFamiliarity(): NutrientsFamiliarity {
  const empty: NutrientsFamiliarity = { macros: null, micros: null };
  try {
    const raw = window.localStorage.getItem(NUTRIENTS_FAMILIARITY_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<NutrientsFamiliarity> | null;
    if (!parsed || typeof parsed !== "object") return empty;
    return {
      macros: isFamiliarityLevel(parsed.macros) ? parsed.macros : null,
      micros: isFamiliarityLevel(parsed.micros) ? parsed.micros : null,
    };
  } catch {
    return empty;
  }
}

/** Saves only what was actually answered: an unanswered question stays null. */
export function saveNutrientsFamiliarity(value: NutrientsFamiliarity): void {
  try {
    window.localStorage.setItem(
      NUTRIENTS_FAMILIARITY_KEY,
      JSON.stringify({
        macros: isFamiliarityLevel(value.macros) ? value.macros : null,
        micros: isFamiliarityLevel(value.micros) ? value.micros : null,
      }),
    );
  } catch {
    // Private browsing / blocked storage: the guide still works for this visit.
  }
}

/** The level the Daily nutrients screen speaks at: the least familiar answer
 *  wins, so nothing is hidden from someone who has not answered yet. */
export function nutrientsScreenLevel(familiarity: NutrientsFamiliarity): NutrientsFamiliarityLevel {
  const answered = [familiarity.macros, familiarity.micros].filter(
    (level): level is NutrientsFamiliarityLevel => level != null,
  );
  if (answered.length === 0) return "beginner";
  if (answered.includes("beginner")) return "beginner";
  if (answered.includes("basics")) return "basics";
  return "advanced";
}

/* -------------------------------------------------------------------------- */

type Stage =
  | "ask-macros"
  | "macros-protein"
  | "macros-fiber"
  | "macros-tracking"
  | "ask-micros"
  | "micros-vitamins"
  | "micros-bars"
  | "micros-tracking";

const STAGE_HEADLINES: Record<Stage, string> = {
  "ask-macros": "How familiar are you with macros?",
  "macros-protein": "Protein, carbs and fat",
  "macros-fiber": "Fiber",
  "macros-tracking": "How Mike tracks macros",
  "ask-micros": "How familiar are you with micronutrients?",
  "micros-vitamins": "Key vitamins & minerals",
  "micros-bars": "Reading your bars",
  "micros-tracking": "Micronutrients in Mike",
};

interface PanelRow {
  /** A short name. A row without one reads as a plain sentence. */
  label?: string;
  text: string;
}

const MACRO_ROWS: PanelRow[] = [
  { label: "Protein", text: "Builds and repairs muscle, skin and hair." },
  { label: "Carbs", text: "Your body's main energy." },
  { label: "Fat", text: "Helps your body absorb vitamins A, D, E and K." },
];

const FIBER_ROWS: PanelRow[] = [
  { label: "Fiber", text: "Keeps digestion comfortable and helps you feel full." },
];

const VITAMIN_ROWS: PanelRow[] = [
  { label: "Bones", text: "Vitamin D and calcium keep bones strong." },
  { label: "Energy", text: "Iron carries oxygen and B12 supports red blood cells." },
  { label: "Nerves", text: "Magnesium and B6 support nerves and muscles." },
];

const BAR_ROWS: PanelRow[] = [
  { label: "Sources", text: "Tap a nutrient to see the foods that gave it to you." },
  { label: "Dashes", text: "A dash (—) means no logged food reported an amount." },
];

/** The macros Mike adds up, in the order the daily screen shows them. */
const MACRO_PREVIEW: ReadonlyArray<{ id: NutrientId; name: string }> = [
  { id: "protein", name: "protein" },
  { id: "carbohydrates", name: "carbs" },
  { id: "totalFat", name: "fat" },
];

/** Two real micronutrients for the compact daily-target comparison. */
const COMPARISON_NUTRIENTS: readonly NutrientId[] = ["vitaminD", "calcium"];

/** The stage that follows the current one, or null when the guide is done. */
function nextStage(
  stage: Stage,
  macros: NutrientsFamiliarityLevel | null,
  micros: NutrientsFamiliarityLevel | null,
): Stage | null {
  switch (stage) {
    case "ask-macros":
      if (macros === "beginner") return "macros-protein";
      if (macros === "basics") return "macros-tracking";
      return "ask-micros";
    case "macros-protein":
      return "macros-fiber";
    case "macros-fiber":
      return "ask-micros";
    case "macros-tracking":
      return "ask-micros";
    case "ask-micros":
      if (micros === "beginner") return "micros-vitamins";
      if (micros === "basics") return "micros-tracking";
      return null;
    case "micros-vitamins":
      return "micros-bars";
    case "micros-bars":
      return null;
    case "micros-tracking":
      return null;
  }
}

/** The stage before the current one, or null at the very start. */
function prevStage(
  stage: Stage,
  macros: NutrientsFamiliarityLevel | null,
): Stage | null {
  switch (stage) {
    case "ask-macros":
      return null;
    case "macros-protein":
      return "ask-macros";
    case "macros-fiber":
      return "macros-protein";
    case "macros-tracking":
      return "ask-macros";
    case "ask-micros":
      if (macros === "beginner") return "macros-fiber";
      if (macros === "basics") return "macros-tracking";
      return "ask-macros";
    case "micros-vitamins":
      return "ask-micros";
    case "micros-bars":
      return "micros-vitamins";
    case "micros-tracking":
      return "ask-micros";
  }
}

/** Every stage of the path, so the progress bar can show where the person is.
 *  An unanswered question is shown with its longest branch, so the bar only
 *  ever grows as the path narrows. */
function stageChain(
  macros: NutrientsFamiliarityLevel | null,
  micros: NutrientsFamiliarityLevel | null,
): Stage[] {
  const chain: Stage[] = ["ask-macros"];
  if (macros === "beginner" || macros === null) chain.push("macros-protein", "macros-fiber");
  else if (macros === "basics") chain.push("macros-tracking");
  chain.push("ask-micros");
  if (micros === "beginner" || micros === null) chain.push("micros-vitamins", "micros-bars");
  else if (micros === "basics") chain.push("micros-tracking");
  return chain;
}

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

/** The adaptive nutrients guide: two questions, then only the panels the
 *  answers earn. Every panel is one headline and up to three short rows. */
export function EssentialNutrientsTutorial({
  open,
  onClose,
  totals,
  profile,
  returnFocusRef,
}: EssentialNutrientsTutorialProps) {
  const [stage, setStage] = useState<Stage>("ask-macros");
  const [answers, setAnswers] = useState<NutrientsFamiliarity>({ macros: null, micros: null });
  const [prevOpen, setPrevOpen] = useState(open);
  const [focusIndex, setFocusIndex] = useState(0);
  const [dir, setDir] = useState<Direction>("next");
  const [enterDir, setEnterDir] = useState<Direction | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headlineRef = useRef<HTMLHeadingElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const restoreRef = useRef<HTMLElement | null>(null);
  const openedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setStage("ask-macros");
      setAnswers(readNutrientsFamiliarity());
      setDir("next");
      setEnterDir(null);
    }
  }

  const close = useCallback(() => {
    markNutrientsTutorialSeen();
    onClose();
  }, [onClose]);

  /** Capture return focus and focus the dialog on open without flushing a
   *  stale closing panel frame before resetting to the first question. */
  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      restoreRef.current?.focus({ preventScroll: true });
      restoreRef.current = null;
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    restoreRef.current = active && active !== document.body ? active : (returnFocusRef?.current ?? null);
    if (openedRef.current) return;
    openedRef.current = true;
    dialogRef.current?.focus({ preventScroll: true });
  }, [open, returnFocusRef]);

  useEffect(() => {
    if (!open || enterDir === null) return;
    const frame = requestAnimationFrame(() => setEnterDir(null));
    return () => cancelAnimationFrame(frame);
  }, [open, stage, enterDir]);

  useEffect(() => {
    if (!open) return;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [open, stage]);

  // The panel headline takes the focus on every move, so the person always
  // lands on the new title rather than on a stale control.
  useEffect(() => {
    if (!open) return;
    headlineRef.current?.focus({ preventScroll: true });
  }, [open, stage]);

  // The answer rows are a radio group: the saved answer is the one that can
  // be reached with Tab, and the arrow keys only move the focus.
  useEffect(() => {
    if (!open) return;
    const saved = stage === "ask-macros" ? answers.macros : stage === "ask-micros" ? answers.micros : null;
    const index = NUTRIENTS_FAMILIARITY_OPTIONS.findIndex((option) => option.level === saved);
    setFocusIndex(index >= 0 ? index : 0);
  }, [open, stage, answers]);

  const goNext = useCallback(() => {
    // A question is answered by choosing, never by moving past it: a swipe or
    // an arrow key can never skip an unanswered question.
    if (stage === "ask-macros" || stage === "ask-micros") return;
    const next = nextStage(stage, answers.macros, answers.micros);
    if (!next) {
      close();
      return;
    }
    setDir("next");
    setEnterDir("next");
    setStage(next);
  }, [stage, answers, close]);

  const goBack = useCallback(() => {
    const prev = prevStage(stage, answers.macros);
    if (!prev) return;
    setDir("prev");
    setEnterDir("prev");
    setStage(prev);
  }, [stage, answers]);

  /** An answer is saved the moment it is given, and the guide moves on. */
  const choose = useCallback(
    (topic: "macros" | "micros", level: NutrientsFamiliarityLevel) => {
      const nextAnswers: NutrientsFamiliarity = { ...answers, [topic]: level };
      setAnswers(nextAnswers);
      saveNutrientsFamiliarity(nextAnswers);
      const next = nextStage(stage, nextAnswers.macros, nextAnswers.micros);
      if (!next) {
        close();
        return;
      }
      setDir("next");
      setEnterDir("next");
      setStage(next);
    },
    [answers, stage, close],
  );

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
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

  /** The arrow keys move between the answers without choosing one. */
  const onOptionsKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    if (key !== "ArrowRight" && key !== "ArrowDown" && key !== "ArrowLeft" && key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    const count = NUTRIENTS_FAMILIARITY_OPTIONS.length;
    const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
    const next = (focusIndex + step + count) % count;
    setFocusIndex(next);
    optionRefs.current[next]?.focus();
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
    if (dx < 0) goNext();
    else if (dx > 0) goBack();
  };

  /** The real logged macros of the selected day, when the day has any. */
  const macroPreview = useMemo(() => {
    const parts: string[] = [];
    for (const macro of MACRO_PREVIEW) {
      const sum = totals[macro.id]?.sum;
      if (sum == null) continue;
      parts.push(`${formatAmountWithUnit(sum, NUTRIENT_MAP[macro.id].unit)} ${macro.name}`);
    }
    return parts.length > 0 ? `Today: ${parts.join(" · ")}` : null;
  }, [totals]);

  /** Two real daily-target comparisons, exactly as the list reads them. */
  const comparisonRows = useMemo(() => {
    const rows: PanelRow[] = [];
    for (const id of COMPARISON_NUTRIENTS) {
      const total = totals[id];
      if (!total) continue;
      const row = buildProgressRow(id, total, profile);
      rows.push({ label: row.label, text: row.amountText });
    }
    return rows;
  }, [totals, profile]);

  if (!open) return null;

  const isQuestion = stage === "ask-macros" || stage === "ask-micros";
  const topic = stage === "ask-macros" ? "macros" : "micros";
  const saved = stage === "ask-macros" ? answers.macros : answers.micros;
  const isLast = nextStage(stage, answers.macros, answers.micros) === null;
  const canGoBack = prevStage(stage, answers.macros) !== null;

  const chain = stageChain(answers.macros, answers.micros);
  const stageIndex = Math.max(0, chain.indexOf(stage));
  const progress = (stageIndex + 1) / chain.length;

  let rows: PanelRow[] = [];
  if (stage === "macros-protein") rows = MACRO_ROWS;
  else if (stage === "macros-fiber") rows = FIBER_ROWS;
  else if (stage === "macros-tracking") {
    rows = [
      { text: "Mike adds up the protein, carbs and fat in the food you log, then compares them with your daily target." },
    ];
    if (macroPreview) rows.push({ text: macroPreview });
  } else if (stage === "micros-vitamins") rows = VITAMIN_ROWS;
  else if (stage === "micros-bars") rows = BAR_ROWS;
  else if (stage === "micros-tracking") {
    rows = [{ text: "Bars compare logged foods to daily targets. — means unreported." }, ...comparisonRows];
  }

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
    <div className="mike-nt-layer" data-testid="nutrients-tutorial-layer">
      <div
        className="mike-nt-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mike-nt-title"
        data-testid="nutrients-tutorial"
        data-stage={stage}
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onDialogKeyDown}
      >
        <header className="mike-nt-top">
          <button type="button" className="mike-nt-skip" onClick={close}>
            {isLast ? "Close" : "Skip"}
          </button>
          <div className="mike-nt-progress" role="presentation">
            <span className="mike-nt-progress-fill" style={{ transform: `scaleX(${progress})` }} />
          </div>
        </header>

        <div
          className="mike-nt-scroll"
          ref={scrollRef}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="mike-nt-panel" key={stage} data-dir={dir} data-stage={stage} style={bodyStyle}>
            <h2 id="mike-nt-title" className="mike-nt-headline" tabIndex={-1} ref={headlineRef}>
              {STAGE_HEADLINES[stage]}
            </h2>

            {isQuestion ? (
              <div
                className="mike-nt-options"
                role="radiogroup"
                aria-labelledby="mike-nt-title"
                onKeyDown={onOptionsKeyDown}
              >
                {NUTRIENTS_FAMILIARITY_OPTIONS.map((option, index) => (
                  <button
                    key={option.level}
                    type="button"
                    role="radio"
                    aria-checked={saved === option.level}
                    tabIndex={index === focusIndex ? 0 : -1}
                    className="mike-nt-option"
                    ref={(element) => {
                      optionRefs.current[index] = element;
                    }}
                    onClick={() => choose(topic, option.level)}
                  >
                    <span className="mike-nt-option-label">{option.label}</span>
                    <span className="mike-nt-option-mark" aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : (
              <ul className="mike-nt-rows">
                {rows.map((row, index) => (
                  <li
                    className="mike-nt-row"
                    key={`${row.label ?? "line"}-${index}`}
                  >
                    {row.label ? <span className="mike-nt-row-label">{row.label}</span> : null}
                    <span className="mike-nt-row-text">{row.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <footer className={`mike-nt-actions${isQuestion ? "" : " has-primary"}`}>
          <button
            type="button"
            className="mike-nt-btn mike-nt-btn-quiet"
            onClick={goBack}
            disabled={!canGoBack}
          >
            Back
          </button>
          {isQuestion ? null : (
            <button type="button" className="mike-nt-btn mike-nt-btn-primary" onClick={goNext}>
              {isLast ? "Done" : "Next"}
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
