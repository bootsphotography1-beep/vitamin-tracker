import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatList, lowerInSentence } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { FOCUS_AXES } from "../../lib/train/muscleFocus";
import { LEVEL_LABELS, muscleName, type MapScope } from "../../lib/train/muscleMap";
import type { MuscleGroup } from "../../lib/train/types";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { useAlreadyShown } from "../motion/alreadyShown";
import { useReducedMotion } from "../motion/useReducedMotion";
import { MuscleFigures, UNWORKED, useFigureBody, useIdleReady } from "../train/MuscleMap";
import { muscleShare } from "../train/MuscleInspector";
import { useTraining } from "../train/TrainingContext";
import { STEP_COUNT } from "../dither/steps";
import { Tones } from "../dither/Tones";
import { Icon } from "../ui/Icon";
import { whole } from "./data";
import { Chips, useScrub } from "./kit";
import { useBookmark, wasAt } from "./left";
import { breakdown, follow, monthOf, MUSCLES, percent, periods, SHOWN, titles, weekOf, within, type Breakdown, type Period } from "./muscles";
import type { MusclesCanvas } from "./slot";

/** The muscle map in the Ring language, behind Muscles on Train. The figure on top is the control: one workout, a week or a month, and a tap on a muscle
 *  turns the whole page to that muscle. Under it, how much of the body was worked each week in percent, then where the sets went in percent, as a wheel
 *  and muscle by muscle. Everything the shipped page says is still here. */

const SCOPES = [["workout", "Workout"], ["week", "Week"], ["month", "Month"]] as const;
const EACH: Record<MapScope, string> = { workout: "each workout", week: "each week", month: "each month" };
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
/** "12", "4.5" */
const sets = (n: number) => Number.isInteger(n) ? String(n) : n.toFixed(1);
const TURN = Math.PI * 2 / FOCUS_AXES.length;

/** Trends' muscle focus wheel, with its percents written on it. A wedge's area is its share. */
function Wheel({ of, selected }: { of: Breakdown; selected: MuscleGroup | null }) {
  const groups = FOCUS_AXES.map(a => ({ ...a, label: a.label, share: a.muscles.reduce((n, m) => n + muscleShare(of.map, m).share, 0) })), most = Math.max(...groups.map(g => g.share));
  const spot = (angle: number, r: number) => `${(Math.cos(angle) * r).toFixed(2)} ${(Math.sin(angle) * r).toFixed(2)}`;
  // Each wedge is a quiet wash with five slices of Mike's dither over it, densest at its own edge.
  const wedges = (name: string, out: number, inner: number) => groups.map((g, i) => { const mid = i * TURN - Math.PI / 2, a = mid - TURN / 2 + .035, b = mid + TURN / 2 - .035;
    return <path key={g.id} className={name} data-most={g.share === most || undefined} data-on={(selected && g.muscles.includes(selected)) || undefined} data-off={(selected && !g.muscles.includes(selected)) || undefined}
      d={`M${spot(a, inner)}L${spot(a, out)}A${out} ${out} 0 0 1 ${spot(b, out)}L${spot(b, inner)}A${inner} ${inner} 0 0 0 ${spot(a, inner)}Z`} style={{ transform: `scale(${most ? Math.sqrt(g.share / most).toFixed(4) : 0})` }}/>; });
  return <div className="cvg-wheel" role="img" aria-label={groups.filter(g => g.share).map(g => `${g.label} ${percent(g.share)}`).join(", ")}>
    <svg viewBox="-100 -100 200 200" aria-hidden="true">
      {[.5, .75, 1].map(k => <circle key={k} r={100 * k}/>)}
      {wedges("cvg-wash", 100, 0)}
      <Tones box={[-100, -100, 200, 200]}>{step => wedges("cvg-tone", 100 * (1 - step / STEP_COUNT), 100 * (1 - (step + 1) / STEP_COUNT))}</Tones>
    </svg>
    {groups.map((g, i) => { const mid = i * TURN - Math.PI / 2;
      return <span key={g.id} aria-hidden="true" data-none={!g.share || undefined} style={{ "--x": Math.cos(mid).toFixed(4), "--y": Math.sin(mid).toFixed(4) } as React.CSSProperties}>{g.label}{g.share ? <b>{percent(g.share)}</b> : null}</span>; })}
  </div>;
}

/** Percent, one bar a period. With no muscle picked a bar is out of all fourteen; with one it is that muscle's part of the sets. */
function History({ list, at, all, selected, today, names, onPick }: { list: readonly Period[]; at: number; all: readonly Breakdown[]; selected: MuscleGroup | null; today: string; names: ReadonlyMap<string, string>; onPick: (index: number) => void }) {
  const parts = all.map(b => selected ? muscleShare(b.map, selected).share : b.hit), top = selected ? Math.max(...parts, .0001) : 1;
  const scrub = useScrub({ count: list.length, value: at, onChange: onPick, slots: true });
  const said = list.map((p, i) => { const { title, detail } = titles(p, today, names.get(p.key)); return `${title}${detail ? `, ${detail}` : ""}: ${selected ? `${percent(parts[i]!)} of the sets` : `${all[i]!.map.ranking.length} of ${MUSCLES.length} muscles, ${percent(parts[i]!)}`}`; });
  // "Nov 16, 23, 30, Dec 7": the month once, so six dates fit.
  const when = (p: Period, before?: Period) => { const { short } = titles(p, today); return p.scope !== "month" && before?.start.slice(0, 7) === p.start.slice(0, 7) ? String(Number(p.start.slice(8))) : short; };
  return <div {...scrub} className="cvg-hits" aria-label={selected ? `${muscleName(selected)}, ${EACH[list[0]!.scope]}` : `Muscles worked ${EACH[list[0]!.scope]}`} aria-valuetext={said[at]}>
      {list.map((p, i) => <span key={p.key} data-on={i === at || undefined}><b>{percent(parts[i]!)}</b><i data-track={!selected || undefined}><u className="dth-up" style={{ height: `${parts[i]! / top * 100}%` }}/></i><small>{when(p, list[i - 1])}</small></span>)}
  </div>;
}

export function RingMuscles({ week }: MusclesCanvas) {
  const { data, today } = useTraining(), unit = data.settings.unit, reduced = useReducedMotion(), body = useFigureBody();
  const [back] = useState(() => wasAt("muscles"));
  const [scope, setScope] = useState<MapScope>(back?.scope ?? "week"), [key, setKey] = useState<string | null>(back ? back.key : week ?? null), [selected, setSelected] = useState<MuscleGroup | null>(back?.selected ?? null);
  const { push } = useBookmark("muscles", useMemo(() => ({ scope, key, selected }), [scope, key, selected]));
  const list = useMemo(() => periods(data.sessions, scope, today), [data.sessions, scope, today]);
  const names = useMemo(() => new Map(data.sessions.map(s => [s.id, s.name ?? ""])), [data.sessions]);
  // Nothing picked, or the workout picked is gone: the latest.
  const found = list.findIndex(p => p.key === key), at = found < 0 ? list.length - 1 : found, now = list[at];
  // Bars come in sixes, counted back from the latest, so they stay put while one of them is picked.
  const last = list.length - Math.floor((list.length - 1 - at) / SHOWN) * SHOWN, first = Math.max(0, last - SHOWN), bars = useMemo(() => list.slice(first, last), [list, first, last]);
  const all = useMemo(() => bars.map(p => breakdown(within(data.sessions, p), p.scope, unit)), [bars, data.sessions, unit]);
  const of = all[at - first] ?? breakdown([], scope, unit), { map } = of, empty = !map.ranking.length;
  const go = (index: number) => { const next = list[index]; if (next) setKey(next.key); };
  const view = (next: MapScope) => { haptic("selection"); setKey(follow(periods(data.sessions, next, today), now, today)); setScope(next); };

  const card = useRef<HTMLElement>(null);
  const pick = useCallback((m: MuscleGroup) => { haptic("selection"); setSelected(old => old === m ? null : m); }, []);
  const pickRow = (m: MuscleGroup) => { pick(m); if (m !== selected) card.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" }); };

  // As on the shipped page: the figures wait for the page to arrive, then fill in.
  const ready = useIdleReady(), [filled, setFilled] = useState(useAlreadyShown());
  useEffect(() => { if (!ready) return; const raf = requestAnimationFrame(() => setFilled(true)); return () => cancelAnimationFrame(raf); }, [ready]);

  const { title, detail } = now ? titles(now, today, names.get(now.key)) : { title: "No workouts yet", detail: "" };
  const none = scope === "workout" ? "Finish a workout and the muscles it worked light up here." : `No workouts logged ${title === "This week" ? "this week yet" : title === "This month" ? "this month yet" : `in ${detail || title}`}.`;
  /** The picked muscle in this period, and in the week and month around it. */
  const around = useMemo(() => {
    if (!now) return [];
    const day = now.end > today ? today : now.end;
    return [...(scope === "workout" ? [now] : []), weekOf(day), monthOf(day)].map(p => ({ p, map: breakdown(within(data.sessions, p), p.scope, unit).map }));
  }, [now, scope, today, data.sessions, unit]);
  const rest = MUSCLES.filter(m => !map.muscles[m]);
  const volume = (n: number) => (of.mixed ? "≈" : "") + formatAmount(Math.round(n));

  return <div className="cv cvg-trends cvg-train cvg-map" data-testid="canvas-muscles" data-scope={scope}>
    <Chips label="Muscle map view" options={SCOPES} value={scope} onChange={view}/>
    <section ref={card} className="cv-card cvg-card" aria-label="Muscle map" data-testid="muscles-map">
      <div className="cvg-step">
        <button type="button" aria-label={`Previous ${scope}`} disabled={at <= 0} onClick={() => { haptic("selection"); go(at - 1); }}><Icon name="chevronLeft" size={20}/></button>
        <p aria-live="polite"><b>{title}</b>{detail ? <> <small>{detail}</small></> : null}</p>
        <button type="button" aria-label={`Next ${scope}`} disabled={at >= list.length - 1} onClick={() => { haptic("selection"); go(at + 1); }}><Icon name="chevronRight" size={20}/></button>
      </div>
      <div className="tr-mmap">{ready ? <MuscleFigures data={filled ? map : UNWORKED} body={body} reduced={reduced} origin={scope === "workout" ? "center" : "top"} selected={selected} onSelect={pick}/>
        : <div className="tr-mmap-figures tr-mmap-figures-pending" aria-hidden="true"/>}
        <ul className="cvg-legend" aria-label="Legend">{LEVEL_LABELS.map((label, level) => level ? <li key={label}><i data-level={level} aria-hidden="true"/>{label}</li> : null)}</ul></div>
      {selected ? <div className="cvg-one" key={selected} data-testid="muscles-one">
        <header><h2>{muscleName(selected)}</h2><span>{LEVEL_LABELS[map.muscles[selected]?.level ?? 0]}</span><button type="button" className="cvg-text" onClick={() => pick(selected)}>Show all</button></header>
        <ul className="cvg-grid">{around.map(({ p, map }) => { const { sets: n, share } = muscleShare(map, selected), name = titles(p, today, names.get(p.key));
          return <li key={p.scope}><span>{p.scope === "workout" ? "This workout" : name.title}</span> <b>{percent(share)}</b> <small>{count(Number(sets(n)), "set")}</small></li>; })}</ul>
        {of.by[selected]?.length ? <div className="cvg-lifts cvg-by"><p aria-hidden="true"><span>Exercise</span><span>Sets</span></p>{of.by[selected]!.map(e => <button key={e.id} type="button" onClick={() => { haptic("selection"); push({ name: "exercise", id: e.id }); }}><span>{e.name}</span> <span><b>{sets(e.sets)}</b></span></button>)}</div>
          : <p className="cvg-note">{empty ? none : `Nothing worked it ${scope === "workout" ? "in this workout" : `this ${scope}`}.`}</p>}
      </div> : empty ? <p className="cvg-note">{none}</p> : <div className="cvg-all" data-testid="muscles-all">
        <ul className="cvg-grid"><li><span>Volume</span> <b>{volume(of.volume)}</b> <small>{unitLabel(unit)}</small></li><li><span>Sets</span> <b>{whole(of.sets)}</b> <small>done</small></li><li><span>Muscles worked</span> <b>{map.ranking.length}</b> <small>of {MUSCLES.length}</small></li></ul>
        <p className="cvg-note">{formatList(map.ranking.slice(0, 2).map((m, i) => i ? lowerInSentence(muscleName(m)) : muscleName(m)))} took the most work{scope === "workout" ? "" : ` in ${count(map.workouts, "workout")}`}. Tap a muscle for more.</p>
      </div>}
    </section>
    {bars.length ? <section className="cv-card cvg-card" data-testid="muscles-history" aria-label="History">
      <header><h2>{selected ? muscleName(selected) : "Muscles worked"} {EACH[scope]}</h2></header>
      <History list={bars} at={at - first} all={all} selected={selected} today={today} names={names} onPick={i => go(first + i)}/>
      <p className="cvg-note">{selected ? "Share of all your sets." : `Out of all ${MUSCLES.length} muscles.`}</p>
    </section> : null}
    {empty ? null : <section className="cv-card cvg-card" data-testid="muscles-share" aria-label="Where your sets went">
      <header><h2>Where your sets went</h2></header>
      <Wheel of={of} selected={selected}/>
      <div className="cvg-table"><p aria-hidden="true"><span>Muscle</span><span>Share</span><span>Sets</span><span>Volume</span></p>
        {map.ranking.map(m => <button key={m} type="button" aria-pressed={m === selected} onClick={() => pickRow(m)}><span><i data-level={map.muscles[m]!.level}/>{muscleName(m)}</span> <b>{percent(muscleShare(map, m).share)}</b> <span>{sets(map.muscles[m]!.sets)}</span> <span>{formatAmount(Math.round(of.volumes[m] ?? 0))}<small> {unitLabel(unit)}</small></span></button>)}</div>
      {rest.length ? <p className="cvg-note">Not worked: {formatList(rest.map((m, i) => i ? lowerInSentence(muscleName(m)) : muscleName(m)))}.</p> : null}
      <p className="cvg-note">A set counts fully for the muscles it targets and half for the ones that help.</p>
    </section>}
  </div>;
}
