import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { formatDate, isEnglish, msg, t, useT } from "../i18n";
import { trackEvent } from "../lib/analytics";
import type { NutrientId } from "../data/nutrients";
import { formatShort } from "../lib/dates";
import type { DashboardInsightDay, DashboardInsights as DashboardInsightsModel } from "../lib/dashboardInsights";
import type { buildDiaryHistory } from "../lib/nutrition";
import {
  buildChartInsights,
  buildSplitDays,
  sparkValues,
  type ChartInsight,
  type ChartMetricId,
  type MacroTargets,
} from "../lib/chartInsights";
import {
  TREND_RANGES,
  buildDaily,
  historyInfo,
  logOnlyReason,
  rangeAvailability,
  type RangeAvailability,
  type TrendPoint,
  type TrendRangeId,
} from "./charts/trendChartModel";
import { formatGroupedInteger } from "./macroTotalsModel";
import { fitPathData, fitSeries } from "./charts/fitCurve";
import { Icon } from "./ui/Icon";
import { PushedPage } from "./ui/PushedPage";
import { ChartDetailPage } from "./ChartDetailPage";
import "../styles/phone-trends.css";
import "../styles/chart-detail.css";

interface DashboardInsightsProps {
  model: DashboardInsightsModel;
  history?: ReturnType<typeof buildDiaryHistory>;
  targetKcal: number;
  weightText: string;
  /** Suggested protein / carb / fat grams, when the nutrition profile has them. Optional. */
  macroTargets?: MacroTargets | null;
  onNavigateNutrients: () => void;
  onNavigatePreferences: () => void;
  /** Rendered as their own bento grid above the range row (the Charts page's
   *  Macros and Micros ring cards). Phone only; desktop never sees them. */
  topCards?: ReactNode;
  /** Rendered in the trend grid after the metric cards (Weight, Sleep). */
  bottomCards?: ReactNode;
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

// ---------- phone Charts bento (round 10 E) ----------

interface ChartSeries {
  calories: TrendPoint[];
  protein: TrendPoint[];
  carbs: TrendPoint[];
  fat: TrendPoint[];
  splitDays: ReturnType<typeof buildSplitDays>;
}

/** The bento cards, in reading order. `wide` spans both columns. The unified
 *  Charts page keeps only Calories here — today's macros and micros sit in the
 *  ring cards above, so the per-macro cards are not repeated. */
const BENTO_CARDS: readonly { metric: ChartMetricId; color: string | null; wide?: boolean; sparkHeight: number }[] = [
  { metric: "calories", color: "var(--mike-accent)", wide: true, sparkHeight: 64 },
];

/** A 64 or 44 px line of the range's values. Gaps break the line; a lone day
 *  is a dot. The stroke does not scale with the width, so it stays 2 px.
 *  Also drawn by the Charts page's Weight and Sleep cards. */
export function Sparkline({ values, height, color, target, gradientId, fit = true, maxGap = 7 }: {
  values: readonly (number | null)[];
  height: number;
  color: string;
  target: number | null;
  gradientId: string;
  /** Draw the best-fit curve through the values (default true). */
  fit?: boolean;
  /** The fit never bridges more empty slots than this. */
  maxGap?: number;
}) {
  const W = 100;
  const H = height;
  const inset = 2;
  const known = values.filter((value): value is number => value !== null);
  if (known.length === 0 && target === null) {
    return <svg className="chart-bento-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false" />;
  }
  let lo = Math.min(...known, target ?? Infinity);
  let hi = Math.max(...known, target ?? -Infinity);
  if (!Number.isFinite(lo)) lo = hi;
  if (!Number.isFinite(hi)) hi = lo;
  const pad = hi - lo > 0 ? (hi - lo) * 0.12 : Math.max(1, Math.abs(hi) * 0.05);
  lo -= pad;
  hi += pad;
  const y = (value: number) => H - inset - ((value - lo) / (hi - lo)) * (H - inset * 2);
  const x = (index: number) => (values.length <= 1 ? W / 2 : (index / (values.length - 1)) * W);

  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (run.length) runs.push(run);
      run = [];
    } else {
      run.push({ x: x(index), y: y(value) });
    }
  });
  if (run.length) runs.push(run);
  const fitPaths = fit
    ? fitSeries(values, { maxGap }).map((curve) => fitPathData(curve.map((p) => ({ x: x(p.x), y: y(p.y) }))))
    : [];

  // The goal line is a 1px dashed border on its own layer, so the dash keeps
  // its length however the sparkline is stretched.
  const goal = target !== null ? <span className="chart-bento-goal" style={{ top: `${(y(target) / H) * 100}%` }} /> : null;

  return (
    <>
      {goal}
      <svg className="chart-bento-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: color, stopOpacity: 0.28 }} />
          <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {runs.map((points, index) => {
        if (points.length < 2) {
          return <path key={index} className="chart-bento-spark-dot" style={{ stroke: color }} d={`M${points[0].x} ${points[0].y}h0.001`} />;
        }
        const line = points.map((point, at) => `${at ? "L" : "M"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
        const first = points[0].x;
        const last = points[points.length - 1].x;
        return (
          <g key={index}>
            <path d={`${line}L${last} ${H}L${first} ${H}Z`} fill={`url(#${gradientId})`} />
            <path className="chart-bento-spark-line" style={{ stroke: color }} d={line} />
          </g>
        );
      })}
      {fitPaths.map((d, index) => (
        <path key={`fit-${index}`} className="chart-bento-spark-fit" data-testid="spark-fit" d={d} />
      ))}
      </svg>
    </>
  );
}

/** One line a screen reader gets for a card, since its picture is hidden. */
function cardSummary(insight: ChartInsight): string {
  const parts = [t("{title}. {range}.", { title: t(insight.title), range: insight.range === "All" ? t("All time") : insight.range })];
  if (insight.loggedDays === 0) parts.push(t("Nothing logged yet."));
  else if (insight.metric === "balance") parts.push(t("{average}% protein, carbs and fat.", { average: insight.averageText }));
  else parts.push(t("Average {average} {unit}.", { average: insight.averageText, unit: insight.dayUnit }));
  if (insight.targetText) parts.push(t("{target}.", { target: insight.targetText }));
  if (insight.change) parts.push(insight.change.direction === "up" ? t("Up {amount}% vs the prior period.", { amount: insight.change.amount }) : insight.change.direction === "down" ? t("Down {amount}% vs the prior period.", { amount: -insight.change.amount }) : t("Steady vs the prior period."));
  if (insight.sparse) parts.push(insight.sparse);
  return parts.join(" ");
}

export function DashboardInsights({ model, history, targetKcal, weightText, macroTargets, onNavigateNutrients, onNavigatePreferences, topCards, bottomCards }: DashboardInsightsProps) {
  const t = useT();
  const nutritionDescription = useId();
  const energyDescription = useId();
  const sparkIds = useId();
  const firstDate = dayMonthLabel(model.days[0].dateKey);
  const partial = model.days.some((day) => day.hasEntries && (!day.proteinComplete || !day.carbsComplete || !day.fatComplete));
  const recordedEnergy = model.days.filter((day) => completeEnergy(day) !== null);

  /* ---- the series every card and detail page reads (round 10 E) ---- */
  const series = useMemo<ChartSeries>(() => {
    const pointsFor = (id: NutrientId, value: (day: DashboardInsightDay) => number | null) => history
      ? [
        ...[...history].map(([date, totals]) => ({ date, value: totals[id].complete ? totals[id].sum : null })),
        { date: model.selectedDay.dateKey, value: value(model.selectedDay) },
      ]
      : model.days.map((day) => ({ date: day.dateKey, value: value(day) }));
    const protein = pointsFor("protein", (day) => day.proteinComplete ? day.protein : null);
    const carbs = pointsFor("carbohydrates", (day) => day.carbsComplete ? day.carbs : null);
    const fat = pointsFor("totalFat", (day) => day.fatComplete ? day.fat : null);
    return {
      calories: pointsFor("energy", completeEnergy),
      protein,
      carbs,
      fat,
      splitDays: buildSplitDays(protein, carbs, fat),
    };
  }, [history, model]);

  const [sharedRange, setSharedRange] = useState<TrendRangeId>("1M");
  const [rangeNotice, setRangeNotice] = useState<string | null>(null);
  const [activeMetric, setActiveMetric] = useState<ChartMetricId | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const lastCard = useRef<HTMLButtonElement | null>(null);

  /* One range row for every card. A range is offered when any series is long
   * enough; a card whose own history is shorter honestly shows All. */
  const availability = useMemo<RangeAvailability[]>(() => {
    const dailies = [series.calories, series.protein, series.carbs, series.fat].map((points) => buildDaily(points, "ema"));
    const perSeries = dailies.map((daily) => rangeAvailability(daily));
    const logged = Math.max(...dailies.map((daily) => historyInfo(daily).loggedDays));
    return TREND_RANGES.map((def, index) => ({
      id: def.id,
      name: def.name,
      enabled: perSeries.some((list) => list[index].enabled),
      reason: perSeries.some((list) => list[index].enabled) ? null : logOnlyReason(logged),
    }));
  }, [series, t]);
  // Like TrendChart: a range the history cannot fill falls back to All.
  const pressedRange = availability.find((r) => r.enabled && r.id === sharedRange)?.id
    ?? availability.find((r) => r.enabled && r.id === "All")?.id
    ?? availability.find((r) => r.enabled)?.id
    ?? null;

  const insights = useMemo(() => {
    const out = {} as Record<ChartMetricId, ChartInsight>;
    for (const { metric } of BENTO_CARDS) {
      out[metric] = buildChartInsights({
        metric,
        points: metric === "calories" ? series.calories : metric === "protein" ? series.protein : metric === "carbs" ? series.carbs : metric === "fat" ? series.fat : undefined,
        splitDays: series.splitDays,
        range: sharedRange,
        target: metric === "calories" ? targetKcal : metric === "protein" ? macroTargets?.protein : metric === "carbs" ? macroTargets?.carbohydrates : metric === "fat" ? macroTargets?.totalFat : null,
        macroTargets,
      });
    }
    return out;
  }, [series, sharedRange, targetKcal, macroTargets, t]);

  const sparks = useMemo(() => ({
    calories: sparkValues(series.calories, sharedRange, "ema"),
  }), [series, sharedRange]);

  const openDetail = (metric: ChartMetricId, card: HTMLButtonElement) => {
    lastCard.current = card;
    setActiveMetric(metric);
    setDetailOpen(true);
  };

  const chooseRange = (rangeId: TrendRangeId, enabled: boolean, reason: string | null) => {
    if (enabled) {
      setRangeNotice(null);
      setSharedRange(rangeId);
      trackEvent("charts_range_changed", { range: rangeId });
    } else {
      setRangeNotice(reason);
    }
  };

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

      {/* Phone only (desktop.css hides .phone-trend-charts): the Charts bento. */}
      <section className="phone-trend-charts" aria-label={t("Energy and macro trends")}>
        <div className="chart-bento" data-testid="chart-bento">
          <div className="chart-bento-glow" aria-hidden="true" />
          {topCards ? (
            <div className="chart-bento-grid chart-bento-grid--today">
              {topCards}
            </div>
          ) : null}

          <div className="chart-bento-range" role="group" aria-label={t("Charts range")}>
            {availability.map((range) => (
              <button
                key={range.id}
                type="button"
                className="chart-bento-range-btn"
                aria-pressed={range.id === pressedRange}
                aria-disabled={range.enabled ? undefined : true}
                onClick={() => chooseRange(range.id, range.enabled, range.reason)}
              >
                {range.id === "All" ? t("All") : range.id}
                {range.enabled ? <span className="sr-only">{t(range.name)}</span> : (
                  <span className="sr-only">{t("{name} unavailable. {reason}", { name: t(range.name), reason: range.reason })}</span>
                )}
              </button>
            ))}
          </div>
          {rangeNotice ? <p className="chart-bento-notice" role="status">{rangeNotice}</p> : null}

          <div className="chart-bento-grid">
            {BENTO_CARDS.map(({ metric, color, wide, sparkHeight }) => {
              const insight = insights[metric];
              const change = insight.change;
              return (
                <button
                  key={metric}
                  type="button"
                  className={`chart-bento-card${wide ? " chart-bento-card--wide" : ""}`}
                  data-metric={metric}
                  data-range={insight.range}
                  aria-haspopup="dialog"
                  onClick={(event) => openDetail(metric, event.currentTarget)}
                >
                  <span className="chart-bento-kick">
                    {color ? <i className="chart-bento-dot" style={{ background: color }} aria-hidden="true" /> : null}
                    <span className="chart-bento-title">{t(insight.title)}</span>
                    <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
                  </span>
                  <span className="chart-bento-val">
                    <strong>{insight.averageText}</strong>
                    {insight.loggedDays > 0 ? <small>{insight.averageUnit}</small> : null}
                  </span>
                  <span className={`chart-bento-spark-slot${wide ? " chart-bento-spark-slot--wide" : ""}`}>
                    <Sparkline
                      values={metric === "calories" ? sparks.calories : []}
                      height={sparkHeight}
                      color={color ?? "var(--mike-accent)"}
                      target={metric === "calories" && targetKcal > 0 ? targetKcal : null}
                      gradientId={`${sparkIds}-${metric}`}
                    />
                  </span>
                  <span className="chart-bento-foot">
                    <span className="chart-bento-foot-target">{insight.targetText}</span>
                    <span className={`chart-bento-change${change ? ` is-${change.direction}` : ""}`}>
                      {change ? change.text : insight.sparse}
                    </span>
                  </span>
                  <span className="sr-only">{t("{summary} Opens details.", { summary: cardSummary(insight) })}</span>
                </button>
              );
            })}
            {bottomCards}
          </div>
        </div>

        {/* Stay mounted while open is false so the pop can play out (AC17). */}
        <PushedPage
          open={detailOpen}
          onClose={() => setDetailOpen(false)}
          onExited={() => {
            setActiveMetric(null);
            lastCard.current?.focus({ preventScroll: true });
          }}
        >
          {activeMetric ? (
            <ChartDetailPage
              metric={activeMetric}
              points={activeMetric === "calories" ? series.calories : activeMetric === "protein" ? series.protein : activeMetric === "carbs" ? series.carbs : activeMetric === "fat" ? series.fat : []}
              splitDays={series.splitDays}
              initialRange={sharedRange}
              target={activeMetric === "calories" ? targetKcal : activeMetric === "protein" ? macroTargets?.protein ?? null : activeMetric === "carbs" ? macroTargets?.carbohydrates ?? null : activeMetric === "fat" ? macroTargets?.totalFat ?? null : null}
              macroTargets={macroTargets ?? null}
              onClose={() => setDetailOpen(false)}
            />
          ) : null}
        </PushedPage>
      </section>
    </section>
  );
}
