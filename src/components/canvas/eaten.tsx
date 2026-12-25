import type { CSSProperties } from "react";
import { isFuture, todayKey } from "../../lib/dates";
import { MACRO, whole, type MacroId } from "./data";
import { arrival, between, eatenSlices, type Slice } from "./stack";
import type { TodayCardCanvas } from "./slot";

/** Four top cards for Today that show what you have had, from the second design argument (docs/design/today-card-debate-2026-12-24.md).
 *  Calories eaten lead, every gram stands beside its goal, and nothing says what is left. Past the goal is never a warning: Mike keeps smiling. */

const paint = (id: string) => MACRO[id as MacroId] ?? "var(--mike-ink)";
interface Had { id: string; name: string; grams: number | null; goal: number | null }

function useDay(p: TodayCardCanvas) {
  const had = p.eaten ?? 0, goal = p.goal && p.goal > 0 ? p.goal : null, state = arrival(had, goal), logged = had > 0;
  const macros: Had[] = p.macros.map(m => ({ id: m.id, name: m.label, grams: m.grams ?? (logged ? null : 0), goal: m.targetGrams && m.targetGrams > 0 ? m.targetGrams : null }));
  const later = isFuture(p.date), words = later ? "calories" : "calories eaten";
  return { had, goal, state, logged, macros, words, there: state === "reached" || state === "past",
    none: later ? "Nothing planned yet" : p.date === todayKey() ? "Nothing eaten yet" : "Nothing logged",
    said: `${whole(had)}${goal ? ` of ${whole(goal)}` : ""} ${words}`, slices: eatenSlices(p.eaten, macros.map(m => ({ id: m.id, eaten: m.grams }))) };
}
type Day = ReturnType<typeof useDay>;
/** A dash when food was logged but none of it said how much. */
const grams = (m: Had) => m.grams == null ? "–" : whole(m.grams);

/** Mike from the app icon, in the text color. He smiles all day and laughs once the goal is reached. */
export const Mike = ({ laughs, lean }: { laughs?: boolean; lean?: boolean }) => <svg className="cve-mike" viewBox="0 0 36 48" aria-hidden="true">
  <circle className="cve-air" cx="18" cy="30" r="21"/>
  <g transform={lean ? "rotate(8 18 30)" : undefined}><path d="M18 14C18 6.5 12.5 2 5 2c0 7.5 5 12 13 12Z"/><path d="M18 14c0-7.5 5.5-12 13-12 0 7.5-5 12-13 12Z"/><circle cx="18" cy="30" r="18"/>
    <path className="cve-line" d="M8.5 29q3-4.5 6 0M21.5 29q3-4.5 6 0"/>{laughs ? <path className="cve-mouth" d="M11.5 33.5h13q-6.5 11-13 0Z"/> : <path className="cve-line" d="M13 35q5 4.5 10 0"/>}</g>
</svg>;
const Check = () => <svg className="cve-check" viewBox="0 0 12 10" aria-hidden="true"><path d="M1.5 5.5l3 3 6-7"/></svg>;
const Slices = ({ of }: { of: readonly Slice[] }) => <>{of.map(s => <i key={s.id} data-macro={s.id} style={{ flexGrow: s.to - s.from, background: paint(s.id) }}/>)}</>;
/** "1,498 calories eaten", or one plain sentence before the first bite. */
const Headline = ({ day }: { day: Day }) => <p className="cve-say" data-none={day.logged ? undefined : ""}>{day.logged ? <><b>{whole(day.had)}</b> {day.words}</> : day.none}</p>;
/** Name over amount, in places that never move. */
const Facts = ({ day, micros, openMicros }: Pick<TodayCardCanvas, "micros" | "openMicros"> & { day: Day }) => <div className="cve-facts">
  {day.macros.map(m => <p key={m.id}><span><i style={{ background: paint(m.id) }}/>{m.name}</span> <b>{grams(m)}</b><small>{m.goal ? <>/{whole(m.goal)}<em> g</em></> : " g"}</small></p>)}
  <button type="button" className="cve-micros" onClick={openMicros}><span>Nutrients</span> <b>{micros.covered}</b><small>/{micros.total}</small><i className="cv-said"> vitamins and minerals at their daily goal</i></button>
</div>;

/** Bar: food is the one thick thing on the card, and its length is the calories. A thin line leads on to Mike, who stands at the goal.
 *  At the goal the food touches him; past it, food comes out behind him. */
export function EatenBar(p: TodayCardCanvas) {
  const day = useDay(p), { had, goal, there, slices } = day, scale = goal ?? Math.max(had, 1);
  // The first 1% past the goal is thinner than the air behind Mike, so it waits until it can be seen.
  const past = goal && had - goal > had * 0.0115 ? had - goal : 0, food = between(slices, 0, scale), first = food[0];
  return <section className="cv cv-card cve cve-bar" data-testid="canvas-today" aria-label="Today so far">
    <div className="cve-top"><Headline day={day}/>{goal ? <span className="cve-goal" data-there={there || undefined}>{there ? <><Check/><i className="cv-said">Reached: </i></> : null}Goal {whole(goal)}</span> : null}</div>
    <div className="cve-way" role="img" aria-label={day.said} data-there={there || undefined} data-free={goal ? undefined : ""}>
      {food.length ? <span className="cve-food" style={{ flexGrow: Math.min(had, scale), "--r": `${Math.max(4, Math.min(12, (first!.to - first!.from) / scale * 270))}px` } as CSSProperties}><Slices of={food}/></span> : null}
      {there ? <i className="cve-cup" style={{ background: paint(food.at(-1)!.id) }}/> : had < scale ? <i className="cve-road" style={{ flexGrow: scale - had }}/> : null}
      {goal || day.logged ? <Mike laughs={there}/> : null}
      {past ? <span className="cve-food cve-past" style={{ flexGrow: past }}><Slices of={between(slices, goal!, had)}/></span> : null}
    </div>
    <Facts day={day} micros={p.micros} openMicros={p.openMicros}/>
  </section>;
}

/** The flag stands 70% along, so there is road behind it to walk on. */
const FLAG = 0.7;
/** Rider: Mike stands on everything eaten so far and walks to the flag, then past it. The scale holds still until the food fills the card. */
export function EatenRider(p: TodayCardCanvas) {
  const day = useDay(p), { had, goal, there } = day, span = Math.max(goal ? goal / FLAG : 0, had, 1), at = (kcal: number) => `${kcal / span * 100}%`;
  const flag = goal ? goal / span : 0, low = flag < FLAG - 0.001, side = low ? flag >= 0.42 ? "back" : "on" : "top";
  return <section className="cv cv-card cve cve-rider" data-testid="canvas-today" aria-label="Today so far">
    <Headline day={day}/>
    <div className="cve-walk" role="img" aria-label={`${day.said}${there ? ", goal reached" : ""}`} style={{ "--at": at(goal ?? 0), "--end": at(had) } as CSSProperties}>
      {goal ? <i className="cve-road"/> : null}
      {day.slices.length ? <span className="cve-food"><Slices of={day.slices}/></span> : null}
      {goal ? <><i className="cve-pole" data-side={side} data-there={there || undefined}/><span className="cve-flag" data-side={side} data-there={there || undefined}>{there ? <>Goal {low ? <i>{whole(goal)} </i> : null}met</> : `Goal ${whole(goal)}`}</span></> : null}
      <Mike laughs={there} lean={day.logged && !there}/>
    </div>
    <Facts day={day} micros={p.micros} openMicros={p.openMicros}/>
  </section>;
}

/** "of 2,000" on the way, "2,000 reached" at the goal, "past 2,000" beyond it. */
const Where = ({ day }: { day: Day }) => <p className="cve-had"><b>{whole(day.had)}</b> <span>{day.words}{" "}
  <i data-there={day.there || undefined}>{day.state === "no-goal" ? "no goal" : day.state === "reached" ? <><Check/>{whole(day.goal!)} reached</> : `${day.state === "past" ? "past" : "of"} ${whole(day.goal!)}`}</i></span></p>;
const Amount = ({ m }: { m: Had }) => <span className="cve-amount"><b>{grams(m)}</b>{m.goal ? ` of ${whole(m.goal)}` : ""} g</span>;

const R = 42.5, VINE = 52, round = (r: number) => 2 * Math.PI * r;
const dash = (r: number, from: number, to: number): CSSProperties => ({ strokeDasharray: `${(to - from) * round(r)} ${round(r)}`, strokeDashoffset: -from * round(r) });
/** Ring: Mike wears the day. The ring fills to the goal and closes there, and Mike turns from outline to solid. Past the goal his stem
 *  grows round the outside, along the part of the day that lies past it. */
export function EatenRing(p: TodayCardCanvas) {
  const day = useDay(p), { had, goal, slices } = day, span = Math.max(goal ?? 0, had, 1), gap = 2 / round(R), past = day.state === "past";
  return <section className="cv cv-card cve cve-ring" data-testid="canvas-today" aria-label="Today so far">
    <svg className="cve-face" viewBox="0 0 112 126" role="img" aria-label={day.said} data-there={day.there || undefined} data-free={goal ? undefined : ""}>
      <path className="cve-ink" transform="translate(56 19)" d="M0 0C-11 0-17-5-16-14C-6-14 0-9 0 0C0-9 6-14 16-14C17-5 11 0 0 0ZM-1.5-3h3v7h-3z"/>
      <g transform="rotate(-90 56 69)">
        {!day.there && (goal || !slices.length) ? <circle className="cve-track" cx="56" cy="69" r={R}/> : null}
        {slices.map(s => { const from = s.from / span + gap / 2, to = s.to / span - gap / 2; return to - from > gap / 2 ? <circle key={s.id} className="cve-arc" data-macro={s.id} cx="56" cy="69" r={R} style={{ stroke: paint(s.id), ...dash(R, from, to) }}/> : null; })}
        {/* It thickens over the first bites past the goal, so nothing pops up. */}
        {past && goal ? <circle className="cve-vine" cx="56" cy="69" r={VINE} strokeWidth={Math.min(5, 1.5 + (had / goal - 1.05) * 50)} style={dash(VINE, goal / had, 1)}/> : null}
      </g>
      <circle className="cve-head" cx="56" cy="69" r="33.5"/>
      <path className="cve-eye" d="M36 72q5.5-8 11 0M65 72q5.5-8 11 0"/><path className="cve-grin" d="M47 80h18q-9 14-18 0Z"/>
    </svg>
    <div className="cve-side">
      <Where day={day}/>
      <ul>{day.macros.map(m => <li key={m.id}><i style={{ background: paint(m.id) }}/>{m.name} <Amount m={m}/></li>)}</ul>
      <button type="button" className="cve-micros" onClick={p.openMicros}>Vitamins, minerals <span>{p.micros.covered} of {p.micros.total}<i className="cv-said"> at their daily goal</i></span></button>
    </div>
  </section>;
}

/** Lanes: protein, carbs and fat, each in a lane that ends at its own goal. A lane past its goal is full and shows where the goal was. */
export function EatenLanes(p: TodayCardCanvas) {
  const day = useDay(p), most = Math.max(1, ...day.macros.map(m => m.grams ?? 0));
  return <section className="cv cv-card cve cve-lanes" data-testid="canvas-today" aria-label="Today so far">
    <div className="cve-top"><Where day={day}/><Mike laughs/></div>
    <ul>{day.macros.map(m => { const had = m.grams ?? 0, end = m.goal ? Math.max(m.goal, had) : most;
      return <li key={m.id}>{m.name} <Amount m={m}/><span className="cve-lane" data-free={m.goal || !day.logged ? undefined : ""}>
        {had ? <i data-macro={m.id} style={{ width: `${had / end * 100}%`, background: paint(m.id) }}/> : null}
        {/* A goal needs 5% behind it to be seen. */}
        {m.goal && had > m.goal * 1.05 ? <u style={{ left: `${m.goal / had * 100}%` }}/> : null}</span></li>; })}</ul>
    <button type="button" className="cve-micros" onClick={p.openMicros}><b>{p.micros.covered} of {p.micros.total}</b> vitamins and minerals at goal</button>
  </section>;
}
