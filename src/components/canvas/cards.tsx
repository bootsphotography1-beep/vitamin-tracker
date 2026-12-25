import { useState, type CSSProperties } from "react";
import { isFuture, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { MACRO, whole, type MacroId } from "./data";
import { standing, type Goal } from "./goals";
import { between, eatenSlices, type Slice } from "./stack";
import type { TodayCardCanvas } from "./slot";

/** The first design argument: two top cards for Today that show what is left (docs/design/today-card-debate-2026-12-24.md). eaten.tsx has the ones that replaced them. Each stands where the
 *  shipped card stands and nothing else on Today changes. In both, color is calories eaten and the empty part is calories left. */

const paint = (id: string) => MACRO[id as MacroId] ?? "var(--mike-ink)";

function useCard(p: TodayCardCanvas) {
  const kcal: Goal = { id: "energy", name: "Calories", unit: "cal", eaten: p.eaten, goal: p.goal };
  const macros: Goal[] = p.macros.map(m => ({ id: m.id, name: m.label, unit: "g", eaten: m.grams, goal: m.targetGrams }));
  const eaten = p.eaten ?? 0, { state, by } = standing({ eaten, goal: p.goal }), under = p.date === todayKey() || isFuture(p.date) ? "left" : "under";
  // The app's own answer, in words: what is left, or by how much it went over.
  const answer: [number, string] = state === "no-goal" ? [eaten, "calories eaten"] : [by, `calories ${state === "over" ? "over" : under}`];
  const said = `${whole(eaten)}${p.goal ? ` of ${whole(p.goal)}` : ""} calories eaten`;
  return { kcal, macros, eaten, goal: p.goal && p.goal > 0 ? p.goal : null, under, answer, said, slices: eatenSlices(p.eaten, macros), logged: p.eaten != null && p.eaten > 0 };
}
/** "46 g left", "46 g over", "114 g" without a goal, a dash when no food said. */
function standingText(m: Goal, under: string): string {
  const { state, by } = standing({ eaten: m.eaten ?? (m.goal ? 0 : null), goal: m.goal });
  return state === "no-goal" ? m.eaten == null ? "–" : `${whole(m.eaten)} g` : `${whole(by)} g ${state === "over" ? "over" : under}`;
}

/** Mike from the app icon, in the text color. */
function MikeHead() {
  return <svg className="cvb-mike" viewBox="0 0 36 48" aria-hidden="true">
    <path d="M18 14C18 6.5 12.5 2 5 2c0 7.5 5 12 13 12Z"/><path d="M18 14c0-7.5 5.5-12 13-12 0 7.5-5 12-13 12Z"/><circle cx="18" cy="30" r="18"/>
    <g className="cvb-eyes"><path d="M8.5 29q3-4.5 6 0"/><path d="M21.5 29q3-4.5 6 0"/></g><path className="cvb-smile" d="M12.5 34h11q-5.5 9-11 0Z"/>
  </svg>;
}
const Slices = ({ of, span }: { of: readonly Slice[]; span: number }) => <>{of.map(s =>
  <i key={s.id} data-macro={s.id} style={{ width: `${(s.to - s.from) / span * 100}%`, background: paint(s.id) }}/>)}</>;

const VIEW = "mike:canvas-preview:card-shows";
/** Bar: food fills one thick bar toward Mike, who stands at the goal. Past the goal it comes out behind him. A tap swaps left for eaten. */
export function BarCard(p: TodayCardCanvas) {
  const c = useCard(p), [view, setView] = useState(() => localStorage.getItem(VIEW) === "eaten" ? "eaten" : "left"), showEaten = view === "eaten";
  const over = c.goal ? Math.max(0, c.eaten - c.goal) : 0, scale = c.goal ?? Math.max(c.eaten, 1);
  const [big, words] = showEaten ? [c.eaten, "calories eaten"] as const : c.answer;
  const swap = () => { const next = showEaten ? "left" : "eaten"; haptic("selection"); localStorage.setItem(VIEW, next); setView(next); };
  const say = <><b>{whole(big)}</b> {words}</>;
  return <section className="cv cv-card cvb" data-testid="canvas-today" aria-label="Today so far">
    <div className="cvb-top">{c.goal ? <button type="button" className="cvb-say" onClick={swap}>{say}<i className="cv-said">. Show what is {showEaten ? c.under : "eaten"}</i></button> : <p className="cvb-say">{say}</p>}
      {c.goal ? <span className="cvb-goal">Goal {whole(c.goal)}</span> : null}</div>
    <div className="cvb-bar" role="img" aria-label={c.said}>
      <span className="cvb-food" data-all={c.goal ? undefined : ""} style={{ flexGrow: scale }}><Slices of={between(c.slices, 0, scale)} span={scale}/></span>
      {c.goal ? <MikeHead/> : null}
      {over && c.goal ? <span className="cvb-food cvb-past" style={{ flexGrow: over }}><Slices of={between(c.slices, c.goal, c.eaten)} span={over}/></span> : null}
    </div>
    <div className="cvb-facts">
      {c.macros.map(m => <p key={m.id}><span><i style={{ background: paint(m.id) }}/>{m.name}</span> <b>{showEaten ? standingText({ ...m, goal: null }, c.under) : standingText(m, c.under)}</b></p>)}
      <button type="button" className="cvb-micros" onClick={p.openMicros}><span>Nutrients</span> <b>{p.micros.covered} of {p.micros.total}</b><i className="cv-said"> vitamins and minerals at their daily goal</i></button>
    </div>
  </section>;
}

const R = 56.5, AROUND = 2 * Math.PI * R, GAP = 3;
/** Ring: the same rule bent round, with the answer inside it and every goal written beside it. Two leaves make it Mike's fruit and mark the goal. */
export function RingCard(p: TodayCardCanvas) {
  const c = useCard(p), span = Math.max(c.goal ?? 0, c.eaten, 1), round = (kcal: number) => kcal / span * AROUND;
  const arcs = [...c.slices.map(s => ({ ...s, color: paint(s.id) })), ...(c.goal && c.eaten < c.goal ? [{ id: "left", from: c.eaten, to: c.goal, color: "var(--cv-track)" }] : [])];
  return <section className="cv cv-card cvr" data-testid="canvas-today" aria-label="Today so far">
    <div className="cvr-ring" data-mix={c.goal ? undefined : ""}>
      <svg viewBox="0 0 124 140" role="img" aria-label={c.said}>
        <path className="cvr-leaves" d="M62 15C50 15 43.5 9 45 .5C55 .5 62 6 62 15C62 6 69 .5 79 .5C80.5 9 74 15 62 15ZM60.75 12h2.5v5h-2.5z"/>
        <g transform="rotate(-90 62 78)">{!c.logged && !c.goal ? <circle cx="62" cy="78" r={R} style={{ stroke: "var(--cv-track)" }}/> : arcs.map(a => { const long = round(a.to - a.from) - GAP; return long > 0
          ? <circle key={a.id} data-macro={a.id} cx="62" cy="78" r={R} style={{ stroke: a.color, strokeDasharray: `${long} ${AROUND - long}`, strokeDashoffset: -round(a.from) - GAP / 2 } as CSSProperties}/> : null; })}</g>
      </svg>
      <p><b>{whole(c.answer[0])}</b> <span>{c.goal ? c.answer[1] : "calories"}</span></p>
    </div>
    <div className="cvr-side">
      <p className="cvr-quiet">{!c.logged ? "Nothing eaten yet" : c.goal ? <><b>{whole(c.eaten)}</b> of {whole(c.goal)} eaten</> : "Eaten, no goals set"}</p>
      <ul>{c.macros.map(m => { const { state, by } = standing({ eaten: m.eaten ?? 0, goal: m.goal }); return <li key={m.id}><i style={{ background: paint(m.id) }}/><span>{m.name}</span> <span className="cvr-quiet">{state === "no-goal" ? <b>{standingText(m, c.under)}</b>
        : state === "over" ? <><b>{whole(by)} g over</b> {whole(m.goal!)}</> : <><b>{whole(m.eaten ?? 0)}</b> of {whole(m.goal!)} g</>}</span></li>; })}</ul>
      <button type="button" className="cvr-micros cvr-quiet" onClick={p.openMicros}><b>{p.micros.covered} of {p.micros.total}</b> vitamins and minerals at goal</button>
    </div>
  </section>;
}
