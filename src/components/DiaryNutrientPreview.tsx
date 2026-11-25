import { useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import type { DiaryNutrientPreviewModel, DiaryPreviewReading, DiaryTargetBar } from "./diaryNutrientPreviewModel";
import "../styles/mike-daily-flow.css";

/** The Diary's swipeable daily-nutrient console (Cronometer target-bar clarity
 *  × Mike's open-canvas hairline aesthetic). Always reflects TOTAL LOGGED for
 *  the selected day. */
export interface DiaryNutrientPreviewProps {
  model: DiaryNutrientPreviewModel;
  hasEntries: boolean;
  referenceLabel: string;
  usesDri?: boolean;
  /** Open the full nutrient list for the selected day. */
  onSeeAll: () => void;
}

const SLIDE_COUNT = 2;
const SWIPE_THRESHOLD = 36;
/** A drag must be clearly horizontal — tiny diagonal jitter is not a swipe. */
const SWIPE_DIRECTION_RATIO = 1.2;

type SlideDirection = "next" | "prev";

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function useAnimatedKcal(energyText: string, hasEntries: boolean): string {
  const numericTarget = useMemo(() => {
    if (!hasEntries || energyText.startsWith("—")) return null;
    const match = /^([\d,]+)\s*kcal$/i.exec(energyText.trim());
    if (!match) return null;
    const parsed = Number(match[1].replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }, [energyText, hasEntries]);

  const [shown, setShown] = useState<number | null>(numericTarget);
  const currentRef = useRef<number | null>(numericTarget);

  useEffect(() => {
    if (numericTarget === null || currentRef.current === null || prefersReducedMotion()) {
      currentRef.current = numericTarget;
      setShown(numericTarget);
      return;
    }
    const startVal = currentRef.current;
    if (startVal === numericTarget) return;
    const startTime = performance.now();
    const duration = 260;
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Cubic ease-out matching Duolingo's crisp counter settle.
      const eased = 1 - Math.pow(1 - t, 3);
      const val = Math.round(startVal + (numericTarget - startVal) * eased);
      currentRef.current = val;
      setShown(val);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [numericTarget]);

  if (shown === null || numericTarget === null) return energyText;
  return `${shown.toLocaleString("en-US")} kcal`;
}

function TargetBarRow({ bar }: { bar: DiaryTargetBar }) {
  const nbspText = bar.text.replace(/ (kcal|g)\b/g, "\u00A0$1");
  return (
    <div className="mike-target-bar-row" data-macro={bar.id}>
      <div className="mike-target-bar-head">
        <span className="mike-target-bar-name">
          <strong>{bar.label}</strong>
          <span className="mike-target-bar-amount">{bar.text.startsWith("—") ? ` · ${nbspText}` : ` — ${nbspText}`}</span>
        </span>
        <span className={`mike-target-bar-pct${bar.overTarget ? " is-over" : ""}`}>
          {bar.percent == null ? "—" : `${bar.percent}%`}
        </span>
      </div>
      <span className="mike-target-bar-track" role="presentation">
        <span
          className={`mike-target-bar-fill is-${bar.slug}`}
          style={{ transform: `scaleX(${bar.fillPercent / 100})` }}
        />
      </span>
    </div>
  );
}

function ReadingCell({ reading }: { reading: DiaryPreviewReading }) {
  return (
    <div
      className="mike-daily-reading"
      data-nutrient={reading.id}
      data-status={reading.status}
      data-partial={reading.partial ? "true" : undefined}
      title={reading.partial ? "Partial food data" : undefined}
    >
      <p className="mike-daily-reading-label">{reading.label}</p>
      <p className="mike-daily-reading-amount" title={reading.text}>
        {reading.text}
      </p>
      <span className="mike-daily-reading-track" role="presentation">
        <span
          className={`mike-daily-reading-fill is-${reading.status}`}
          style={{ transform: `scaleX(${Math.max(reading.fill, reading.fill > 0 ? .04 : 0)})` }}
        />
      </span>
    </div>
  );
}

export function DiaryNutrientPreview({ model, hasEntries, referenceLabel, usesDri = false, onSeeAll }: DiaryNutrientPreviewProps) {
  const [slide, setSlide] = useState(0);
  const [slideDir, setSlideDir] = useState<SlideDirection>("next");
  const [enterDir, setEnterDir] = useState<SlideDirection | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const allReadings = [...model.readings, ...model.extendedReadings];
  const isEmptyEnergy = !hasEntries || model.energyText.startsWith("—");
  const animatedEnergyText = useAnimatedKcal(model.energyText, hasEntries);
  const energyAriaLabel = isEmptyEnergy ? "No calories logged" : `${model.energyText} logged`;

  // The new slide renders at a small offset in the travel direction, then
  // settles to zero on the next frame: a clean directional hand-off with no
  // snap-back. Vertical scrolling stays native (touch-action: pan-y below).
  useEffect(() => {
    if (enterDir === null) return;
    const frame = requestAnimationFrame(() => setEnterDir(null));
    return () => cancelAnimationFrame(frame);
  }, [enterDir, slide]);

  const goToSlide = (next: number) => {
    const target = Math.max(0, Math.min(SLIDE_COUNT - 1, next));
    if (target === slide) return;
    const direction: SlideDirection = target > slide ? "next" : "prev";
    setSlideDir(direction);
    setEnterDir(direction);
    setSlide(target);
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) return;
    // Pager controls keep their button behaviour; only the console swipes.
    if ((event.target as HTMLElement).closest("button")) return;
    const t = event.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  };

  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || event.changedTouches.length === 0) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // Ignore tiny jitter and mostly-vertical scrolls; pan-y is the browser's job.
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * SWIPE_DIRECTION_RATIO) return;
    goToSlide(dx < 0 ? slide + 1 : slide - 1);
  };

  const still = prefersReducedMotion();
  const slideStyle: CSSProperties = still
    ? { transition: "none", transform: "none", opacity: 1 }
    : {
        transition: "transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease",
        transform: enterDir === "next" ? "translateX(22px)" : enterDir === "prev" ? "translateX(-22px)" : "translateX(0)",
        opacity: enterDir ? 0.3 : 1,
      };

  return (
    <section
      className="mike-daily-card"
      aria-label="Daily nutrients"
      data-testid="diary-nutrient-preview"
      data-page-swipe-ignore
      style={{ touchAction: "pan-y", overscrollBehaviorX: "contain" }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="mike-daily-card-head">
        <button
          type="button"
          className="mike-daily-card-targets-btn"
          onClick={onSeeAll}
        >
          <span className="mike-daily-card-kicker">Targets</span>
          <span className="mike-daily-card-chevron" aria-hidden="true">›</span>
        </button>
        <p
          className={`mike-daily-card-kcal mike-daily-card-kcal--inline${isEmptyEnergy ? " is-empty" : ""}`}
          data-testid="diary-total-logged-badge"
          aria-label={energyAriaLabel}
        >
          {isEmptyEnergy ? (
            <span>No calories logged</span>
          ) : (
            <>
              {animatedEnergyText.replace(/ kcal$/, "")} <span>kcal</span>
            </>
          )}
        </p>
      </div>
      <p className="mike-daily-card-macros mike-daily-card-macros--inline">
        {model.macroLine.split(" · ").map((seg, idx) => (
          <span key={idx} className="mike-macro-token">
            {idx > 0 ? <span className="mike-macro-sep" aria-hidden="true">· </span> : null}
            {seg.replace(/ g$/, "\u00A0g")}
          </span>
        ))}
      </p>

      <div className="mike-dnp-slide" data-dir={slideDir} style={slideStyle}>
        {slide === 0 ? (
          <div className="mike-target-bars" data-testid="diary-slide-macros">
            {model.targetBars.map((bar) => (
              <TargetBarRow key={bar.id} bar={bar} />
            ))}
            {usesDri && !model.usesPersonalizedTargets ? (
              <p className="mike-daily-reference">
                DRI Carbs (130 g RDA) is an adult minimum; Protein (50 g) is the 10% AMDR lower bound and Fat (78 g) is the 35% AMDR upper limit of a 2,000 kcal reference.
              </p>
            ) : null}
          </div>
        ) : (
          <div className="mike-daily-micros-slide" data-testid="diary-slide-micros">
            <div className="mike-daily-card-readings mike-daily-card-readings--micro">
              {allReadings.map((reading) => (
                <ReadingCell key={reading.id} reading={reading} />
              ))}
            </div>
            <div className="mike-daily-card-foot">
              <p className="mike-daily-reference">{referenceLabel}</p>
              {!hasEntries || model.hasMissingAmounts ? (
                <p className="mike-daily-reference">
                  {hasEntries ? "A dash means no foods reported an amount." : "Nothing logged for this day yet."}
                </p>
              ) : null}
            </div>
          </div>
        )}
      </div>

      <div className="mike-carousel-pager" role="group" aria-label="Daily summary pages">
        <button
          type="button"
          className="mike-carousel-arrow"
          aria-label="Previous summary view"
          disabled={slide === 0}
          onClick={() => goToSlide(slide - 1)}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div className="mike-carousel-dots">
          <button
            type="button"
            className={`mike-carousel-dot${slide === 0 ? " is-active" : ""}`}
            aria-label="Energy and macronutrients"
            aria-current={slide === 0 ? "true" : undefined}
            onClick={() => goToSlide(0)}
          />
          <button
            type="button"
            className={`mike-carousel-dot${slide === 1 ? " is-active" : ""}`}
            aria-label="Highlighted vitamins and minerals"
            aria-current={slide === 1 ? "true" : undefined}
            onClick={() => goToSlide(1)}
          />
        </div>
        <button
          type="button"
          className="mike-carousel-arrow"
          aria-label="Next summary view"
          disabled={slide === SLIDE_COUNT - 1}
          onClick={() => goToSlide(slide + 1)}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </div>
    </section>
  );
}
