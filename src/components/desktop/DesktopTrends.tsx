import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { NUTRIENT_MAP, NUTRIENTS, type NutrientId } from "../../data/nutrients";
import { addDays, formatShort, todayKey } from "../../lib/dates";
import { useFoodResolver } from "../../lib/foods";
import { loadManualWeightLog, BODY_METRICS_EVENT } from "../../lib/bodyMetrics";
import { buildDiaryHistory, computeTotals } from "../../lib/nutrition";
import { useAppState } from "../../state/AppStateContext";
import { TrendChart } from "../charts/TrendChart";
import { fitPathData, fitSeries } from "../charts/fitCurve";
import { Icon } from "../ui/Icon";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { formatAmountWithUnit } from "../macroTotalsModel";
import { kgToLb, loadUnitSystem } from "../nutrition-setup/units";
import { buildDesktopTrendRows, type TrendsGroup, type TrendsRange, type TrendRow } from "./desktopTrendsModel";
import { DesktopNutrientContext } from "./DesktopNutrientContext";
import { thisPlace } from "../SyncStatus";
import "../../styles/desktop-trends.css";

type Store = { groups: TrendsGroup[]; below: boolean; range: TrendsRange };
let store: Store = { groups: ["Macros", "Vitamins", "Minerals", "Other"], below: false, range: 7 };
/** A nutrient name for the middle of a sentence: lowercase words, but acronyms
 *  and codes keep their capitals ("Vitamin B-12" → "vitamin B-12", "Vitamin C" → "vitamin C"). */
function midSentence(text: string): string {
  return text.split(" ").map((word) => {
    const letters = word.replace(/[^A-Za-z]/g, "");
    return letters && letters === letters.toUpperCase() ? word : word.toLowerCase();
  }).join(" ");
}

const listeners = new Set<() => void>();
function updateStore(next: Partial<Store>) { store = { ...store, ...next }; listeners.forEach((listener) => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
function getStore() { return store; }

/** Context column for Trends: the filters, or the nutrient context while a detail is open. */
export function DesktopTrendsContext() {
  const { state } = useAppState();
  const detailOpen = state.nutrientDetail != null && NUTRIENTS.some(({ id }) => id === state.nutrientDetail);
  if (detailOpen) return <DesktopNutrientContext />;
  return <TrendsFilters />;
}

/** Filter panel for W-11's desktop Trends context column. */
function TrendsFilters() {
  const filters = useSyncExternalStore(subscribe, getStore, getStore);
  return <aside className="desktop-trends-context" aria-label="Trends filters">
    <h2>Filters</h2>
    <fieldset><legend>Show groups</legend>{(["Macros", "Vitamins", "Minerals", "Other"] as TrendsGroup[]).map((group) => <label key={group}><input type="checkbox" checked={filters.groups.includes(group)} onChange={(event) => updateStore({ groups: event.target.checked ? [...filters.groups, group] : filters.groups.filter((item) => item !== group) })} />{group}</label>)}</fieldset>
    <fieldset><legend>Rows</legend><label><input type="checkbox" checked={filters.below} onChange={(event) => updateStore({ below: event.target.checked })} />Below 70% only</label></fieldset>
    <p>Values come from foods logged in {thisPlace()}. Missing or partly reported amounts are left out of averages and days met.</p>
  </aside>;
}

function Sparkline({ points, label }: { points: TrendRow["points"]; label: string }) {
  const values = points.flatMap((p) => p.value == null ? [] : [p.value]);
  if (values.length < 2) return <span className="desktop-trends-empty-spark" role="img" aria-label={`${label}: not enough reported values`}>—</span>;
  const min = Math.min(...values), max = Math.max(...values), spread = max - min || 1;
  const path = points.flatMap((point, i) => point.value == null ? [] : [
    `${points[i - 1]?.value != null ? "L" : "M"}${(i / Math.max(1, points.length - 1) * 100).toFixed(1)},${(20 - (point.value - min) / spread * 17).toFixed(1)}`,
  ]).join(" ");
  const xOf = (i: number) => i / Math.max(1, points.length - 1) * 100;
  const yOf = (v: number) => 20 - (v - min) / spread * 17;
  const fit = fitSeries(points.map((p) => p.value ?? null), { maxGap: 7 }).map((curve) => fitPathData(curve.map((p) => ({ x: xOf(p.x), y: yOf(p.y) }))));
  return <svg className="desktop-trends-spark" viewBox="0 0 100 22" role="img" aria-label={`${label} trend over ${points.length} calendar days`}><path d={path} />{fit.map((d, i) => <path key={`fit-${i}`} className="desktop-trends-spark-fit" data-testid="spark-fit" d={d} />)}</svg>;
}

function Row({ row, onOpen }: { row: TrendRow; onOpen: (id: NutrientId) => void }) {
  return <tr><th scope="row"><button className="desktop-trends-nutrient-link" type="button" onClick={() => onOpen(row.id)}>{row.label}</button><small>{row.unit}</small></th>
    <td>{row.percent == null ? "—" : `${Math.round(row.percent)}%`}</td>
    <td>{row.average == null ? "—" : formatAmountWithUnit(row.average, row.unit)}</td>
    <td>{row.target == null || !row.daysObserved ? "—" : `${row.daysMet}/${row.daysObserved}`}</td>
    <td><Sparkline points={row.points} label={row.label} /></td></tr>;
}

export function DesktopTrends() {
  const { state, dispatch } = useAppState(); const { profile, targets } = useNutritionProfile();
  const filters = useSyncExternalStore(subscribe, getStore, getStore);
  const getFood = useFoodResolver(state.customFoods); const today = todayKey();
  const units = loadUnitSystem();
  const [mode, setMode] = useState<"Daily" | "Range">("Range");
  const [weightTick, setWeightTick] = useState(0);
  const history = useMemo(() => buildDiaryHistory(state.diary, getFood, today), [state.diary, getFood, today]);
  const rows = useMemo(() => buildDesktopTrendRows({ diary: state.diary, getFood, profile, today, history, range: filters.range, personalizedTargets: targets }), [state.diary, getFood, profile, today, history, filters.range, targets]);
  const dailyTotals = useMemo(() => computeTotals(state.diary.filter((entry) => entry.date === state.selectedDate), getFood).totals, [state.diary, state.selectedDate, getFood]);
  const displayRows = mode === "Daily" ? rows.map((row) => {
    const total = dailyTotals[row.id]; const value = total.complete ? total.sum : null;
    return { ...row, average: value, percent: value == null || row.target == null ? null : value / row.target * 100,
      daysMet: value != null && row.target != null && value >= row.target ? 1 : 0, daysObserved: value == null ? 0 : 1,
      points: [{ date: state.selectedDate, value }] };
  }) : rows;
  const visible = displayRows.filter((row) => filters.groups.includes(row.group) && (!filters.below || row.percent == null || row.percent < 70));
  const groups = (["Macros", "Vitamins", "Minerals", "Other"] as TrendsGroup[]).filter((group) => filters.groups.includes(group));
  const selected = state.nutrientDetail ? rows.find((row) => row.id === state.nutrientDetail) : null;
  const historyPoints = (id: NutrientId) => [...history, [today, history.get(today)] as const].map(([date, totals]) => {
    const total = totals?.[id];
    return { date, value: total?.complete ? total.sum : null };
  });
  const entriesFor = () => state.diary.filter((entry) => entry.date === state.selectedDate);
  const open = (id: NutrientId) => dispatch({ type: "openNutrient", nutrientId: id });
  const close = () => dispatch({ type: "closeNutrient" });
  const weightPoints = useMemo(() => {
    const weights = loadManualWeightLog();
    return [
      ...weights.filter(({ date }) => date <= today).map(({ date, kg }) => ({ date, value: units === "imperial" ? kgToLb(kg) : kg })),
      { date: today, value: null },
    ];
  }, [today, weightTick, units]);
  useEffect(() => { const listener = () => setWeightTick((n) => n + 1); window.addEventListener(BODY_METRICS_EVENT, listener); window.addEventListener("storage", listener); return () => { window.removeEventListener(BODY_METRICS_EVENT, listener); window.removeEventListener("storage", listener); }; }, []);

  if (selected) {
    const detailTotal = computeTotals(entriesFor(), getFood).totals[selected.id];
    const referenceLabel = selected.referenceBasis;
    const note = selected.average == null ? `There are no complete reported ${midSentence(selected.label)} amounts in this range.`
      : selected.percent == null ? `Your log averages ${formatAmountWithUnit(selected.average, selected.unit)}. A comparable daily target is not available, so no percentage is shown.`
      : selected.percent < 70 ? `Your complete logged days average ${Math.round(selected.percent)}% of the ${referenceLabel}. Some foods may not report this nutrient.`
      : `Your complete logged days average ${Math.round(selected.percent)}% of the ${referenceLabel}. This describes logged foods only.`;
    return <article className="desktop-trends-page desktop-trends-detail" data-testid="desktop-trend-detail">
      <button type="button" className="desktop-trends-back" onClick={close}><Icon name="chevronLeft" size={16} /> Trends</button><h1>{NUTRIENT_MAP[selected.id].label}</h1>
      <p className="desktop-trends-date">{formatShort(addDays(today, 1 - filters.range))} – {formatShort(today)} · {filters.range} days</p>
      <div className="desktop-trends-stats"><span><small>Range average</small><b>{selected.average == null ? "—" : formatAmountWithUnit(selected.average, selected.unit)}</b></span><span><small>Average of target</small><b>{selected.percent == null ? "—" : `${Math.round(selected.percent)}%`}</b></span><span><small>Days met</small><b>{selected.target == null || !selected.daysObserved ? "—" : `${selected.daysMet}/${selected.daysObserved}`}</b></span></div>
      <p className="desktop-trends-note">{note}</p>
      {detailTotal.sum != null && !detailTotal.complete ? <p className="desktop-trends-note">Today’s amount is partial because one or more foods do not report {midSentence(selected.label)}.</p> : null}
      <TrendChart key={selected.id} points={historyPoints(selected.id)} label={selected.label} unit={selected.unit} target={selected.target ?? undefined} smoothing={selected.id === "energy" ? "ema" : "none"} defaultRange={filters.range === 90 ? "3M" : filters.range === 30 ? "1M" : "1W"} />
    </article>;
  }

  const chartRows = ["energy", "protein", "carbohydrates", "totalFat"].map((id) => rows.find((row) => row.id === id)!).filter(Boolean);
  return <section className="desktop-trends-page" data-testid="desktop-trends">
    <header className="desktop-trends-header"><h1>Trends</h1><div role="group" aria-label="Trends view" className="desktop-trends-segment"><button type="button" aria-pressed={mode === "Daily"} onClick={() => setMode("Daily")}>Daily</button><button type="button" aria-pressed={mode === "Range"} onClick={() => setMode("Range")}>Range</button></div></header>
    {mode === "Daily" ? <p className="desktop-trends-date">Daily nutrients · {formatShort(state.selectedDate)}</p> : null}
    <div className="desktop-trends-range" role="group" aria-label="Date range">{([7, 30, 90] as TrendsRange[]).map((range) => <button key={range} type="button" aria-pressed={filters.range === range} onClick={() => updateStore({ range })}>{range}d</button>)}<span>{formatShort(addDays(today, 1 - filters.range))} – {formatShort(today)}</span></div>
    <p className="desktop-trends-history">Showing {new Set(state.diary.map((entry) => entry.date).filter((date) => date >= addDays(today, 1 - filters.range) && date <= today)).size} logged calendar days of local history. Unlogged days and unknown amounts remain blank.</p>
    {visible.length ? (
      <div className="desktop-trends-table-wrap" role="region" aria-label="Nutrient trends" tabIndex={0}>
        <table className="desktop-trends-table">
          <thead>
            <tr>
              <th scope="col">Nutrient</th>
              <th scope="col">{mode === "Daily" ? "% of target" : "Avg vs target"}</th>
              <th scope="col">{mode === "Daily" ? "Amount" : "Average"}</th>
              <th scope="col">{mode === "Daily" ? "Met" : "Days met"}</th>
              <th scope="col">{mode === "Daily" ? "Trend" : "Daily trend"}</th>
            </tr>
          </thead>
          {groups.map((group) => {
            const groupRows = visible.filter((row) => row.group === group);
            return groupRows.length ? (
              <tbody key={group}>
                <tr className="desktop-trends-group"><th scope="rowgroup" colSpan={5}>{group}</th></tr>
                {groupRows.map((row) => <Row key={row.id} row={row} onOpen={open} />)}
              </tbody>
            ) : null;
          })}
        </table>
      </div>
    ) : <p className="desktop-trends-note">No nutrients match these filters.</p>}
    <p className="desktop-trends-footnote">Days met counts complete logged amounts at or above the reference target. A dash means the amount or comparable target is unknown.</p>
    <section className="desktop-trends-charts" aria-label="Daily trends">{chartRows.map((row) => <section className="desktop-trends-chart-card" key={row.id}><h2>{row.label}</h2><TrendChart points={historyPoints(row.id)} label={row.label} unit={row.unit} target={row.target ?? undefined} compact smoothing={row.id === "energy" ? "ema" : "none"} showLegend /></section>)}
      <section className="desktop-trends-chart-card"><h2>Weight</h2><p className="desktop-trends-chart-note">Manual weight entries · {thisPlace()}</p><TrendChart points={weightPoints} label="Weight" unit={units === "imperial" ? "lb" : "kg"} compact showLegend /></section></section>
  </section>;
}
