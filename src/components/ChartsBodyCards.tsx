import { useEffect, useMemo, useState } from "react";
import { formatDate, formatNumber, useT } from "../i18n";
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
import { addDays, formatShort, todayKey } from "../lib/dates";
import { weekDates } from "../lib/sleepAnalysis";
import { haptic } from "../lib/haptics";
import { kgToLb, loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
import { Icon } from "./ui/Icon";
import { PillTabs } from "./train/PillTabs";
import { StockLine, evenPoints, type StockPoint } from "./trends/StockLine";
import { StepFill } from "./dither/StepFill";
import { TrendTile, TrendTileLink, useTrendTileClose } from "./trends/TrendTile";
import { dayNumber } from "./charts/trendChartModel";
import type { TrendPoint } from "./charts/TrendChart";
import "../styles/phone-trends.css";

/** The Weight and Sleep squares of Trends, the cards they grow into, and the
 *  shared weight series behind them; the weight detail page reuses the series
 *  this hook builds.
 *
 *  Everything is honest about what it has: no weigh-ins, no Health connection or
 *  no recorded sleep each say so in a few words — no number is ever invented. */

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

/* ---- Weight ---- */

type WeightRange = "1M" | "3M" | "1Y" | "All";
const RANGE_DAYS: readonly (readonly [WeightRange, number])[] = [["1M", 30], ["3M", 91], ["1Y", 365]];

interface WeighIn { date: string; value: number }

function weighInsIn(points: readonly WeighIn[], range: WeightRange, today: string): readonly WeighIn[] {
  const days = RANGE_DAYS.find(([id]) => id === range)?.[1];
  if (days == null) return points;
  const from = addDays(today, -(days - 1));
  return points.filter((point) => point.date >= from);
}

/** Placed by real dates, so a fortnight without weigh-ins is a fortnight wide. */
function byDate(points: readonly WeighIn[]): StockPoint[] {
  if (!points.length) return [];
  const first = dayNumber(points[0].date);
  const span = Math.max(1, dayNumber(points[points.length - 1].date) - first);
  return points.map((point) => ({ x: (dayNumber(point.date) - first) / span, y: point.value }));
}

function WeightDetail({ points, unit, onLogWeight, onOpenPage }: {
  points: readonly WeighIn[];
  unit: string;
  onLogWeight: (from: HTMLButtonElement) => void;
  onOpenPage: (from: HTMLButtonElement) => void;
}) {
  const t = useT();
  const today = todayKey();
  const ranges: WeightRange[] = [...RANGE_DAYS.map(([id]) => id).filter((id) => weighInsIn(points, id, today).length >= 2), "All"];
  const [chosen, setRange] = useState<WeightRange>("3M");
  const range = ranges.includes(chosen) ? chosen : "All";
  const [picked, setPicked] = useState<number | null>(null);
  const shown = useMemo(() => weighInsIn(points, range, today), [points, range, today]);
  const line = useMemo(() => byDate(shown), [shown]);
  const at = picked != null && shown[picked] ? shown[picked] : shown[shown.length - 1];
  const change = at && shown.length > 1 ? Math.round((at.value - shown[0].value) * 10) / 10 : null;
  const since = shown[0] ? formatShort(shown[0].date) : "";
  const changeText = change == null || at === shown[0] ? null
    : change === 0 ? t("No change since {date}", { date: since })
      : t("{change} since {date}", { change: `${change > 0 ? "+" : "−"}${formatNumber(Math.abs(change))} ${unit}`, date: since });

  return (
    <div className="tt-stack">
      <div>
        <p className="tt-headline trends-headline" data-testid="charts-weight-headline">{at ? <>{formatNumber(at.value)}<small>{unit}</small></> : "—"}</p>
        <p className="tt-sub trends-sub" data-testid="charts-weight-sub">
          {at ? [formatShort(at.date), changeText].filter(Boolean).join(" · ") : t("No weigh-ins yet")}
        </p>
      </div>
      {ranges.length > 1 ? (
        // The pill tabs are Train's: their styles sit under .tr, their ink under .trends-focus.
        <div className="tr trends-focus trends-range">
          <PillTabs
            testId="charts-weight-range"
            label={t("Weight range")}
            items={ranges.map((id) => ({ id, label: id === "All" ? t("All") : id }))}
            value={range}
            onChange={(next) => { setRange(next); setPicked(null); }}
          />
        </div>
      ) : null}
      {line.length > 1 ? (
        <div>
          <div className="trends-plot">
            <StockLine
              points={line}
              Fill={StepFill}
              drawKey={range}
              picked={picked}
              onPick={setPicked}
              label={at ? `${t("Weight")}. ${formatNumber(at.value)} ${unit}, ${formatShort(at.date)}` : t("Weight")}
            />
          </div>
          <div className="tt-axis"><span>{since}</span><span>{formatShort(shown[shown.length - 1].date)}</span></div>
        </div>
      ) : null}
      <button type="button" className="trends-action" data-testid="charts-weight-log" onClick={(e) => { haptic("light"); onLogWeight(e.currentTarget); }}>
        {t("Log weight")}
      </button>
      <TrendTileLink testId="charts-card-weight-details" onClick={onOpenPage}>{t("See weight history")}</TrendTileLink>
    </div>
  );
}

interface BodyCardProps {
  /** Opens the full page; the button that asked gets focus back when it closes. */
  onOpen: (from: HTMLButtonElement) => void;
  /** The square was tapped open. */
  onExpand?: () => void;
}

export function WeightCard({ series, onOpen, onExpand, onLogWeight }: BodyCardProps & {
  series: readonly MergedWeightPoint[];
  onLogWeight: (from: HTMLButtonElement) => void;
}) {
  const t = useT();
  const units = loadUnitSystem();
  const unit = units === "imperial" ? "lb" : "kg";
  const points = useMemo<WeighIn[]>(
    () => [...series].sort((a, b) => a.date.localeCompare(b.date)).map((p) => ({ date: p.date, value: weightValueInUnit(p.kg, units) })),
    [series, units],
  );
  const latest = points[points.length - 1];
  // The square draws the last three months, or everything when that is not a line yet.
  const recent = weighInsIn(points, "3M", todayKey());
  const line = byDate(recent.length >= 2 ? recent : points);

  return (
    <TrendTile
      id="weight"
      testId="charts-card-weight"
      title={t("Weight")}
      label={latest ? `${t("Weight")}. ${formatNumber(latest.value)} ${unit}, ${formatShort(latest.date)}` : `${t("Weight")}. ${t("No weigh-ins yet")}`}
      onOpen={onExpand}
      expanded={() => <WeightDetail points={points} unit={unit} onLogWeight={onLogWeight} onOpenPage={onOpen} />}
    >
      <span className="tt-value" data-empty={latest ? undefined : "true"}>{latest ? <>{formatNumber(latest.value)}<small>{unit}</small></> : "—"}</span>
      {line.length > 1
        ? <span className="tt-plot"><StockLine points={line} Fill={StepFill} /></span>
        : <span className="tt-note trends-empty">{latest ? formatShort(latest.date) : t("No weigh-ins yet")}</span>}
    </TrendTile>
  );
}

/* ---- Sleep ---- */

/** The last seven nights' sleep minutes, oldest first; null is a night with no
 *  recording. null instead of a list while the reads are in flight. */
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

function weekdayLetter(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return formatDate(new Date(year, month - 1, day), { weekday: "narrow" });
}

/** The action inside a card that needs Apple Health. A refused request closes the card, so the message
 *  about it is not left behind the glass. */
export function ConnectHealthAction({ onConnect, connecting }: { onConnect: () => unknown; connecting: boolean }) {
  const t = useT();
  const close = useTrendTileClose();
  return (
    <button
      type="button"
      className="trends-action"
      data-testid="charts-card-connect"
      disabled={connecting}
      aria-busy={connecting}
      onClick={async () => { if (await onConnect() === false) close?.(); }}
    >
      {connecting ? t("Connecting…") : t("Connect Apple Health")}
    </button>
  );
}

function SleepDetail({ connected, nights, onConnect, connecting, onOpenPage }: {
  connected: boolean;
  nights: readonly (number | null)[] | null;
  onConnect: () => unknown;
  connecting: boolean;
  onOpenPage: (from: HTMLButtonElement) => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState<number | null>(null);
  if (!connected) {
    return (
      <div className="tt-stack">
        <p className="trends-line">{t("Connect Apple Health to see sleep")}</p>
        <ConnectHealthAction onConnect={onConnect} connecting={connecting} />
      </div>
    );
  }
  const dates = weekDates(todayKey());
  const recorded = (nights ?? []).flatMap((minutes, i) => minutes == null ? [] : [{ date: dates[i], minutes }]);
  const line = evenPoints(nights ?? []);
  const night = picked != null ? recorded[picked] : undefined;
  const average = recorded.length ? Math.round(recorded.reduce((sum, n) => sum + n.minutes, 0) / recorded.length) : null;

  return (
    <div className="tt-stack">
      <div>
        <p className="tt-headline trends-headline" data-testid="charts-sleep-headline">{formatSleepDuration(night ? night.minutes : average)}</p>
        <p className="tt-sub trends-sub" data-testid="charts-sleep-sub">
          {night ? formatShort(night.date) : nights == null ? t("Loading sleep…") : average == null ? t("No sleep recorded yet") : t("Average of the last 7 nights")}
        </p>
      </div>
      {recorded.length > 0 ? (
        <div>
          {line.length > 1 ? (
            <div className="trends-plot trends-plot--week">
              <StockLine points={line} Fill={StepFill} picked={picked} onPick={setPicked} label={t("Last 7 nights")} />
            </div>
          ) : null}
          <div className="tt-axis trends-week" aria-hidden="true">{dates.map((date) => <span key={date}>{weekdayLetter(date)}</span>)}</div>
        </div>
      ) : null}
      <TrendTileLink testId="charts-card-sleep-details" onClick={onOpenPage}>{t("See sleep details")}</TrendTileLink>
    </div>
  );
}

export function SleepCard({ connected, onConnect, connecting, onOpen, onExpand }: BodyCardProps & {
  connected: boolean;
  onConnect: () => unknown;
  connecting: boolean;
}) {
  const t = useT();
  const nights = useSleepWeekNights(connected);
  const lastNight = connected && nights && nights.length > 0 ? nights[nights.length - 1] : null;
  const anyNight = nights?.some((minutes) => minutes != null) ?? false;
  const line = evenPoints(nights ?? []);
  const empty = !connected ? t("Connect Apple Health") : nights && !anyNight ? t("No sleep recorded yet") : null;

  return (
    <TrendTile
      id="sleep"
      testId="charts-card-sleep"
      title={t("Sleep")}
      label={!connected
        ? `${t("Sleep")}. ${t("Connect Apple Health to see sleep")}`
        : `${t("Sleep")}. ${t("Last night")}: ${formatSleepDuration(lastNight)}`}
      onOpen={onExpand}
      expanded={() => <SleepDetail connected={connected} nights={nights} onConnect={onConnect} connecting={connecting} onOpenPage={onOpen} />}
    >
      <span className="tt-value" data-empty={lastNight == null ? "true" : undefined}>{formatSleepDuration(lastNight)}</span>
      {empty ? <span className="tt-note trends-empty">{empty}</span>
        : <span className="tt-plot">{line.length > 1 ? <StockLine points={line} Fill={StepFill} /> : null}</span>}
    </TrendTile>
  );
}

/** The last row on Trends while Apple Health is not connected: one quiet,
 *  full-width row. It runs the same Health permission request Today used. */
export function ConnectHealthCard({ onConnect, connecting }: { onConnect: () => void; connecting: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      className="trends-connect"
      data-testid="charts-connect-health"
      onClick={onConnect}
      disabled={connecting}
      aria-busy={connecting}
    >
      <span>{connecting ? t("Connecting…") : t("Connect Apple Health")}</span>
      <Icon name="chevronRight" size={16} />
    </button>
  );
}
