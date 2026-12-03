import { useMemo, useState } from "react";
import { computeTotals } from "../../lib/nutrition";
import { useFoodResolver } from "../../lib/foods";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { buildDiaryNutrientPreview, selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { FieldIcon } from "../ui/FieldIcon";
import "../../styles/desktop-summary.css";

/** Compact right-rail summary of the selected diary day. */
export function DesktopTodaySummary() {
  const { state, dispatch } = useAppState();
  const { profile } = useNutritionProfile();
  const [mode, setMode] = useState<"eaten" | "left">("eaten");
  const getFood = useFoodResolver(state.customFoods);
  const entries = useMemo(() => state.diary.filter((entry) => entry.date === state.selectedDate), [state.diary, state.selectedDate]);
  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  const model = useMemo(() => buildDiaryNutrientPreview(totals, profile), [totals, profile]);
  const targets = selectDiaryTargets(profile);
  const energy = model.targetBars[0];
  const energyValue = energy.percent == null ? "—" : mode === "eaten"
    ? `${energy.text.split(" /")[0]} kcal`
    : `${(targets.energy - (totals.energy?.sum ?? 0)).toLocaleString(undefined, { maximumFractionDigits: 0 })} kcal`;

  return (
    <aside className="desktop-today-summary" aria-label="Today so far">
      <header className="desktop-summary-heading">
        <div><span className="desktop-summary-eyebrow">YOUR DAY</span><h2>Today so far</h2></div>
        <button className="desktop-summary-icon" type="button" aria-label="Open nutrients" onClick={() => dispatch({ type: "navigate", view: "nutrients" })}><FieldIcon name="arrow" size={16} /></button>
      </header>
      <div className="desktop-summary-toggle" role="group" aria-label="Energy display">
        <button type="button" aria-pressed={mode === "eaten"} onClick={() => setMode("eaten")}>Eaten</button>
        <button type="button" aria-pressed={mode === "left"} onClick={() => setMode("left")}>Left</button>
      </div>
      <section className="desktop-summary-energy" aria-label="Energy">
        <div className="desktop-summary-energy-line"><span><FieldIcon name="flame" size={17} /> Energy</span><strong>{energyValue}</strong></div>
        <div className="desktop-summary-track" role="presentation"><i style={{ width: `${energy.fillPercent}%` }} /></div>
        <div className="desktop-summary-caption"><span>{mode === "eaten" ? "Eaten" : "Remaining"}</span><span>{energy.percent == null ? "—" : `${energy.percent}% of ${targets.energy.toLocaleString()} kcal`}</span></div>
      </section>
      <div className="desktop-summary-macros" aria-label="Macronutrients">
        {model.targetBars.slice(1).map((bar) => {
          const value = bar.text.split(" /")[0];
          const macroId = bar.id === "protein" ? "protein" : bar.id === "carbohydrates" ? "carbohydrates" : "totalFat";
          const amount = totals[macroId]?.sum;
          const goal = targets[macroId];
          const remaining = amount == null || !Number.isFinite(amount) ? null : goal - amount;
          const shown = mode === "eaten" ? value : remaining == null ? "—" : `${remaining < 0 ? "−" : ""}${Math.abs(remaining).toFixed(0)} g`;
          return <div className={`desktop-summary-macro is-${bar.slug}`} key={bar.id}>
            <div><span>{bar.label}</span><b>{shown}{mode === "eaten" && value !== "—" ? " g" : ""}</b></div>
            <div className="desktop-summary-track" role="presentation"><i style={{ width: `${bar.fillPercent}%` }} /></div>
            <small>{bar.percent == null ? "—" : `${bar.percent}%`}{bar.text.includes("/") ? ` · ${bar.text.split("/")[1].trim()}` : ""}</small>
          </div>;
        })}
      </div>
      <section className="desktop-summary-micros" aria-labelledby="desktop-summary-micros-title">
        <h3 id="desktop-summary-micros-title">Micronutrients</h3>
        {[...model.readings, ...model.extendedReadings].map((reading) => (
          <div className="desktop-summary-micro" key={reading.id}>
            <div><span>{reading.label}{reading.partial && <em>partial</em>}</span><b>{reading.status === "no-data" ? "—" : `${Math.round(reading.fill * 100)}%`}</b></div>
            <div className="desktop-summary-track" role="presentation"><i style={{ width: `${Math.min(100, reading.fill * 100)}%` }} /></div>
            <small>{reading.text}{reading.status !== "no-data" && reading.text !== "—" ? ` · ${reading.status === "no-reference" || reading.status === "different-forms" ? "amount" : "of daily target"}` : ""}</small>
          </div>
        ))}
      </section>
      <footer className="desktop-summary-links">
        <button type="button" onClick={() => dispatch({ type: "navigate", view: "nutrients" })}>Trends <FieldIcon name="arrow" size={14} /></button>
        <button type="button" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>Ask Mike <FieldIcon name="arrow" size={14} /></button>
      </footer>
    </aside>
  );
}
