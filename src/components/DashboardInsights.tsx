import { useId } from "react";
import { formatShort } from "../lib/dates";
import type { DashboardInsightDay, DashboardInsights as DashboardInsightsModel } from "../lib/dashboardInsights";
import { formatGroupedInteger } from "./macroTotalsModel";
import "../styles/mike-dashboard.css";

interface DashboardInsightsProps {
  model: DashboardInsightsModel;
  targetKcal: number;
  weightText: string;
  onNavigateNutrients: () => void;
  onNavigatePreferences: () => void;
}

const CHART_BASE = 52;
const CHART_HEIGHT = 48;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MACRO_SERIES = [
  { key: "carbs", kcalPerGram: 4, color: "var(--mike-amber)" },
  { key: "fat", kcalPerGram: 9, color: "var(--mike-coral)" },
  { key: "protein", kcalPerGram: 4, color: "var(--mike-teal)" },
] as const;

/** "22 Nov" — the same range voice as the Nutrition Habits card. */
function dayMonthLabel(dateKey: string): string {
  const [, month, day] = dateKey.split("-");
  return `${Number(day)} ${MONTHS_SHORT[Number(month) - 1]}`;
}

function completeEnergy(day: DashboardInsightDay): number | null {
  return day.energyComplete ? day.energy : null;
}

function MacroChart({ days }: { days: DashboardInsightDay[] }) {
  const stacks = days.map((day) => MACRO_SERIES.map(({ key, kcalPerGram, color }) => ({
    kcal: day[key] === null ? null : day[key] * kcalPerGram,
    color,
  })));
  const max = Math.max(1, ...stacks.map((stack) => stack.reduce((sum, { kcal }) => sum + (kcal ?? 0), 0)));

  return (
    <svg className="mike-insight-chart" viewBox="0 0 112 56" preserveAspectRatio="none" aria-hidden="true">
      {stacks.map((stack, index) => {
        const x = index * 16 + 2;
        let y = CHART_BASE;
        const segments = stack.map(({ kcal, color }) => {
          if (kcal === null || kcal <= 0) return null;
          const height = kcal / max * CHART_HEIGHT;
          y -= height;
          return <rect key={color} x={x} y={y} width="12" height={height} fill={color} />;
        });
        return (
          <g key={days[index].dateKey} data-date={days[index].dateKey}>
            {y === CHART_BASE ? <path d={`M${x} 53h12`} stroke="var(--mike-chart-baseline)" strokeWidth="2" /> : segments}
          </g>
        );
      })}
    </svg>
  );
}

function EnergyChart({ days, target }: { days: DashboardInsightDay[]; target: number }) {
  const values = days.map(completeEnergy);
  const max = Math.max(target, ...values.map((value) => value ?? 0), 1);
  const ordinate = (energy: number) => CHART_BASE - energy / max * CHART_HEIGHT;
  const points = values.map((value, index) => value === null ? null : { x: index * 16 + 8, y: ordinate(value) });

  return (
    <svg className="mike-insight-chart" viewBox="0 0 112 56" preserveAspectRatio="none" aria-hidden="true">
      <path data-testid="dashboard-energy-target-line" d={`M4 ${ordinate(target)}h104`} stroke="var(--mike-text-2)" strokeDasharray="4 4" />
      {points.map((point, index) => {
        if (!point) return null;
        const previous = points[index - 1];
        return (
          <g key={days[index].dateKey}>
            {previous ? <path d={`M${previous.x} ${previous.y}L${point.x} ${point.y}`} stroke="var(--mike-emerald)" strokeWidth="2" /> : null}
            <circle data-date={days[index].dateKey} cx={point.x} cy={point.y} r="3" fill="var(--mike-surface)" stroke="var(--mike-emerald)" strokeWidth="2" />
          </g>
        );
      })}
    </svg>
  );
}

export function DashboardInsights({ model, targetKcal, weightText, onNavigateNutrients, onNavigatePreferences }: DashboardInsightsProps) {
  const nutritionDescription = useId();
  const energyDescription = useId();
  const firstDate = dayMonthLabel(model.days[0].dateKey);
  const lastDate = "Now";
  const partial = model.days.some((day) => day.hasEntries && (!day.proteinComplete || !day.carbsComplete || !day.fatComplete));
  const recordedEnergy = model.days.filter((day) => completeEnergy(day) !== null);

  return (
    <section className="mike-insights" data-testid="dashboard-insights" aria-label="Insights">
      <h2 className="mike-insights-heading">Insights</h2>
      <div className="mike-insights-grid">
        <button type="button" className="mike-insight-card" aria-describedby={nutritionDescription} onClick={onNavigateNutrients}>
          <span className="mike-insight-head">
            <strong className="mike-insight-title">Nutrition</strong>
            <span className="mike-insight-range">{firstDate} – {lastDate}</span>
          </span>
          <MacroChart days={model.days} />
          <span className="mike-insight-foot">
            <strong>{formatGroupedInteger(completeEnergy(model.selectedDay))} kcal</strong>
            <span className="mike-insight-arrow" aria-hidden="true">›</span>
          </span>
          {partial ? <span className="mike-insight-range">Some macro amounts are missing</span> : null}
        </button>
        <span className="sr-only" id={nutritionDescription}>
          {model.days.some((day) => day.hasEntries)
            ? model.days.filter((day) => day.hasEntries).map((day) =>
              `${formatShort(day.dateKey)}: ${day.protein ?? "unreported"} g protein, ${day.carbs ?? "unreported"} g carbs, ${day.fat ?? "unreported"} g fat.`).join(" ")
            : "No foods logged in this range."}
        </span>
        <button type="button" className="mike-insight-card" aria-describedby={energyDescription} onClick={onNavigatePreferences}>
          <span className="mike-insight-head">
            <strong className="mike-insight-title">Target &amp; Weight</strong>
            <span className="mike-insight-range">7-day energy</span>
          </span>
          <EnergyChart days={model.days} target={targetKcal} />
          <span className="mike-insight-foot">
            <strong>{weightText}</strong>
            <span className="mike-insight-arrow" aria-hidden="true">›</span>
          </span>
        </button>
        <span className="sr-only" id={energyDescription}>
          Daily target {formatGroupedInteger(targetKcal)} calories. {recordedEnergy.length
            ? recordedEnergy.map((day) => `${formatShort(day.dateKey)}: ${formatGroupedInteger(day.energy)} calories.`).join(" ")
            : "No days with complete energy data in this range."}
        </span>
      </div>
    </section>
  );
}
