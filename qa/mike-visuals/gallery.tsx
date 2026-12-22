import { useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "../../src/styles/app.css";
import "../../src/styles/bone-mono/tokens.css";
import "../../src/styles/v7/hybrid-dark.css";
import "../../src/styles/barcode-scan.css";
import "../../src/components/train/train.css";
import "../../src/components/train/polish.css";
import { Icon } from "../../src/components/ui/Icon";
import { MuscleFigures } from "../../src/components/train/MuscleMap";
import { MuscleInspector } from "../../src/components/train/MuscleInspector";
import { LEVEL_LABELS, levelFor, type MuscleMapData } from "../../src/lib/train/muscleMap";
import type { MuscleGroup } from "../../src/lib/train/types";
import "./gallery.css";

const names = {
  Scanner: ["Precision", "Studio", "Edge"],
  Train: ["Split", "Dials", "Rows"],
  Widgets: ["Ledger", "Orbit", "Bands"],
};
type Surface = keyof typeof names;

function Camera({ style }: { style: string }) {
  const [lit, setLit] = useState(false);
  const [page, setPage] = useState("camera");
  if (page !== "camera") return <div className="placeholder">
    {page === "manual" && <><strong>Type barcode</strong><input aria-label="Barcode" inputMode="numeric" placeholder="0 36000 29145 2" /></>}
    <button onClick={() => setPage("camera")}>Open scanner</button>
  </div>;
  return <div className="barcode-dialog" data-camera={style} data-lit={lit}>
    <div className="barcode-flow">
      <div className="barcode-head">
        <button className="mike-close-btn" aria-label="Close" onClick={() => setPage("closed")}><Icon name="close" size={20}/></button>
        <h1 className="barcode-title">Scan barcode</h1>
      </div>
      <p className="barcode-lede">Fit the barcode inside the frame.</p>
      <div className="barcode-preview" data-ready="true">
        <div className="package">
          <strong>Wild oat</strong>
          <span>TOASTED GRANOLA</span>
          <div className="label">
            <div className="bars">{Array.from({ length: 52 }, (_, i) => <i key={i} style={{ width: [2, 1, 1, 3, 2, 4, 1][(i * i + i * 3 + Math.floor(i / 4)) % 7], marginLeft: i % 5 === 0 ? 3 : 1 }}/>)}</div>
            <div>0 36000 29145 2</div>
          </div>
          <small>Whole grain oats, almonds, maple syrup,<br/>sea salt and cinnamon.<br/><br/>NET WT 12 OZ (340 g)</small>
        </div>
        <div className="barcode-cutout"/>
      </div>
      <div className="barcode-camera-actions">
        <button className="barcode-tool" aria-pressed={lit} onClick={() => setLit(!lit)}><Icon name="flashlight" size={20}/><span>Flashlight</span></button>
        <button className="barcode-tool" onClick={() => setPage("manual")}><Icon name="keypad" size={20}/>Type barcode</button>
      </div>
    </div>
  </div>;
}

function map(scope: "week" | "month", sets: Partial<Record<MuscleGroup, number>>): MuscleMapData {
  const ranking = Object.keys(sets) as MuscleGroup[];
  return { scope, workouts: scope === "week" ? 2 : 8, ranking,
    muscles: Object.fromEntries(ranking.map(m => [m, { sets: sets[m], primary: true, level: levelFor(sets[m]!, scope) }])) };
}
const week = map("week", { chest: 9, shoulders: 4, triceps: 5, core: 2, quads: 12, glutes: 5, lats: 3 });
const month = map("month", { chest: 24, shoulders: 14, triceps: 14, core: 12, quads: 24, glutes: 24, lats: 16, biceps: 12, calves: 20 });
function Train() {
  const [selected, select] = useState<MuscleGroup | null>("chest");
  return <div className="tr"><section className="tr-card tr-mmap">
    <div className="tr-mmap-head"><b>Muscle map</b></div>
    <MuscleFigures data={week} body="male" reduced={false} selected={selected} onSelect={select}/>
    <ul className="tr-mmap-legend">{LEVEL_LABELS.map((label, i) => <li key={label}><i data-level={i}/>{label}</li>)}</ul>
    <MuscleInspector muscle={selected} week={week} month={month} onClose={() => select(null)} />
  </section></div>;
}

const readings = [["Protein", 92, 100, "#93aee3"], ["Carbs", 156, 200, "#e3b062"], ["Fat", 42, 60, "#e2876f"]] as const;
/** Orbit mirrors MikeTodayWidget.swift: calories on the outer ring, the micro score inside. */
function Orbit({ size, light }: { size: "small" | "medium"; light?: boolean }) {
  const medium = size === "medium";
  const [d, w] = medium ? [92, 7] : [56, 5];
  const ring = (r: number, share: number, color: string, cap: "round" | "butt") => <>
    <circle cx={d / 2} cy={d / 2} r={r} stroke="var(--track)"/>
    <circle cx={d / 2} cy={d / 2} r={r} stroke={color} pathLength={1} strokeDasharray={`${share} 1`} strokeLinecap={cap} transform={`rotate(-90 ${d / 2} ${d / 2})`}/>
  </>;
  const rings = <div className="rings"><svg width={d} height={d} fill="none" strokeWidth={w}>
    {ring((d - w) / 2, .71, "var(--ink)", "round")}{ring((d - w) / 2 - w - 2, .68, "var(--clay)", "butt")}</svg><b>68</b></div>;
  const calories = <div className="kcal"><b>1,420</b><span>{medium ? "/" : "of"} 2,000 kcal</span></div>;
  return <div className={"widget orbit " + size} data-light={light || undefined}>
    {medium ? <div className="orbit-score"><strong><i/>Micro score</strong><div>{rings}<p><b>14/22</b><span>on target</span></p></div></div>
      : <div className="orbit-top">{rings}{calories}</div>}
    <div className="orbit-side">{medium ? calories : null}<div className="macros">
      {medium ? null : <div style={{ "--color": "var(--clay)" } as CSSProperties}><span>Micros</span><strong>14/22 on target</strong></div>}
      {readings.map(([label, grams, goal], i) =>
        <div key={label} style={{ "--color": `var(--macro-${i})`, "--fill": grams / goal } as CSSProperties}>
          <span>{label}</span><strong>{grams} / {goal} g</strong><i/>
        </div>)}
    </div></div>
  </div>;
}
function Widget({ size }: { size: "small" | "medium" }) {
  return <div className={"widget " + size}>
    <div className="micro"><strong>Micro score</strong><b>68</b><i/><span>14/22 on target</span></div>
    <div className="macros">{readings.map(([label, grams, goal, color]) =>
      <div key={label} style={{ "--color": color, "--fill": grams / goal } as CSSProperties}>
        <span>{label}</span><strong>{grams} / {goal} g</strong><i/>
      </div>)}</div>
  </div>;
}

function Gallery() {
  const [tab, setTab] = useState<Surface>(() => (Object.keys(names) as Surface[]).find(k => k === location.hash.slice(1)) ?? "Scanner");
  return <main className="review">
    <header><h1>Mike <span>/</span> {tab}</h1><nav>{(Object.keys(names) as Surface[]).map(t =>
      <button key={t} aria-pressed={tab === t} onClick={() => { location.hash = t; setTab(t); }}>{t}</button>)}</nav></header>
    <section className="choices" key={tab}>{names[tab].map((name, index) =>
      <article key={name} data-option={name}>
        <h2><span>{"ABC"[index]}</span>{name}</h2>
        {tab === "Scanner" ? <Camera style={name.toLowerCase()}/> : tab === "Train" ? <Train/> :
          name === "Orbit"
            ? <div className="home"><Orbit size="medium"/><div className="pair"><Orbit size="small"/><Orbit size="small" light/></div><Orbit size="medium" light/></div>
            : <div className="home"><Widget size="medium"/><Widget size="small"/></div>}
      </article>)}</section>
    <footer>{tab === "Scanner" ? "Simulated camera · Try the flashlight and keypad" : tab === "Train" ? "Tap a muscle on either figure · Sample training week" : "WidgetKit design studies · Medium and small · Sample data"}</footer>
  </main>;
}
createRoot(document.getElementById("gallery")!).render(<Gallery/>);
