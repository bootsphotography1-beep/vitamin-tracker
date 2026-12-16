import { useState } from "react";
import { useTraining } from "./TrainingContext";
import { exercises } from "../../lib/train/catalog";
import { byId, equipment } from "../../lib/train/workout";
import { trend, toKg, epleyE1rm } from "../../lib/train/progress";
import type { Exercise, MovementPattern } from "../../lib/train/types";
import { addDays } from "../../lib/dates";
import { Icon } from "../ui/Icon";
import { coachEnabled } from "../../lib/mikeFeatures";
import { useReducedMotion } from "../motion/useReducedMotion";
import { haptic } from "../../lib/haptics";
import { ExerciseThumb } from "./ExerciseThumb";

// Side-view movement guides. Joint pairs are hip, shoulder, elbow, wrist, knee and ankle.
// These original illustrations explain the movement family while offline.
const stand = [90,93,90,45,94,70,96,94,90,128,90,163];
const squat = [68,120,88,76,113,78,99,57,104,122,90,155];
const seat = [80,120,75,72,82,95,100,83,115,120,115,155];
const press = [80,120,75,72,98,75,122,72,115,120,115,155];
const overhead = [90,93,90,45,97,21,93,2,90,128,90,163];
const hinge = [68,99,110,75,110,100,110,125,94,130,90,164];
const plank = [103,94,58,77,52,101,51,125,136,108,167,123];
const poses:Record<MovementPattern,number[][]> = {
  squat:[stand,squat], hinge:[stand,hinge],
  lunge:[stand,[82,118,84,70,91,94,92,118,117,118,117,153]],
  "horizontal-push":[seat,press], "horizontal-pull":[press,seat],
  "vertical-push":[[90,93,90,45,110,55,108,31,90,128,90,163],overhead],
  "vertical-pull":[overhead,[90,93,90,45,103,66,108,42,90,128,90,163]],
  "elbow-flexion":[stand,[90,93,90,45,94,70,105,48,90,128,90,163]],
  "elbow-extension":[[90,93,90,45,94,70,118,70,90,128,90,163],stand],
  "knee-flexion":[stand,[90,93,90,45,94,70,96,94,90,128,55,130]],
  "knee-extension":[seat,[80,120,75,72,82,95,100,83,115,120,150,120]],
  "hip-extension":[[92,151,46,151,66,165,90,165,113,123,132,152],[82,120,46,151,66,165,90,165,117,120,125,154]],
  "calf-raise":[stand,[90,86,90,38,94,63,96,87,90,121,90,156]],
  carry:[stand,[90,93,90,45,94,70,96,94,106,124,117,157]],
  "core-anti-extension":[plank,plank], "core-rotation":[seat,[80,120,70,73,49,87,27,76,115,120,115,155]],
  "lateral-raise":[stand,[90,93,90,45,114,50,138,50,90,128,90,163]],
  fly:[press,[80,120,75,72,54,83,32,72,115,120,115,155]]
};
function Movement({exercise:e}:{exercise:Exercise}) {
  const reduced=useReducedMotion();
  const [a,b] = e.id==="leg-press" ? [[74,133,40,99,53,119,76,126,107,120,133,95],[74,133,40,99,53,119,76,126,74,98,109,96]]
    : e.id==="push-up" ? [plank,[103,115,55,104,75,119,51,125,138,121,173,125]] : poses[e.pattern];
  return <svg className="tr-demo" viewBox="0 0 200 180" aria-label={e.pattern+" movement guide"} role="img">
    {[ [0,2],[2,4],[4,6],[0,8],[8,10],[2,2] ].map(([i,j],n)=>{
      const line=(p:number[])=>"M"+p[i]+" "+(p[i+1]-(n===5?14:0))+"L"+p[j]+" "+(p[j+1]-(n===5?14:0));
      return <path key={i+"-"+j} d={line(a)} stroke={n===2 || n===3?"#139b67":"#535960"} strokeWidth={[22,12,10,17,12,22][n]} strokeLinecap="round">
        {!reduced && <animate attributeName="d" values={[a,b,a].map(line).join(";")} dur="3.2s" calcMode="spline" keyTimes="0;0.5;1" keySplines=".45 0 .55 1;.45 0 .55 1" repeatCount="indefinite"/>}
      </path>;
    })}
  </svg>;
}

export function HowTo({exercise:e,swap}:{exercise:Exercise;swap?:()=>void}) {
  const {data,coaching}=useTraining();
  const history=data.sessions.flatMap(s=>s.exercises.filter(x=>x.exerciseId===e.id).map(x=>({...x,date:s.date})));
  const values=history.map(x=>Math.max(0,...x.sets.map(s=>s.kind==="working" && s.load ? epleyE1rm(toKg(s.load),s.reps)??0 : 0)));
  return <>
    <h2>{e.name}</h2><p>{e.primary.join(", ")} · {e.equipment.join(", ")}</p>
    {e.media ? <video playsInline muted autoPlay loop poster={e.media.poster} src={e.media.clip}/> : <><Movement exercise={e}/><small>Movement guide · {e.pattern.replaceAll("-"," ")}</small></>}
    {e.cues.map(c=><p key={c}>{c}</p>)}
    {swap && <button className="tr-primary" onClick={swap}>Swap exercise</button>}
    <h3>Progress</h3>
    {coaching && <p>{trend(e.id,data.sessions,3,data.resets[e.id]??0)}</p>}
    {!history.length ? <small>Your first session will appear here.</small> : <>
      <div className="tr-chart" aria-label="Estimated strength trend">{values.slice(-20).map((v,i)=><i key={i} style={{height:100*v/Math.max(1,...values)+"%"}}/>)}</div>
      {history.reverse().map((x,i)=><div className="tr-detail" key={i}>{x.date}<span>{x.sets.map(s=>(s.load ? s.load.amount+" "+s.load.unit+" × ":"")+s.reps).join(", ")}</span></div>)}
    </>}
  </>;
}

function prettify(s: string) {
  return s.replaceAll("-", " ").replace(/^\w/, c => c.toUpperCase());
}

/** Animated dropdown menu (never a native <select> pop). Opens with a scale/fade from its origin. */
function FilterMenu({ label, allLabel, value, options, open, onToggle, onPick }:
  { label: string; allLabel: string; value: string; options: string[]; open: boolean;
    onToggle: () => void; onPick: (v: string) => void }) {
  return <div className="tr-filter-wrap">
    <button type="button" className="tr-filter-btn" aria-haspopup="menu" aria-expanded={open} aria-label={label}
      onClick={onToggle}>{value ? prettify(value) : allLabel}<Icon name="chevronDown" size={16}/></button>
    {open && <div className="tr-menu" role="menu" aria-label={label}>
      <button type="button" role="menuitemradio" aria-checked={!value}
        onClick={() => { haptic("selection"); onPick(""); }}>{allLabel}{!value && <Icon name="check" size={16}/>}</button>
      {options.map(o => <button key={o} type="button" role="menuitemradio" aria-checked={value === o}
        onClick={() => { haptic("selection"); onPick(o); }}>{prettify(o)}{value === o && <Icon name="check" size={16}/>}</button>)}
    </div>}
  </div>;
}

const POPULAR_IDS = ["leg-press", "machine-chest-press", "dumbbell-rdl", "barbell-bench-press"];

export function ExercisePicker({ original, choose, confirmAdd, pain, onClose }:
  { original?: string; choose?: (id: string) => void; confirmAdd?: (ids: string[]) => void;
    pain?: boolean; onClose?: () => void }) {
  const { data, coaching, today } = useTraining();
  const [q, query] = useState("");
  const [gear, filter] = useState("");
  const [muscle, focus] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [menu, setMenu] = useState<"muscle" | "gear" | null>(null);
  const multiple = !!confirmAdd;
  const source = byId.get(original ?? "");
  const painful = new Set(data.sessions.filter(s => s.date >= addDays(today, -13)).flatMap(s => s.exercises.filter(l => l.sets.some(r => r.pain)).map(l => l.exerciseId)));
  const score = (e: Exercise) => source ? (e.pattern === source.pattern ? 40 : 0) + (e.primary.some(m => source.primary.includes(m)) ? 30 : 0) + (e.equipment[0] !== source.equipment[0] ? 10 : 0) : 0;
  const list = exercises.filter(e => e !== source && !painful.has(e.id) && !data.settings.excludedExercises.includes(e.id)
    && e.equipment.every(g => data.settings.equipment.includes(g)) && (!gear || e.equipment.some(g => g === gear))
    && (!muscle || e.primary.some(m => m === muscle)) && e.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => score(b) - score(a));
  const subtitle = (e: Exercise) => `${e.primary.map(prettify).join(", ")} · ${e.equipment.map(prettify).join(", ")}`;
  const toggleMenu = (which: "muscle" | "gear") => { haptic("medium"); setMenu(m => m === which ? null : which); };

  // Recent exercise ids, newest finished session first.
  const recentIds: string[] = [];
  for (const s of [...data.sessions].filter(s => !s.deletedAt)
    .sort((a, b) => (a.endedAt ?? a.date) < (b.endedAt ?? b.date) ? 1 : -1)) {
    for (const ex of s.exercises) if (!recentIds.includes(ex.exerciseId)) recentIds.push(ex.exerciseId);
  }
  const recent = recentIds.map(id => list.find(e => e.id === id)).filter((e): e is Exercise => !!e).slice(0, 5);
  const recentSet = new Set(recent.map(e => e.id));
  const popular = POPULAR_IDS.map(id => list.find(e => e.id === id && !recentSet.has(e.id))).filter((e): e is Exercise => !!e);
  const popularSet = new Set([...recentSet, ...popular.map(e => e.id)]);
  const rest = list.filter(e => !popularSet.has(e.id));

  const togglePick = (id: string) => {
    haptic("selection");
    setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  };

  const row = (e: Exercise, rank?: number) => (
    <button key={e.id} type="button" className="tr-picker-row"
      data-selected={multiple ? picked.includes(e.id) : undefined}
      aria-pressed={multiple ? picked.includes(e.id) : undefined} aria-label={e.name}
      onClick={() => multiple ? togglePick(e.id) : choose?.(e.id)}>
      <ExerciseThumb exerciseId={e.id} size={44}/>
      <span className="tr-picker-name">{e.name}
        <small>{!multiple && coaching && rank !== undefined && rank < 3 && score(e) >= 40 ? "Mike’s pick · similar movement · " : ""}{subtitle(e)}</small></span>
      {multiple
        ? <span className="tr-pick-circle" aria-hidden="true"><Icon name="check" size={16}/></span>
        : <span className="tr-pick-circle tr-pick-plus" aria-hidden="true"><Icon name="plus" size={16}/></span>}
    </button>
  );

  return <div className="tr-picker">
    <div className="tr-picker-head">
      {onClose && <button type="button" className="tr-picker-x" aria-label="Close" onClick={onClose}><Icon name="close" size={20}/></button>}
      <h2>{multiple ? "Add exercise" : source ? "Swap exercise" : "Add exercise"}</h2>
      <span className="tr-picker-spacer" aria-hidden="true"/>
    </div>
    {pain && <p>Stop this movement. If it hurts, check in with a professional.</p>}
    <input type="search" placeholder="Search exercises" value={q} onChange={e => query(e.target.value)} aria-label="Search exercises"/>
    <div className="tr-picker-filters">
      <FilterMenu label="Muscles" allLabel="All muscles" value={muscle}
        options={[...new Set(exercises.flatMap(e => e.primary))]} open={menu === "muscle"}
        onToggle={() => toggleMenu("muscle")} onPick={v => { focus(v); setMenu(null); }}/>
      <FilterMenu label="Equipment" allLabel="All equipment" value={gear} options={equipment} open={menu === "gear"}
        onToggle={() => toggleMenu("gear")} onPick={v => { filter(v); setMenu(null); }}/>
    </div>
    <p className="tr-picker-count">{list.length} exercises{multiple ? ` · ${picked.length} selected` : ""}</p>
    {coachEnabled() && source && !coaching && <small>Coach ranks three swaps for you with Premium.</small>}
    {!list.length && <p>No exercises match. Check your filters and Train settings.</p>}
    <div className="tr-picker-list">
      {multiple ? <>
        {recent.length > 0 && <><h3 className="tr-picker-section">Recent</h3>{recent.map(e => row(e))}</>}
        {popular.length > 0 && <><h3 className="tr-picker-section">Popular</h3>{popular.map(e => row(e))}</>}
        {rest.length > 0 && <><h3 className="tr-picker-section">All exercises</h3>{rest.map(e => row(e))}</>}
      </> : list.map((e, i) => row(e, i))}
    </div>
    {multiple && picked.length > 0 && <div className="tr-picker-foot">
      <button type="button" className="tr-primary" onClick={() => { haptic("light"); confirmAdd(picked); }}>
        Add {picked.length} exercise{picked.length === 1 ? "" : "s"}</button>
    </div>}
  </div>;
}
