import { useMemo, useState } from "react";
import { computeTotals } from "../../lib/nutrition";
import { useFoodResolver } from "../../lib/foods";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { buildDiaryNutrientPreview, selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { formatAmountWithUnit } from "../macroTotalsModel";
import { buildProgressRow } from "../nutrientProgressModel";
import { Icon } from "../ui/Icon";
import "../../styles/desktop-summary.css";

/** Compact right-rail summary of the selected diary day. */
export function DesktopTodaySummary() {
  const { state, dispatch } = useAppState();
  const { profile, targets: profileTargets } = useNutritionProfile();
  const [mode, setMode] = useState<"eaten" | "left">("eaten");
  const getFood = useFoodResolver(state.customFoods);
  const entries = useMemo(() => state.diary.filter((entry) => entry.date === state.selectedDate), [state.diary, state.selectedDate]);
  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  const model = useMemo(() => buildDiaryNutrientPreview(totals, profile, profileTargets), [totals, profile, profileTargets]);
  const targets = selectDiaryTargets(profile, profileTargets);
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
