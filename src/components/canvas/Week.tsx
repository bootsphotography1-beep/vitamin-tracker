import { useMemo, useState } from "react";
import { formatDate } from "../../i18n";
import { addDays, isFuture, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { computeTotals } from "../../lib/nutrition";
import { useAppState } from "../../state/AppStateContext";
import { Icon } from "../ui/Icon";
import { dayName, MACRO, mean, one, useMetrics, useWater, whole, type Metric, type MetricId } from "./data";
import { Bar, Card, macroColor, MicrosRow, Rest, useDay, WaterRow, WeekBars, WeightRow } from "./easy";
import { standing, weekEnding } from "./goals";
import { Chips, Round, Swap, TextAction } from "./kit";
import { MoreTrends } from "./parts";
import { metricPage, plainMetrics } from "./Plain";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** K, "Week": today beside the six days before it. Seven wide bars with their numbers on them are also how you change days.
 *  The meals below are the app's own, so nothing you can do to a food is lost. */

const weekday = (day: string) => formatDate(new Date(`${day}T12:00`), { weekday: "short" });
const VIEW = "mike:canvas-preview:week-view";
type View = "eaten" | "left";

export function WeekToday(p: TodayCanvas) {
  const { state, dispatch } = useAppState(), day = useDay(p), water = useWater(p.date), today = todayKey();
  const [view, setView] = useState<View>(() => sessionStorage.getItem(VIEW) === "left" ? "left" : "eaten");
  const days = useMemo(() => weekEnding(p.date, today), [p.date, today]);
  const kcal = useMemo(() => days.map(d => computeTotals(state.diary.filter(e => e.date === d), p.getFood).kcal), [days, state.diary, p.getFood]);
  const go = (to: string) => { haptic("selection"); dispatch({ type: "setDate", date: to }); };
  const goal = day.kcal.goal, { state: at, by } = standing(day.kcal), left = view === "left" && goal != null;
  const under = day.when === "past" ? "under" : "left";
  const usual = mean(kcal.filter((_, i) => days[i] !== today));
  return <><div className="cv ez" data-testid="canvas-today">
    <Card className="ez-hero">
      {goal ? <Chips label="Show" options={[["eaten", "Eaten"], ["left", "Left"]] as const} value={view} onChange={v => { haptic("selection"); setView(v); sessionStorage.setItem(VIEW, v); }}/> : null}
      <p className="ez-big"><Swap id={p.date + view}>{left ? whole(by) : whole(day.kcal.eaten ?? 0)}</Swap><span>{!left ? "calories eaten" : at === "over" ? "calories over" : `calories ${under}`}</span></p>
      <WeekBars label="Calories, by day" goal={goal} bars={days.map((d, i) => ({ key: d, day: d, label: weekday(d), value: kcal[i]!, text: kcal[i] == null ? "–" : whole(kcal[i]!), said: kcal[i] == null ? ", nothing logged" : " calories", on: d === p.date, soFar: d === today, disabled: isFuture(d), pick: () => go(d) }))}/>
      <p className="ez-note">{goal ? `Goal ${whole(goal)}, dashed.` : ""}{usual == null ? "" : ` Average ${whole(usual)}.`}</p>
      <div className="ez-between"><Round icon="chevronLeft" label="The week before" onClick={() => go(addDays(p.date, -7))}/><p>{dayName(days[0]!).replace(/^\w+, /, "")} to {days[6] === today ? "today" : dayName(days[6]!).replace(/^\w+, /, "")}</p>
        <Round icon="chevronRight" label="The week after" disabled={days[6]! >= today} onClick={() => go(addDays(p.date, 7) > today ? today : addDays(p.date, 7))}/></div>
    </Card>
    <Card><div className="ez-macros">{day.macros.map(g => { const s = standing(g), rest = left && g.goal != null;
      return <div key={g.id}><p><span>{g.name}</span><b>{g.eaten == null && !rest ? "—" : rest ? `${whole(s.by)} g ${s.state === "over" ? "over" : under}` : <>{whole(g.eaten!)} g{g.goal ? <small> of {whole(g.goal)}</small> : null}</>}</b></p><Bar of={g} color={macroColor(g.id)}/></div>; })}</div></Card>
  </div>
  <div className="ez-rest">{p.meals}</div>
  <div className="cv ez"><Card title="Also today"><div className="ez-rows"><WaterRow date={p.date} water={water}/><WeightRow/><MicrosRow score={p.score} onOpen={p.openMicros}/></div></Card></div>
  <Rest p={p}/></>;
}

/** Hours and minutes in the width of a bar: "7:12". */
const short = (m: Metric, v: number) => m.id === "sleep" ? `${Math.floor(Math.round(v) / 60)}:${String(Math.round(v) % 60).padStart(2, "0")}` : m.id === "training" && v >= 10_000 ? `${one(v / 1000)}k` : m.format(v);

export function WeekTrends(p: TrendsCanvas) {
  const { days, metrics: raw } = useMetrics(p, "14"), metrics = useMemo(() => plainMetrics(raw), [raw]);
  const charted = metrics.filter(m => m.kind === "bars"), weight = metrics.find(m => m.id === "weight")!;
  const [id, setId] = useState<MetricId>("calories"), [picked, setPicked] = useState<string | null>(null);
  const m = charted.find(x => x.id === id) ?? charted[0]!, page = metricPage(m.id), total = m.id === "training", sum = (v: (number | null)[]) => v.reduce<number>((a, b) => a + (b ?? 0), 0);
  // Today is still going, so it stays out of the average.
  const before = m.values.slice(0, 7), week = m.values.slice(7), whole7 = (v: (number | null)[]) => total ? sum(v) : mean(v);
  const now = whole7(m.partial ? week.slice(0, 6) : week), then = whole7(before), at = picked ? days.indexOf(picked) : -1;
  const value = at >= 0 ? m.values[at] ?? null : now, unit = m.unit ? ` ${m.unit}` : "", each = total ? "" : m.id === "sleep" ? " a night" : " a day";
  return <><div className="cv ez" data-testid="canvas-trends">
    <Card className="ez-hero">
      <Chips label="Show" options={charted.map(x => [x.id, x.name] as const)} value={m.id} onChange={x => { haptic("selection"); setPicked(null); setId(x); }}/>
      <p className="ez-big">{value == null ? <span>{total ? "Rest day" : "Nothing logged"}</span> : <><Swap id={m.id + picked}>{m.format(value)}</Swap><span>{`${m.unit}${at >= 0 ? "" : each}`.trim() || "in total"}</span></>}</p>
      <p className="ez-note" aria-live="polite">{at >= 0 ? dayName(days[at]!, "long") : `Last 7 days. The 7 before: ${then == null ? "nothing logged" : m.format(then) + unit + each}.`}</p>
      <WeekBars label={`${m.name}, by day`} goal={m.goal} color={m.id === "protein" ? MACRO.protein : undefined} bars={week.map((v, i) => { const d = days[7 + i]!; return { key: d, day: d, label: weekday(d), value: v, text: v == null ? "–" : short(m, v), said: v == null ? (total ? ", rest day" : ", nothing logged") : m.id === "sleep" ? " hours" : unit, on: picked === d, soFar: m.partial && i === 6, pick: () => { haptic("selection"); setPicked(picked === d ? null : d); } }; })}/>
      {m.goal ? <p className="ez-note">Goal {m.format(m.goal)}{unit}, dashed.</p> : null}
      {page ? <div className="ez-links"><TextAction icon="trends" onClick={from => p.open(page[0], from)}>{page[1]}</TextAction></div> : null}
    </Card>
    <Card title="Weight" note={weight.headline == null ? null : <>{weight.format(weight.headline)} <small>{weight.unit}</small></>}>
      <p className="ez-note">{weight.change == null ? "Log your weight to see it change." : Math.abs(weight.change) < .1 ? "Steady over 2 weeks" : `${weight.change < 0 ? "Down" : "Up"} ${weight.format(Math.abs(weight.change))} ${weight.unit} in 2 weeks`}</p>
      <div className="ez-links"><TextAction icon="plus" onClick={p.logWeight}>Log weight</TextAction><TextAction icon="trends" onClick={from => p.open("weight", from)}>Weight history</TextAction></div></Card>
    <Card><div className="ez-rows"><MicrosRow score={p.score} onOpen={from => p.open("micros", from)}/>
      {p.healthOn ? null : <button type="button" className="ez-row" onClick={p.connectHealth}><span>Connect sleep<small>From Apple Health</small></span><Icon name="chevronRight" size={16}/></button>}</div></Card>
  </div><MoreTrends weight={p.weight} cards/></>;
}
