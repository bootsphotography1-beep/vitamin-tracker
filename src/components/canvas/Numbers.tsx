import { useMemo, useState } from "react";
import { haptic } from "../../lib/haptics";
import { Icon } from "../ui/Icon";
import { RANGES, signed, useMetrics, whole, useWater, type MetricId, type RangeId } from "./data";
import { AddRound, Card, Days, EmptyMeal, FoodRow, mealMacros, MicrosRow, Rest, useDay, WaterRow, WeightRow } from "./easy";
import { standing, type Goal } from "./goals";
import { Chips, Reveal, TextAction } from "./kit";
import { MoreTrends } from "./parts";
import { metricPage, MetricChart, plainMetrics } from "./Plain";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** H, "Numbers": the day as one small table. Eaten, goal and left sit in straight columns, so every question is one row and
 *  nothing has to be read off a shape. Meals keep their portions and their macros, written out. */

const amount = (g: Goal, n: number | null) => n == null ? "—" : g.unit === "g" ? `${whole(n)} g` : whole(n);
const left = (g: Goal) => { const { state, by } = standing(g); return state === "no-goal" ? "—" : state === "over" ? `${amount(g, by)} over` : amount(g, by); };

export function NumbersToday(p: TodayCanvas) {
  const day = useDay(p), water = useWater(p.date), rows = [day.kcal, ...day.macros], goals = rows.some(r => r.goal);
  return <><div className="cv ez" data-testid="canvas-today">
    <Days p={p}/>
    <Card className="ez-table-card">
      <table className="ez-table" data-goals={goals || undefined}>
        <thead><tr><th scope="col"><span className="ez-hidden">Nutrient</span></th><th scope="col">Eaten</th>{goals ? <><th scope="col">Goal</th><th scope="col">Left</th></> : null}</tr></thead>
        <tbody>{rows.map(g => <tr key={g.id} data-lead={g.id === "energy" || undefined}><th scope="row">{g.name}</th><td>{amount(g, g.eaten)}</td>
          {goals ? <><td>{amount(g, g.goal)}</td><td data-over={standing(g).state === "over" || undefined}>{left(g)}</td></> : null}</tr>)}</tbody>
      </table>
    </Card>
    {day.meals.map(meal => <Card key={meal.id} title={meal.name} note={meal.list.length ? <>{whole(meal.kcal)} <small>cal</small></> : null} action={<AddRound meal={meal}/>}>
      {meal.list.length ? <><p className="ez-note">{mealMacros(meal.list)}</p><div className="ez-rows">{meal.list.map(f => <FoodRow key={f.entry.id} food={f} onOpen={day.edit}/>)}</div></> : <EmptyMeal meal={meal} day={day}/>}
    </Card>)}
    <Card title="Also today"><div className="ez-rows"><WaterRow date={p.date} water={water}/><WeightRow/><MicrosRow score={p.score} onOpen={p.openMicros}/></div></Card>
  </div><Rest p={p}/></>;
}

export function NumbersTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("30"), [open, setOpen] = useState<MetricId | null>(null);
  const { days, metrics: raw } = useMetrics(p, range), metrics = useMemo(() => plainMetrics(raw), [raw]);
  return <><div className="cv ez" data-testid="canvas-trends">
    <Chips label="Range" options={RANGES} value={range} onChange={r => { haptic("selection"); setRange(r); }}/>
    <Card className="ez-table-card">
      <p className="ez-columns" aria-hidden="true"><span/><span>{RANGES.find(([r]) => r === range)![1]}</span><span>Change</span></p>
      <div className="ez-rows">{metrics.map(m => { const on = open === m.id, page = metricPage(m.id);
        return <div key={m.id}><button type="button" className="ez-row ez-row--table" aria-expanded={on} aria-controls={`nb-${m.id}`} onClick={() => { haptic("selection"); setOpen(on ? null : m.id); }}>
            <span>{m.name}<small>{m.id === "weight" ? "Latest" : m.id === "training" ? "In total" : m.id === "sleep" ? "Each night" : "Each day"}</small></span>
            <b>{m.headline == null ? "—" : <>{m.format(m.headline)}{m.unit ? <small> {m.unit}</small> : null}</>}</b>
            <span className="ez-change">{m.change == null ? "—" : signed(m, m.change)}</span><Icon name="chevronDown" size={16}/></button>
          <Reveal open={on} id={`nb-${m.id}`}>{on ? <div className="ez-open"><MetricChart metric={m} days={days} range={range} idle="Slide along the chart to read a day"/>
            <div className="ez-links">{m.id === "weight" ? <TextAction icon="plus" onClick={p.logWeight}>Log weight</TextAction> : null}{page ? <TextAction icon="trends" onClick={from => p.open(page[0], from)}>{page[1]}</TextAction> : null}</div></div> : null}</Reveal></div>; })}</div>
      <p className="ez-note">Change is against the {RANGES.find(([r]) => r === range)![1]} before. Tap a row for its chart.</p>
    </Card>
    <Card><div className="ez-rows"><MicrosRow score={p.score} onOpen={from => p.open("micros", from)}/>
      {p.healthOn ? null : <button type="button" className="ez-row" onClick={p.connectHealth}><span>Connect sleep<small>From Apple Health</small></span><Icon name="chevronRight" size={16}/></button>}</div></Card>
  </div><MoreTrends weight={p.weight} cards/></>;
}
