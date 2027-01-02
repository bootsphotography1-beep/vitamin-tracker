import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { animateCalories, scanCountStart } from "../scan/scanLanding";
import { useReducedMotion } from "../motion/useReducedMotion";
import { isFuture, relativeLabel, relativeDay, formatShort } from "../../lib/dates";
import { stepSpan } from "../dither/steps";
import { Tones, Wash } from "../dither/Tones";
import { Icon } from "../ui/Icon";
import { MACRO, whole, type MacroId } from "./data";
import { arrival, eatenSlices } from "./stack";
import type { MicrosTopCanvas, TodayCardCanvas } from "./slot";

/** Ring, Fin's pick for Today (2026-12-24), and the parts Trends shares with it (RingTrends.tsx). Calories eaten stand in the ring, protein, carbs
 *  and fat beside it in one grid: name, amount, goal. Amounts are the only bold thing. Score, vitamins and minerals are one tap away. */

export const paint = (id: string) => MACRO[id as MacroId] ?? "var(--mike-ink)";
export interface Had { id: string; name: string; grams: number | null; goal: number | null }

const SIZE = 124, STROKE = 12, R = (SIZE - STROKE) / 2, ROUND = 2 * Math.PI * R;
const dash = (from: number, to: number): CSSProperties => ({ strokeDasharray: `${(to - from) * ROUND} ${ROUND}`, strokeDashoffset: -from * ROUND });
interface Arc { id: string; color: string; /** Parts of the circle, 0 to 1. */ from: number; to: number }

/** A circle with three lines of words in it. */
function Circle({ label, arcs, mark, thin, dither, children }: { label: string; arcs: readonly Arc[]; /** Where a line crosses the circle, 0 to 1. */ mark?: number | null; thin?: boolean; dither?: boolean; children: ReactNode }) {
  const gap = 2 / ROUND, line = `M${SIZE - STROKE - 1} ${SIZE / 2}H${SIZE + 1}`, round = `rotate(-90 ${SIZE / 2} ${SIZE / 2})`;
  // With dither, each arc is a quiet wash with five steps of it on top, densest where the arc ends. The rest of the circle stays plain.
  const drawn = (part: (from: number, to: number) => readonly [number, number], name: string) => arcs.map(s => { const from = s.from + gap / 2, to = s.to - gap / 2;
    return to - from > gap / 2 ? <circle key={s.id} className={name} data-macro={s.id} cx={SIZE / 2} cy={SIZE / 2} r={R} style={{ stroke: s.color, ...dash(...part(from, to)) }}/> : null; }), solid = drawn((from, to) => [from, to], "cvg-arc");
  return <div className="cvg-ring" role="img" aria-label={label} data-free={thin ? "" : undefined}>
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
      <g transform={round}><circle className="cvg-track" cx={SIZE / 2} cy={SIZE / 2} r={R}/>{dither ? <Wash>{solid}</Wash> : solid}</g>
      {dither && <Tones box={[0, 0, SIZE, SIZE]}>{step => <g transform={round}>{drawn((from, to) => stepSpan(from, to, step), "cvg-tone")}</g>}</Tones>}
      {mark ? <g transform={round}><g className="cvg-goal" style={{ rotate: `${mark}turn` }}><path d={line}/><path d={line}/></g></g> : null}
    </svg>
    <p>{children}</p>
  </div>;
}

/** Calories. The whole circle is the goal; past it, the circle is everything eaten and a line shows where the goal was. */
export function Ring({ kcal, goal: asked, macros, eaten = "eaten", said, number, dither }: { kcal: number | null; goal: number | null; macros: readonly Had[]; /** Stands in for the goal when there is none. */ eaten?: string; /** Read aloud after the numbers. */ said: string; number?: ReactNode; /** Mike's dither in the arcs. Trends asks for it; the Today ring in the preview stays plain. */ dither?: boolean }) {
  const had = kcal ?? 0, goal = asked && asked > 0 ? asked : null, state = arrival(had, goal), there = state === "reached" || state === "past", span = Math.max(goal ?? 0, had, 1);
  const where = state === "no-goal" ? eaten : state === "reached" ? "goal met" : state === "past" ? "past goal" : `of ${whole(goal!)}`;
  return <Circle label={`${whole(had)}${goal ? ` of ${whole(goal)}` : ""} ${said}${there ? `, ${where}` : ""}`} thin={!goal} dither={dither} mark={state === "past" ? goal! / had : null}
    arcs={eatenSlices(kcal, macros.map(m => ({ id: m.id, eaten: m.grams }))).map(s => ({ id: s.id, color: paint(s.id), from: s.from / span, to: s.to / span }))}>
    <b>{number ?? whole(had)}</b><span>calories</span><span data-there={there || undefined}>{where}</span></Circle>;
}

/** Name, amount, goal. A dash when food was logged but none of it said how much. */
export const Macros = ({ of }: { of: readonly Had[] }) => <ul className="cvg-grid">{of.map(m => <li key={m.id}>
  <span><i style={{ background: paint(m.id) }}/>{m.name}</span> <b>{m.grams == null ? "–" : whole(m.grams)}</b> <small>{m.goal ? `of ${whole(m.goal)} g` : "g"}</small></li>)}</ul>;

/** The way to the score out of 100 and every vitamin, mineral and electrolyte. It looks like a button, and on Today it answers for the whole card, as the shipped card does. */
export const Behind = ({ onOpen, children = "Score & vitamins" }: { onOpen: (from: HTMLButtonElement) => void; children?: ReactNode }) =>
  <button type="button" className="cvg-more" onClick={e => onOpen(e.currentTarget)}>{children}<Icon name="chevronRight" size={16}/></button>;

export function ScanCalories({ from, to, format = whole }: { from: number; to: number; format?: (n: number) => string }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const say = useRef(format);
  useLayoutEffect(() => {
    say.current = format;
    if (!reduced && ref.current) return animateCalories(ref.current, from, to, n => say.current(n));
  }, [from, to, reduced]);
  return <span ref={ref} className="scan-count">{format(to)}</span>;
}

export function EatenRing(p: TodayCardCanvas) {
  const from = scanCountStart(p.date);
  const logged = (p.eaten ?? 0) > 0, macros: Had[] = p.macros.map(m => ({ id: m.id, name: m.label, grams: m.grams ?? (logged ? null : 0), goal: m.targetGrams && m.targetGrams > 0 ? m.targetGrams : null }));
  const later = isFuture(p.date);
  return <section className="cv cv-card cvg cvg-today" data-testid="canvas-today" aria-label="Today so far">
    <Ring kcal={p.eaten} goal={p.goal} macros={macros} eaten={later ? "planned" : "eaten"} said={later ? "calories" : "calories eaten"}
      number={from != null && p.eaten != null ? <ScanCalories from={from} to={p.eaten} /> : undefined}/>
    <div className="cvg-side"><Macros of={macros}/><Behind onOpen={p.openMicros}/></div>
  </section>;
}

const GROUPS = [["vitamins", "Vitamins"], ["minerals", "Minerals"], ["electrolytes", "Electrolytes"]] as const;
/** What the shipped Today card says about nutrients, on top of the page that lists every one of them. */
export function ScoreTop({ date, score }: MicrosTopCanvas) {
  return <section className="cv cvg-behind" data-testid="canvas-score" aria-label="Score">
    <h3>{relativeLabel(date)}{relativeDay(date) ? <small> {formatShort(date)}</small> : null}</h3>
    <div className="cv cv-card cvg">
      <Circle dither label={score.score == null ? "No score yet" : `Score ${score.score} of 100`} arcs={score.score ? [{ id: "score", color: "var(--cv-ink)", from: 0, to: score.score / 100 }] : []}><b>{score.score ?? "–"}</b><span>score</span><span>of 100</span></Circle>
      <ul className="cvg-side cvg-groups">{GROUPS.map(([id, name]) => { const { covered, total } = score[id];
        return <li key={id}><p>{name} <span><b>{covered}</b> <small>of {total}</small></span></p><i data-group={id} aria-hidden="true">{Array.from({ length: total }, (_, i) => <u key={i} data-on={i < covered || undefined} data-step={i < covered ? Math.floor((covered - 1 - i) / covered * 5) : undefined}/>)}</i></li>; })}</ul>
    </div>
    <p className="cvg-note">In the score, a daily goal reached counts fully and at least halfway there counts half.</p>
  </section>;
}
