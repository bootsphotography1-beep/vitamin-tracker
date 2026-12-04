import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { computeTotals } from "../../lib/nutrition";
import { useFoodResolver } from "../../lib/foods";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import {
  buildDiaryNutrientPreview,
  buildMicronutrientScore,
  selectDiaryTargets,
  type MicronutrientScore,
} from "../diaryNutrientPreviewModel";
import { MicronutrientRing } from "../DiaryNutrientPreview";
import { NutrientMap } from "../NutrientMap";
import { ScoreRing3D, useScoreRing3D, type ScoreRing3DHandle } from "../ScoreRing3D";
import { EM_DASH } from "../macroTotalsModel";
import type { NutrientId } from "../../data/nutrients";
import { formatAmountWithUnit } from "../macroTotalsModel";
import { buildProgressRow } from "../nutrientProgressModel";
import { Icon } from "../ui/Icon";
import "../../styles/score-ring-3d.css";
import "../../styles/desktop-summary.css";

/** The micronutrient score ring at the top of the panel: the same 3D ring and
 *  nutrient map as the phone's Today. Enter, Space or a click opens the map, a
 *  tile opens that nutrient's detail, Escape closes the map and returns focus here. */
function DesktopScoreRing({ score, hasEntries, onOpenNutrient }: {
  score: MicronutrientScore;
  hasEntries: boolean;
  onOpenNutrient: (id: NutrientId) => void;
}) {
  const ring = useScoreRing3D();
  const [mapOpen, setMapOpen] = useState(false);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const ringRef = useRef<ScoreRing3DHandle | null>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const returnFocus = useRef(false);
  // The ring can render twice on a tablet (main column and drawer), so its hint id is per instance.
  const hintId = `${useId()}-score-open-hint`;

  /** The first `count` segments leave (3D mesh and flat arc alike) while the centre text fades. */
  const setHiddenSegments = useCallback((count: number) => {
    ringRef.current?.setHiddenSegments(count);
    if (!stageEl) return;
    const paths = stageEl.querySelectorAll<SVGPathElement>(".mike-score-seg");
    paths.forEach((path, index) => { path.style.visibility = index < count ? "hidden" : ""; });
    const centre = stageEl.querySelector<HTMLElement>(".mike-score-center");
    if (centre) centre.style.opacity = count > 0 && paths.length > 0 ? String(Math.max(0, 1 - count / paths.length)) : "";
  }, [stageEl]);

  // Closing the map (Escape, ✕) hands focus back to the ring once it is focusable again.
  useEffect(() => {
    if (mapOpen || !returnFocus.current) return;
    returnFocus.current = false;
    stageEl?.focus({ preventScroll: true });
  }, [mapOpen, stageEl]);

  const scoreText = score.score == null || !Number.isFinite(score.score) ? EM_DASH : String(Math.round(score.score));
  const label = scoreText === EM_DASH
    ? "Micronutrient score — of 100. Log food to see your score."
    : `Micronutrient score ${scoreText} of 100, ${score.covered} of ${score.total} nutrients covered`;

  return (
    <div className="desktop-summary-ring" data-testid="desktop-score-ring">
      <div
        className={`mike-score-stage${ring.enabled ? " is-3d" : ""}${ring.ready ? " is-3d-ready" : ""}${mapOpen ? " is-map-open" : ""}`}
        ref={setStageEl}
        role="button"
        tabIndex={mapOpen ? -1 : 0}
        aria-hidden={mapOpen || undefined}
        aria-label={label}
        aria-describedby={hintId}
        aria-haspopup="dialog"
        onPointerDown={(event) => { press.current = { x: event.clientX, y: event.clientY }; }}
        onClick={(event) => {
          const start = press.current;
          press.current = null;
          // A drag that turned the 3D ring is not a tap.
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
          setMapOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setMapOpen(true); }
        }}
        data-testid="score-stage"
        data-ring={ring.ready ? "3d" : "flat"}
      >
        <MicronutrientRing segments={score.segments} />
        {ring.enabled ? (
          <ScoreRing3D ref={ringRef} segments={score.segments} onReady={ring.onReady} onFallback={ring.onFallback} />
        ) : null}
        <div className="mike-score-center">
          <span className="mike-score-number" data-testid="score-number">{scoreText}</span>{" "}
          <span className="mike-score-of">of 100</span>
        </div>
      </div>
      <span id={hintId} className="ms-sr-only">Opens every nutrient</span>
      <p className="desktop-summary-ring-caption">{hasEntries ? `${score.covered} of ${score.total} covered` : "Log food to see your score"}</p>
      {mapOpen ? (
        <NutrientMap
          segments={score.segments}
          stage={stageEl}
          setHiddenSegments={setHiddenSegments}
          coveredText={hasEntries ? `${score.covered} of ${score.total} covered · tap one for details` : "Log food to fill these in"}
          onClose={() => { returnFocus.current = true; setMapOpen(false); }}
          onOpenNutrient={(id) => onOpenNutrient(id)}
        />
      ) : null}
    </div>
  );
}

/** R5-IPAD: where the context panel is a drawer (768–1279), the same ring card heads
 *  Today's main column. It reuses `DesktopScoreRing` (3D ring, nutrient map, tile →
 *  detail, focus return), so there is one ring behaviour. */
export function DesktopTodayRingCard() {
  const { state, dispatch } = useAppState();
  const { profile } = useNutritionProfile();
  const titleId = useId();
  const getFood = useFoodResolver(state.customFoods);
  const entries = useMemo(() => state.diary.filter((entry) => entry.date === state.selectedDate), [state.diary, state.selectedDate]);
  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  const model = useMemo(() => buildDiaryNutrientPreview(totals, profile), [totals, profile]);
  const score = useMemo(() => buildMicronutrientScore(totals, profile, entries.length > 0), [totals, profile, entries.length]);
  const targets = selectDiaryTargets(profile);
  const energy = model.targetBars[0];
  const consumedEnergy = totals.energy.sum;

  return (
    <section className="desktop-today-summary desktop-ring-card" data-testid="today-ring-card" aria-labelledby={titleId}>
      <DesktopScoreRing
        score={score}
        hasEntries={entries.length > 0}
        onOpenNutrient={(nutrientId) => dispatch({ type: "openNutrient", nutrientId, fromMap: true })}
      />
      <div className="desktop-ring-card-body">
        <h2 id={titleId}>Today so far</h2>
        <p className="desktop-ring-card-energy">
          <strong>{consumedEnergy == null ? "—" : formatAmountWithUnit(consumedEnergy, "kcal")}</strong>
          <span>{energy.percent == null ? "—" : `${energy.percent}% of ${targets.energy.toLocaleString()} kcal logged`}</span>
        </p>
        <p className="desktop-ring-card-hint">Tap the ring to see every nutrient.</p>
      </div>
    </section>
  );
}

/** Compact right-rail summary of the selected diary day. */
export function DesktopTodaySummary({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { state, dispatch } = useAppState();
  const { profile } = useNutritionProfile();
  const [mode, setMode] = useState<"eaten" | "left">("eaten");
  const getFood = useFoodResolver(state.customFoods);
  const entries = useMemo(() => state.diary.filter((entry) => entry.date === state.selectedDate), [state.diary, state.selectedDate]);
  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  const model = useMemo(() => buildDiaryNutrientPreview(totals, profile), [totals, profile]);
  const score = useMemo(() => buildMicronutrientScore(totals, profile, entries.length > 0), [totals, profile, entries.length]);
  const targets = selectDiaryTargets(profile);
  const readings = [...model.readings, ...model.extendedReadings].map(({ id }) => buildProgressRow(id, totals[id], profile));
  const energy = model.targetBars[0];
  const consumedEnergy = totals.energy.sum;
  const energyValue = consumedEnergy == null ? "—" : formatAmountWithUnit(
    mode === "eaten" ? consumedEnergy : targets.energy - consumedEnergy,
    "kcal",
  );

  return (
    <section className="desktop-today-summary" aria-labelledby="desktop-summary-title">
      <header className="desktop-summary-heading">
        <h2 id="desktop-summary-title">Today so far</h2>
        <button className="desktop-summary-icon" type="button" aria-label="Open nutrients" onClick={() => dispatch({ type: "navigate", view: "nutrients" })}><Icon name="chevronRight" size={16} /></button>
      </header>
      <DesktopScoreRing
        score={score}
        hasEntries={entries.length > 0}
        onOpenNutrient={(nutrientId) => {
          onNavigate?.();
          dispatch({ type: "openNutrient", nutrientId, fromMap: true });
        }}
      />
      <div className="desktop-summary-toggle" role="group" aria-label="Energy display">
        <button type="button" aria-pressed={mode === "eaten"} onClick={() => setMode("eaten")}>Eaten</button>
        <button type="button" aria-pressed={mode === "left"} onClick={() => setMode("left")}>Left</button>
      </div>
      <section className="desktop-summary-energy" aria-label="Energy">
        <div className="desktop-summary-energy-line"><span><Icon name="energy" size={16} /> Energy</span><strong>{energyValue}</strong></div>
        <div className="desktop-summary-track" role="presentation"><i style={{ width: `${energy.fillPercent}%` }} /></div>
        <div className="desktop-summary-caption">
          <span>{energy.percent == null ? "—" : `${energy.percent}% of ${targets.energy.toLocaleString()} kcal logged`}</span>
          {consumedEnergy != null && !totals.energy.complete ? <span>Partial data</span> : null}
        </div>
      </section>
      <div className="desktop-summary-macros" aria-label="Macronutrients">
        {model.targetBars.slice(1).map((bar) => {
          const { sum, complete } = totals[bar.id];
          const goal = targets[bar.id];
          const shown = sum == null ? "—" : formatAmountWithUnit(mode === "eaten" ? sum : goal - sum, "g");
          return <div className={`desktop-summary-macro is-${bar.slug}`} key={bar.id}>
            <div><span>{bar.label}</span><b>{shown}</b></div>
            <div className="desktop-summary-track" role="presentation"><i style={{ width: `${bar.fillPercent}%` }} /></div>
            <small>{bar.percent == null ? "—" : `${bar.percent}% logged`} · {formatAmountWithUnit(goal, "g")} goal{sum != null && !complete ? " · Partial data" : ""}</small>
          </div>;
        })}
      </div>
      <section className="desktop-summary-micros" aria-labelledby="desktop-summary-micros-title">
        <h3 id="desktop-summary-micros-title">Micronutrients</h3>
        {readings.map((reading) => (
          <div className="desktop-summary-micro" key={reading.id}>
            <div><span>{reading.label}</span><b>{reading.percentText}</b></div>
            <div className="desktop-summary-track" role="presentation"><i style={{ width: `${Math.min(100, reading.fill * 100)}%` }} /></div>
            <small>{reading.status === "no-data" ? "—" : reading.amountText}{reading.partial ? " · Partial data" : ""}</small>
          </div>
        ))}
      </section>
      <footer className="desktop-summary-links">
        <button type="button" onClick={() => dispatch({ type: "navigate", view: "nutrients" })}>Trends <Icon name="chevronRight" size={16} /></button>
        <button type="button" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>Ask Mike <Icon name="chevronRight" size={16} /></button>
      </footer>
    </section>
  );
}
