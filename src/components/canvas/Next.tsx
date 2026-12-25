import { useMemo, useState } from "react";
import { haptic } from "../../lib/haptics";
import { Icon } from "../ui/Icon";
import { dayName, RANGES, useMetrics, useWater, whole, type Metric, type RangeId } from "./data";
import { AddRound, Bar, Card, Days, EmptyMeal, FoodRow, macroColor, mealMacros, Rest, useDay, WaterRow, WeightRow, type Day, type Meal } from "./easy";
import { daySentence, nextMeal, share, standing, type Goal } from "./goals";
import { Chips, Reveal, Swap, TextAction } from "./kit";
import { MoreTrends } from "./parts";
import { metricPage, MetricChart, plainMetrics, story } from "./Plain";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** J, "Next": one thing first. The card on top says where the day stands and offers the next meal. Under it every goal is in
 *  one of two lists, still to go or reached, so the answer is the list it is in. Meals are one line each and open in place. */

function Hero({ p, day }: { p: TodayCanvas; day: Day }) {
  const { state, by } = standing(day.kcal), eaten = whole(day.kcal.eaten ?? 0), logged = day.foods.length > 0;
  const next = day.when === "past" ? undefined : nextMeal(day.meals), again = next && day.when === "today" ? day.usual.list.find(u => u.id === next.id) : undefined;
  const told = daySentence(day.macros, logged, day.when);
  const [number, words] = state === "no-goal" ? [eaten, "calories eaten"] : [whole(by), state === "over" ? "calories over" : day.when === "past" ? "calories under" : "calories left"];
  return <Card className="ez-hero">
    <p className="ez-big"><Swap id={p.date}>{number}</Swap><span>{words}</span></p>
    <Bar of={day.kcal} big/>
    {day.kcal.goal ? <p className="ez-note">{eaten} eaten of {whole(day.kcal.goal)}</p> : null}
    {told ? <p className="ez-told">{told}</p> : null}
    {next ? <><button type="button" className="cv-cta" onClick={next.add}>Add to {next.name}</button>
      {again ? <div className="ez-again"><EmptyMeal meal={next} day={day}/></div> : null}</> : null}
  </Card>;
}

function GoalRow({ goal }: { goal: Goal }) {
  const { state, by } = standing(goal), done = state === "reached" || state === "over";
  return <div className="ez-goalrow"><p><span>{goal.name}</span><b>{done ? <><Icon name="check" size={20}/>{state === "over" ? `${whole(by)} ${goal.unit} over` : "Reached"}</> : `${whole(by)} ${goal.unit} to go`}</b></p>
    {done ? null : <Bar of={goal} color={macroColor(goal.id)}/>}<small>{whole(goal.eaten ?? 0)} of {whole(goal.goal!)} {goal.unit}</small></div>;
}

function MealLine({ meal, day }: { meal: Meal; day: Day }) {
  const [open, setOpen] = useState(false);
  if (!meal.list.length) return <div className="ez-row"><span>{meal.name}<small>Nothing yet</small></span><AddRound meal={meal}/></div>;
  return <div><button type="button" className="ez-row" aria-expanded={open} aria-controls={`nx-${meal.id}`} onClick={() => { haptic("selection"); setOpen(!open); }}>
      <span>{meal.name}<small>{meal.list.map(f => f.name).join(", ")}</small></span><b>{whole(meal.kcal)}</b><Icon name="chevronDown" size={16}/></button>
    <Reveal open={open} id={`nx-${meal.id}`}><div className="ez-open"><p className="ez-note">{mealMacros(meal.list)}</p>{meal.list.map(f => <FoodRow key={f.entry.id} food={f} onOpen={day.edit}/>)}
      <TextAction icon="plus" onClick={meal.add}>Add food</TextAction></div></Reveal></div>;
}

export function NextToday(p: TodayCanvas) {
  const day = useDay(p), water = useWater(p.date);
  const goals = day.macros.filter(g => g.goal), done = goals.filter(g => ["reached", "over"].includes(standing(g).state)), going = goals.filter(g => !done.includes(g)).sort((a, b) => share(a) - share(b));
  return <><div className="cv ez" data-testid="canvas-today">
    <Days p={p}/>
    <Hero p={p} day={day}/>
    {going.length ? <Card title={day.when === "past" ? "Not reached" : "Still to go"}><div className="ez-rows">{going.map(g => <GoalRow key={g.id} goal={g}/>)}</div></Card> : null}
    {done.length ? <Card title="Reached"><div className="ez-rows">{done.map(g => <GoalRow key={g.id} goal={g}/>)}</div></Card> : null}
    <Card title="Meals" note={<>{whole(day.kcal.eaten ?? 0)} <small>cal</small></>}><div className="ez-rows">{day.meals.map(m => <MealLine key={m.id} meal={m} day={day}/>)}</div></Card>
    <Card title="Also today"><div className="ez-rows"><WaterRow date={p.date} water={water}/><WeightRow/>
      <button type="button" className="ez-row" onClick={p.openMicros}><span>Vitamins and minerals<small>{p.score.covered} of {p.score.total} at their daily goal</small></span><Icon name="chevronRight" size={16}/></button></div></Card>
  </div><Rest p={p}/></>;
}

/** What happened, as the title of its chart. */
function headline(m: Metric): string {
  if (m.headline == null) return `No ${m.name.toLowerCase()} logged`;
  const value = `${m.format(m.headline)}${m.unit ? ` ${m.unit}` : ""}`;
  return m.id === "weight" ? `You weigh ${value}` : m.id === "calories" ? `You ate ${value} a day` : m.id === "protein" ? `You ate ${value} of protein a day` : m.id === "sleep" ? `You slept ${value} a night` : `You lifted ${value}`;
}

/** The change beside it, in words. */
function change(m: Metric, span: string): string {
  if (m.id === "weight") return story(m, span);
  if (m.change == null || m.headline == null) return `Over ${span}`;
  if (Math.abs(m.change) < Math.abs(m.headline) * .02) return `About the same as the ${span} before`;
  const size = m.id === "sleep" ? `${Math.round(Math.abs(m.change))} min` : `${m.format(Math.abs(m.change))} ${m.unit}`;
  return `${size} ${m.change < 0 ? "less" : "more"} than the ${span} before`;
}

export function NextTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("30"), { days, metrics: raw } = useMetrics(p, range), metrics = useMemo(() => plainMetrics(raw), [raw]);
  const span = RANGES.find(([r]) => r === range)![1];
  return <><div className="cv ez" data-testid="canvas-trends">
    <Chips label="Range" options={RANGES} value={range} onChange={r => { haptic("selection"); setRange(r); }}/>
    <p className="ez-note">Slide along any chart to read a day.</p>
    {metrics.map(m => { const page = metricPage(m.id);
      return <Card key={m.id}><h2 className="ez-said">{headline(m)}</h2>
        {m.values.some(v => v != null) ? <MetricChart metric={m} days={days} range={range} idle={change(m, span)}/> : null}
        <div className="ez-links">{m.id === "weight" ? <TextAction icon="plus" onClick={p.logWeight}>Log weight</TextAction> : null}{page ? <TextAction icon="trends" onClick={from => p.open(page[0], from)}>{page[1]}</TextAction> : null}</div></Card>; })}
    <Card><div className="ez-rows"><button type="button" className="ez-row" onClick={e => p.open("micros", e.currentTarget)}><span>Vitamins and minerals<small>{p.score.covered} of {p.score.total} at their goal, {dayName(p.date)}</small></span><Icon name="chevronRight" size={16}/></button>
      {p.healthOn ? null : <button type="button" className="ez-row" onClick={p.connectHealth}><span>Connect sleep<small>From Apple Health</small></span><Icon name="chevronRight" size={16}/></button>}</div></Card>
  </div><MoreTrends weight={p.weight} cards/></>;
}
