import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n";
import {
  BODY_METRICS_EVENT,
  formatSleepDuration,
  loadManualWeightLog,
  mergeWeightSeries,
  type HealthWeightSample,
  type ManualWeightEntry,
  type MergedWeightPoint,
} from "../lib/bodyMetrics";
import { readAppleHealthSleep, readAppleHealthWeightHistory } from "../lib/appleHealth";
import { formatShort, todayKey } from "../lib/dates";
import { weekDates } from "../lib/sleepAnalysis";
import { kgToLb, loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
import { Icon } from "./ui/Icon";
import { Sparkline } from "./DashboardInsights";
import type { TrendPoint } from "./charts/TrendChart";
import "../styles/phone-trends.css";

/** The Weight and Sleep cards of the unified Charts page, and the shared weight
 *  series behind them. Both cards are the same glass bento card as the other
 *  Charts cards; the weight detail page reuses the series this hook builds.
 *
 *  Everything is honest about what it has: no weigh-ins, no Health connection or
 *  no recorded sleep each say so in one short line — no number is ever invented. */

/** The weight in the unit the person reads (kg, or lb when imperial). */
export function weightValueInUnit(kg: number, units: UnitSystem): number {
  const value = units === "imperial" ? kgToLb(kg) : kg;
  return Math.round(value * 10) / 10;
}

/** Manual log + Apple Health weights, merged by day (mergeWeightSeries), kept
 *  live through the body-metrics event. Health loads on open or on connection. */
export function useMergedWeightSeries(connected: boolean): readonly MergedWeightPoint[] {
  const [manual, setManual] = useState<readonly ManualWeightEntry[]>(() => loadManualWeightLog());
  const [health, setHealth] = useState<readonly HealthWeightSample[]>([]);

  useEffect(() => {
    const onChange = () => setManual(loadManualWeightLog());
    onChange();
    window.addEventListener(BODY_METRICS_EVENT, onChange);
    return () => window.removeEventListener(BODY_METRICS_EVENT, onChange);
  }, []);

  useEffect(() => {
    if (!connected) {
      setHealth([]);
      return undefined;
    }
    let active = true;
    // Historical series: these reads may share one another surface just made
    // (or made a moment ago) instead of each asking HealthKit again.
    readAppleHealthWeightHistory(30, { passive: true })
      .then((samples) => {
        if (active) setHealth(samples);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [connected]);

  return useMemo(() => mergeWeightSeries(connected ? health : [], manual), [connected, health, manual]);
}

/** The merged series as TrendChart points, oldest first, in the shown unit. */
export function weightTrendPoints(series: readonly MergedWeightPoint[], units: UnitSystem): TrendPoint[] {
  return [...series]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((point) => ({ date: point.date, value: weightValueInUnit(point.kg, units) }));
}

interface BodyCardProps {
  onOpen: (card: HTMLButtonElement) => void;
}

export function WeightCard({ series, onOpen, onLogWeight }: BodyCardProps & {
  series: readonly MergedWeightPoint[];
  /** Opens the Weight log. Offered as a quiet line only while there are no weigh-ins. */
  onLogWeight?: () => void;
}) {
  const t = useT();
  const units = loadUnitSystem();
  const unitLabel = units === "imperial" ? "lb" : "kg";
  const latest = series[0];
  const points = weightTrendPoints(series, units);
  const value = latest ? weightValueInUnit(latest.kg, units) : null;
  const offerLog = !latest && onLogWeight != null;

  const card = (
    <button
      type="button"
      className={offerLog ? "chart-bento-card chart-bento-card--log-line" : "chart-bento-card"}
      data-testid="charts-card-weight"
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="chart-bento-kick">
        <i className="chart-bento-dot" style={{ background: "var(--mike-accent)" }} aria-hidden="true" />
        <span className="chart-bento-title">{t("Weight")}</span>
        <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
      </span>
      <span className="chart-bento-val">
        <strong>{value == null ? "—" : String(value)}</strong>
        {value != null ? <small>{unitLabel}</small> : null}
      </span>
      <span className="chart-bento-spark-slot">
        <Sparkline
          values={points.map((point) => point.value)}
          height={44}
          color="var(--mike-accent)"
          target={null}
          gradientId="charts-weight-spark"
        />
      </span>
      <span className="chart-bento-foot">
        <span className="chart-bento-foot-target">
          {latest ? t("Updated {date}", { date: formatShort(latest.date) }) : t("No weigh-ins yet")}
        </span>
      </span>
      <span className="sr-only">
        {latest
          ? t("Weight: {value} {unit}. Opens your weight trend.", { value: weightValueInUnit(latest.kg, units), unit: unitLabel })
          : t("No weigh-ins yet. Opens your weight trend.")}
      </span>
    </button>
  );

  if (!offerLog) return card;
  // The line is a sibling of the card button (a button cannot nest in a button)
  // laid over the card's reserved bottom padding.
  return (
    <div className="chart-bento-weight-wrap">
      {card}
      <button type="button" className="chart-bento-quiet-link" data-testid="charts-weight-log-line" onClick={onLogWeight}>
        {t("Log weight +")}
      </button>
    </div>
  );
}

/** The last seven nights' sleep minutes, oldest first; null is a night with no
 *  recording. Empty (not null) while the reads are in flight. */
export function useSleepWeekNights(connected: boolean): readonly (number | null)[] | null {
  const [nights, setNights] = useState<readonly (number | null)[] | null>(null);
  useEffect(() => {
    if (!connected) {
      setNights(null);
      return undefined;
    }
    let active = true;
    Promise.all(
      weekDates(todayKey()).map((night) => readAppleHealthSleep(night, { passive: true }).catch(() => null)),
    ).then((minutes) => {
      if (active) setNights(minutes);
    }).catch(() => {
      if (active) setNights([]);
    });
    return () => {
      active = false;
    };
  }, [connected]);
  return nights;
}

export function SleepCard({ connected, onOpen }: BodyCardProps & { connected: boolean }) {
  const t = useT();
  const nights = useSleepWeekNights(connected);
  const lastNight = nights && nights.length > 0 ? nights[nights.length - 1] : null;
  const anyNight = nights?.some((minutes) => minutes != null) ?? false;

  return (
    <button
      type="button"
      className="chart-bento-card"
      data-testid="charts-card-sleep"
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="chart-bento-kick">
        <i className="chart-bento-dot" style={{ background: "var(--mike-accent)" }} aria-hidden="true" />
        <span className="chart-bento-title">{t("Sleep")}</span>
        <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
      </span>
      <span className="chart-bento-val">
        <strong>{formatSleepDuration(connected ? lastNight : null)}</strong>
      </span>
      <span className="chart-bento-spark-slot">
        <Sparkline
          values={nights ?? []}
          height={44}
          color="var(--mike-accent)"
          target={null}
          gradientId="charts-sleep-spark"
        />
      </span>
      <span className="chart-bento-foot">
        <span className="chart-bento-foot-target">
          {!connected ? t("Connect Apple Health to see sleep") : anyNight ? t("Last 7 nights") : t("No sleep recorded yet")}
        </span>
      </span>
      <span className="sr-only">
        {!connected
          ? t("Apple Health is not connected. Opens the sleep page.")
          : t("Last night: {duration}. Opens the sleep page.", { duration: formatSleepDuration(lastNight) })}
      </span>
    </button>
  );
}

/** The last card on Trends while Apple Health is not connected: one quiet,
 *  full-width row. It runs the same Health permission request Today used. */
export function ConnectHealthCard({ onConnect, connecting }: { onConnect: () => void; connecting: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      className="chart-bento-card chart-bento-card--wide chart-bento-connect"
      data-testid="charts-connect-health"
      onClick={onConnect}
      disabled={connecting}
      aria-busy={connecting}
    >
      <span className="chart-bento-connect-text">{connecting ? t("Connecting…") : t("Connect Apple Health")}</span>
      <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
    </button>
  );
}
