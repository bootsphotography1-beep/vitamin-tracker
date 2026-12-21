import { useEffect, useMemo, useRef, useState } from "react";
import { msg, useT } from "../i18n";
import {
  CHART_METRIC_TITLE,
  WHY_IT_MATTERS,
  buildChartInsights,
  shareSeries,
  type ChartMetricId,
  type MacroTargets,
  type SplitDay,
} from "../lib/chartInsights";
import type { TrendPoint, TrendRangeId, TrendSmoothing } from "./charts/TrendChart";
import { TrendChart, TrendInsights } from "./charts/TrendChart";
import { Icon } from "./ui/Icon";
import { usePushedPageClose } from "./ui/PushedPage";
import "../styles/chart-detail.css";

export interface ChartDetailPageProps {
  readonly metric: ChartMetricId;
  /** The metric's own series. Unused for the balance, which reads `splitDays`. */
  readonly points?: readonly TrendPoint[];
  /** Complete macro days, for the balance and for "% of kcal". */
  readonly splitDays?: readonly SplitDay[];
  /** The detail page's range row starts where the Charts tab's shared one is. */
  readonly initialRange: TrendRangeId;
  /** The kcal goal, or the gram target. */
  readonly target?: number | null;
  readonly macroTargets?: MacroTargets | null;
  /** Used only when the page is rendered outside a PushedPage. */
  readonly onClose: () => void;
}

const MACRO_SERIES: readonly { key: "protein" | "carbs" | "fat"; label: string }[] = [
  { key: "protein", label: msg("Protein share") },
  { key: "carbs", label: msg("Carbs share") },
  { key: "fat", label: msg("Fat share") },
];

/** The detail page a bento card pushes (round 10 E, mockup frame 2). It is
 *  rendered inside PushedPage, which owns the push, the pop, the edge swipe
 *  and Escape; this file only draws the page. The chart is the existing
 *  TrendChart, unchanged, with its own range row; the "Insights & data" table
 *  is the existing TrendInsights, moved below "What this means" and "Why it
 *  matters". */
export function ChartDetailPage({ metric, points = [], splitDays = [], initialRange, target, macroTargets, onClose }: ChartDetailPageProps) {
  const t = useT();
  const pushedClose = usePushedPageClose();
  const close = pushedClose ?? onClose;
  const [range, setRange] = useState<TrendRangeId>(initialRange);
  const backRef = useRef<HTMLButtonElement>(null);

  // Move focus into the pushed page; DashboardInsights returns it to the card on exit.
  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);

  const insight = useMemo(
    () => buildChartInsights({ metric, points, splitDays, range, target, macroTargets }),
    [metric, points, splitDays, range, target, macroTargets, t],
  );

  const isBalance = metric === "balance";
  const title = t(CHART_METRIC_TITLE[metric]);
  const smoothing: TrendSmoothing = metric === "calories" ? "ema" : "none";
  const unit = isBalance ? "" : metric === "calories" ? "kcal" : "g";
  const logged = insight.loggedDays > 0;
  const shares = useMemo(() => (isBalance ? shareSeries(splitDays) : null), [isBalance, splitDays]);

  return (
    <div className="chart-detail-page" data-testid="chart-detail-page" data-metric={metric} role="dialog" aria-modal="true" aria-label={title}>
      <header className="chart-detail-head">
        <button ref={backRef} type="button" className="chart-detail-back" aria-label={t("Back")} onClick={() => close()}>
          <Icon name="back" size={20} />
        </button>
        <h2 className="chart-detail-title">{title}</h2>
      </header>

      <div className="chart-detail-body">
        <p className="chart-detail-caption">{t("Average · {period}", { period: insight.periodCaption ?? (insight.range === "All" ? t("all time") : insight.range) })}</p>
        <div className="chart-detail-hero">
          <span className="chart-detail-big">{insight.averageText}</span>
          <span className="chart-detail-unit">{insight.dayUnit}</span>
          {insight.change ? (
            <span className={`chart-detail-change is-${insight.change.direction}`}>{insight.change.text}</span>
          ) : insight.sparse ? (
            <span className="chart-detail-change is-steady">{insight.sparse}</span>
          ) : null}
        </div>

        <div className="chart-detail-chart chart-detail-card">
          {isBalance ? (
            MACRO_SERIES.map(({ key, label }, index) => (
              <div key={key} className="chart-detail-chart-row">
                <p className="chart-detail-chart-name">{t(label)}</p>
                <TrendChart
                  compact
                  points={shares?.[key] ?? []}
                  label={label}
                  unit="%"
                  smoothing="none"
                  range={range}
                  onRangeChange={setRange}
                  showRange={index === 0}
                  showLegend={index === 0}
                  showInsights={false}
                  headingLevel={3}
                />
              </div>
            ))
          ) : (
            <TrendChart
              points={points}
              label={title}
              unit={unit}
              target={target != null && target > 0 ? target : undefined}
              smoothing={smoothing}
              range={range}
              onRangeChange={setRange}
              showInsights={false}
              headingLevel={3}
            />
          )}
        </div>

        <section className="chart-detail-card" aria-labelledby="chart-detail-means">
          <h3 id="chart-detail-means" className="chart-detail-h">{t("What this means")}</h3>
          <ul className="chart-detail-rows">
            {insight.rows.map((row) => (
              <li key={row.kind} className="chart-detail-row">
                <span className="chart-detail-row-icon" aria-hidden="true"><Icon name={row.glyph} size={16} /></span>
                <span className="chart-detail-row-text">
                  <strong>{row.title}</strong>
                  {row.detail ? <span>{row.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="chart-detail-card" aria-labelledby="chart-detail-why">
          <h3 id="chart-detail-why" className="chart-detail-h">{t("Why it matters")}</h3>
          <p className="chart-detail-why">{t(WHY_IT_MATTERS[metric])}</p>
        </section>

        {logged ? (
          <div className="chart-detail-insights" data-testid="chart-detail-insights">
            {isBalance
              ? MACRO_SERIES.map(({ key, label }) => (
                  <TrendInsights key={key} points={shares?.[key] ?? []} label={label} unit="%" smoothing="none" headingLevel={3} />
                ))
              : (
                <TrendInsights points={points} label={title} unit={unit} smoothing={smoothing} headingLevel={3} />
              )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
