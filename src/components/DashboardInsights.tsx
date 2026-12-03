import { useId } from "react";
import type { NutrientId } from "../data/nutrients";
import { formatShort } from "../lib/dates";
import type { DashboardInsightDay, DashboardInsights as DashboardInsightsModel } from "../lib/dashboardInsights";
import type { buildDiaryHistory } from "../lib/nutrition";
import { formatGroupedInteger } from "./macroTotalsModel";
import { TrendChart } from "./charts/TrendChart";
import { Icon } from "./ui/Icon";

interface DashboardInsightsProps {
  model: DashboardInsightsModel;
  history?: ReturnType<typeof buildDiaryHistory>;
  targetKcal: number;
  weightText: string;
  onNavigateNutrients: () => void;
  onNavigatePreferences: () => void;
}

const CHART_BASE = 96;
const CHART_HEIGHT = 86;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MACRO_SERIES = [
  { key: "protein", label: "Protein", kcalPerGram: 4, color: "var(--mike-protein)" },
  { key: "carbs", label: "Carbs", kcalPerGram: 4, color: "var(--mike-carbs)" },
  { key: "fat", label: "Fat", kcalPerGram: 9, color: "var(--mike-fat)" },
] as const;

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
    <svg className="mike-insight-chart" viewBox="0 0 224 104" preserveAspectRatio="none" aria-hidden="true">
      {stacks.map((stack, index) => {
        const x = index * 32 + 8;
        let y = CHART_BASE;
        const segments = stack.map(({ kcal, color }) => {
          if (kcal === null || kcal <= 0) return null;
          const height = kcal / max * CHART_HEIGHT;
          y -= height;
          return <rect key={color} x={x} y={y} width="16" height={height} rx="3" fill={color} />;
        });
        return (
          <g key={days[index].dateKey} data-date={days[index].dateKey}>
            {y === CHART_BASE ? <path d={`M${x} 97h16`} stroke="var(--mike-rule)" strokeWidth="2.5" strokeLinecap="round" /> : segments}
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
  const points = values.map((value, index) => value === null ? null : { x: index * 32 + 16, y: ordinate(value) });

  return (
    <svg className="mike-insight-chart" viewBox="0 0 224 104" preserveAspectRatio="none" aria-hidden="true">
      <path data-testid="dashboard-energy-target-line" d={`M8 ${ordinate(target)}h208`} stroke="var(--mike-ink-2)" strokeDasharray="5 5" />
      {points.map((point, index) => {
        if (!point) return null;
        const previous = points[index - 1];
        return (
          <g key={days[index].dateKey}>
            {previous ? <path d={`M${previous.x} ${previous.y}L${point.x} ${point.y}`} stroke="var(--mike-accent)" strokeWidth="2.5" strokeLinecap="round" /> : null}
            <circle data-date={days[index].dateKey} cx={point.x} cy={point.y} r="4" fill="var(--mike-surface)" stroke="var(--mike-accent)" strokeWidth="2.5" />
          </g>
        );
      })}
    </svg>
  );
}

export function DashboardInsights({ model, history, targetKcal, weightText, onNavigateNutrients, onNavigatePreferences }: DashboardInsightsProps) {
  const nutritionDescription = useId();
  const energyDescription = useId();
  const firstDate = dayMonthLabel(model.days[0].dateKey);
  const lastDate = "Now";
  const partial = model.days.some((day) => day.hasEntries && (!day.proteinComplete || !day.carbsComplete || !day.fatComplete));
  const recordedEnergy = model.days.filter((day) => completeEnergy(day) !== null);
  const pointsFor = (id: NutrientId, value: (day: DashboardInsightDay) => number | null) => history
    ? [
      ...[...history].map(([date, totals]) => ({ date, value: totals[id].complete ? totals[id].sum : null })),
      { date: model.selectedDay.dateKey, value: value(model.selectedDay) },
    ]
    : model.days.map((day) => ({ date: day.dateKey, value: value(day) }));

  return (
    <section className="mike-insights" data-testid="dashboard-insights" aria-label="7-day charts">
      <div className="mike-insights-grid">
        <button type="button" className="mike-insight-card" aria-describedby={nutritionDescription} onClick={onNavigateNutrients}>
          <span className="mike-insight-head">
            <strong className="mike-insight-title">Macros (7 days)</strong>
            <span className="mike-insight-range">{firstDate} – {lastDate}</span>
          </span>
          <MacroChart days={model.days} />
          <span className="mike-insight-legend" aria-hidden="true">
            {MACRO_SERIES.map((series) => (
              <span key={series.key} className="mike-insight-legend-item">
                <span className="mike-insight-legend-dot" style={{ background: series.color }} />
                {series.label}
              </span>
            ))}
          </span>
          <span className="mike-insight-foot">
            <strong>{formatGroupedInteger(completeEnergy(model.selectedDay))} kcal today</strong>
            <span className="mike-insight-arrow" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
          </span>
          {partial ? <span className="mike-insight-range">Some foods did not list all macros</span> : null}
        </button>
        <span className="sr-only" id={nutritionDescription}>
          {model.days.some((day) => day.hasEntries)
            ? model.days.filter((day) => day.hasEntries).map((day) =>
              `${formatShort(day.dateKey)}: ${day.protein ?? "unreported"} g protein, ${day.carbs ?? "unreported"} g carbs, ${day.fat ?? "unreported"} g fat.`).join(" ")
            : "No foods logged in this range."}
        </span>
        <button type="button" className="mike-insight-card" aria-describedby={energyDescription} onClick={onNavigatePreferences}>
          <span className="mike-insight-head">
            <strong className="mike-insight-title">Calories &amp; Goal</strong>
            <span className="mike-insight-range">Goal {formatGroupedInteger(targetKcal)} kcal</span>
          </span>
          <EnergyChart days={model.days} target={targetKcal} />
          <span className="mike-insight-foot">
            <strong>Weight: {weightText}</strong>
            <span className="mike-insight-arrow" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
          </span>
        </button>
        <span className="sr-only" id={energyDescription}>
          Daily goal {formatGroupedInteger(targetKcal)} calories. {recordedEnergy.length
            ? recordedEnergy.map((day) => `${formatShort(day.dateKey)}: ${formatGroupedInteger(day.energy)} calories.`).join(" ")
            : "No days with complete calorie data in this range."}
        </span>
      </div>
      <section className="phone-trend-charts" aria-label="Energy and macro trends">
        <TrendChart label="Energy" unit="kcal" points={pointsFor("energy", completeEnergy)} target={targetKcal} />
        {([
          ["Protein", "protein", "protein", "proteinComplete"],
          ["Carbs", "carbohydrates", "carbs", "carbsComplete"],
          ["Fat", "totalFat", "fat", "fatComplete"],
        ] as const).map(([label, id, key, complete]) => (
          <TrendChart key={key} label={label} unit="g" smoothing="none" points={pointsFor(id, (day) => day[complete] ? day[key] : null)} />
        ))}
      </section>
    </section>
  );
}
