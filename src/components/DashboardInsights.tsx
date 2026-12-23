import { useId } from "react";
import { formatDate, isEnglish, msg, useT } from "../i18n";
import { formatShort } from "../lib/dates";
import type { DashboardInsightDay, DashboardInsights as DashboardInsightsModel } from "../lib/dashboardInsights";
import { formatGroupedInteger } from "./macroTotalsModel";
import { fitPathData, fitSeries } from "./charts/fitCurve";
import { Icon } from "./ui/Icon";
import "../styles/phone-trends.css";

/** The two seven-day cards (.mike-insights-grid). The phone Trends page keeps them hidden: its squares
 *  (NutrientsScreen) are what people see. */
interface DashboardInsightsProps {
  model: DashboardInsightsModel;
  targetKcal: number;
  weightText: string;
  onNavigateNutrients: () => void;
  onNavigatePreferences: () => void;
}

const CHART_BASE = 96;
const CHART_HEIGHT = 86;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MACRO_SERIES = [
  { key: "protein", label: msg("Protein"), kcalPerGram: 4, color: "var(--mike-protein)" },
  { key: "carbs", label: msg("Carbs"), kcalPerGram: 4, color: "var(--mike-carbs)" },
  { key: "fat", label: msg("Fat"), kcalPerGram: 9, color: "var(--mike-fat)" },
] as const;

function dayMonthLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split("-");
  if (!isEnglish()) return formatDate(new Date(Number(year), Number(month) - 1, Number(day)), { day: "numeric", month: "short" });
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
  const fit = fitSeries(values).map((curve) => fitPathData(curve.map((p) => ({ x: p.x * 32 + 16, y: ordinate(p.y) }))));

  return (
    <svg className="mike-insight-chart" viewBox="0 0 224 104" preserveAspectRatio="none" aria-hidden="true">
      <path data-testid="dashboard-energy-target-line" d={`M8 ${ordinate(target)}h208`} stroke="var(--mike-ink-2)" strokeDasharray="5 5" />
      {fit.map((d, index) => (
        <path key={`fit-${index}`} className="mike-insight-fit" data-testid="dashboard-energy-fit" d={d} fill="none" stroke="var(--mike-ink-2)" strokeOpacity="0.6" strokeWidth="2.5" strokeDasharray="10 6" strokeLinecap="round" />
      ))}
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

export function DashboardInsights({ model, targetKcal, weightText, onNavigateNutrients, onNavigatePreferences }: DashboardInsightsProps) {
  const t = useT();
  const nutritionDescription = useId();
  const energyDescription = useId();
  const firstDate = dayMonthLabel(model.days[0].dateKey);
  const partial = model.days.some((day) => day.hasEntries && (!day.proteinComplete || !day.carbsComplete || !day.fatComplete));
  const recordedEnergy = model.days.filter((day) => completeEnergy(day) !== null);

  return (
    <section className="mike-insights" data-testid="dashboard-insights" aria-label={t("7-day charts")}>
      <div className="mike-insights-grid">
        <button type="button" className="mike-insight-card" aria-describedby={nutritionDescription} onClick={onNavigateNutrients}>
          <span className="mike-insight-head">
            <strong className="mike-insight-title">{t("Macros (7 days)")}</strong>
            <span className="mike-insight-range">{t("{first} – {last}", { first: firstDate, last: t("Now") })}</span>
          </span>
          <MacroChart days={model.days} />
          <span className="mike-insight-legend" aria-hidden="true">
            {MACRO_SERIES.map((series) => (
              <span key={series.key} className="mike-insight-legend-item">
                <span className="mike-insight-legend-dot" style={{ background: series.color }} />
                {t(series.label)}
              </span>
            ))}
          </span>
          <span className="mike-insight-foot">
            <strong>{t("{count} kcal today", { count: formatGroupedInteger(completeEnergy(model.selectedDay)) })}</strong>
            <span className="mike-insight-arrow" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
          </span>
          {partial ? <span className="mike-insight-range">{t("Some foods did not list all macros")}</span> : null}
        </button>
        <span className="sr-only" id={nutritionDescription}>
          {model.days.some((day) => day.hasEntries)
            ? model.days.filter((day) => day.hasEntries).map((day) =>
                t("{date}: {protein} g protein, {carbs} g carbs, {fat} g fat.", {
                  date: formatShort(day.dateKey),
                  protein: day.protein ?? t("unreported"),
                  carbs: day.carbs ?? t("unreported"),
                  fat: day.fat ?? t("unreported"),
                })).join(" ")
            : t("No foods logged in this range.")}
        </span>
        <button type="button" className="mike-insight-card" aria-describedby={energyDescription} onClick={onNavigatePreferences}>
          <span className="mike-insight-head">
            <strong className="mike-insight-title">{t("Calories & Goal")}</strong>
            <span className="mike-insight-range">{t("Goal {count} kcal", { count: formatGroupedInteger(targetKcal) })}</span>
          </span>
          <EnergyChart days={model.days} target={targetKcal} />
          <span className="mike-insight-foot">
            <strong>{t("Weight: {weight}", { weight: weightText })}</strong>
            <span className="mike-insight-arrow" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
          </span>
        </button>
        <span className="sr-only" id={energyDescription}>
          {t("Daily goal {count} calories. {days}", {
            count: formatGroupedInteger(targetKcal),
            days: recordedEnergy.length
              ? recordedEnergy.map((day) => t("{date}: {count} calories.", { date: formatShort(day.dateKey), count: formatGroupedInteger(day.energy) })).join(" ")
              : t("No days with complete calorie data in this range."),
          })}
        </span>
      </div>

    </section>
  );
}
