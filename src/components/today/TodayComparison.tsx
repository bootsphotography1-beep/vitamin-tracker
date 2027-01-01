import { useRef, useState } from "react";
import { formatNumber, useT } from "../../i18n";
import { MACRO_COLORS } from "../../lib/macroColors";
import { haptic } from "../../lib/haptics";
import { useAppState } from "../../state/AppStateContext";
import { useSyncStatus } from "../../state/SyncContext";
import type { CanvasScreens, TodayCardCanvas } from "../canvas/slot";
import { Behind } from "../canvas/ring";
import { arrived, isOn, stepTone } from "../dither/bayer";
import { StepRows } from "../dither/StepRows";
import { useCells, type Plan } from "../dither/useCells";
import { Icon } from "../ui/Icon";
import "./today-comparison.css";

type Choice = "A" | "B" | "C";

// Use the exact diary fraction, before the grams are rounded for display.
// The host clips the final cell. The empty part of the track never gets ink.
function Steps({ fill, ring = false }: { fill: number; ring?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const plan: Plan = (w, h, position) => {
    const canvas = ref.current!;
    if (ring) canvas.style.maskImage = `conic-gradient(black ${position}turn, transparent 0)`;
    else canvas.parentElement!.style.clipPath = `inset(0 ${100 * (1 - position)}% 0 0)`;
    return (x, y) => {
      if (!position) return false;
      const at = ring ? (Math.atan2(x + 0.5 - w / 2, h / 2 - y - 0.5) / (2 * Math.PI) + 1) % 1 : (x + 0.5) / w;
      const depth = Math.max(0, 1 - at / position);
      const tone = stepTone(depth);
      return isOn(tone, x, y);
    };
  };
  useCells(ref, plan, { alpha: 1, runKey: "progress", value: fill, cell: ring ? 2 : 1 });
  return <span className={ring ? "td-orbit" : "td-bar"} aria-hidden="true">
    <span className="dth-fill"><canvas ref={ref}/></span>
    {ring && <Icon name="flame" size={24}/>}
  </span>;
}

// A separate strip below the readout. Only the slopes of the two ridges break into pixels.
function Horizon() {
  const ref = useRef<HTMLCanvasElement>(null);
  const plan: Plan = (w, h) => {
    const ridges = Array.from({ length: w }, (_, x) => {
      const u = x / w;
      return [0.45 + 0.19 * Math.sin(8 * u - 1) + 0.11 * Math.cos(15 * u),
        0.73 - 0.17 * Math.sin(7 * u + 0.3) + 0.07 * Math.cos(12 * u)];
    });
    return (x, y, eased) => {
      const [back, front] = ridges[x], v = y / h;
      const sun = Math.hypot(x - w * 0.37, y - h * 0.46) < h * 0.32;
      const tone = v > front ? Math.min(1, 0.34 + 2.8 * (v - front)) : v > back ? 0.12 + 0.46 * (v - back) : sun ? 1 : 0;
      return isOn(tone * arrived(x / w, eased), x, y);
    };
  };
  useCells(ref, plan, { alpha: 0.83, runKey: "horizon", cell: 1 });
  return <span className="td-horizon dth-fill" aria-hidden="true"><canvas ref={ref}/></span>;
}

// A transient front in the gutter between the hero and macros. It leaves the gutter clear.
function Reveal() {
  const ref = useRef<HTMLCanvasElement>(null);
  const plan: Plan = (w, h) => (x, y, eased) => {
    const front = arrived(x / w, eased);
    return isOn(front * (1 - front) * (1 - Math.abs((y + 0.5) / h - 0.5) * 2) * 2, x, y);
  };
  useCells(ref, plan, { alpha: 0.6, runKey: "reveal" });
  return <span className="td-reveal dth-fill" aria-hidden="true"><canvas ref={ref}/></span>;
}

export function TodayCard({ choice, calories, goal, macros, openMicros, date }: TodayCardCanvas & { choice: Choice }) {
  const t = useT();
  const budget = goal != null && goal > 0;
  const label = !budget ? t("kcal logged") : calories.isOver ? t("kcal over") : t("kcal left");
  return <section className="cv cv-card td-card" data-testid="canvas-today" aria-label={t("Today")}>
    <div className="td-hero">
      <div className="td-figure">
        <p><strong>{budget ? calories.leftText : calories.eatenAmount}</strong> {label}</p>
        {budget && <small>{t("{eaten} of {target} kcal eaten", { eaten: calories.eatenAmount!, target: calories.targetAmount! })}</small>}
      </div>
      {budget && <Steps ring fill={calories.fill}/>}
    </div>
    {choice === "B" && <Horizon/>}
    {choice === "C" && <Reveal key={date}/>}
    <ul className="td-facts">
      {macros.map(m => <li key={m.id} data-macro={m.id}>
        <span>{m.label}</span>
        <div><b>{m.grams == null ? m.valueText : formatNumber(m.grams)}</b>{m.personalized ? <small> / {m.targetText}</small> : " g"}</div>
        {!m.trackOnly && <div style={{ color: MACRO_COLORS[m.id] }}><Steps fill={m.fill}/></div>}
      </li>)}
    </ul>
    <Behind onOpen={openMicros}/>
  </section>;
}

const food = import.meta.glob("../../assets/today-food/*.png", { eager: true, import: "default" }) as Record<string, string>;
const pictures = ["apple", "pear", "cherries"];

function EmptyDay() {
  const t = useT();
  const { dispatch } = useAppState();
  const [picture] = useState(() => pictures[Math.floor(Math.random() * pictures.length)]);
  return <div className="td-empty" data-picture={picture}>
    <span className="dth-art" aria-hidden="true">
      {["light", "dark"].map(theme => {
        const src = (scale: number) => food[`../../assets/today-food/${picture}-${theme}@${scale}x.png`];
        return <img key={theme} className="dth-still" data-for={theme} alt="" width="168" height="120"
          src={src(3)} srcSet={`${src(2)} 2x, ${src(3)} 3x`} draggable={false}/>;
      })}
    </span>
    <h3>{t("Nothing logged yet")}</h3>
    <button type="button" onClick={() => { haptic("light"); dispatch({ type: "openSearch" }); }}>
      <Icon name="plus" size={20}/>{t("Add food")}
    </button>
  </div>;
}

function MealStatus({ wait }: { wait: boolean }) {
  const t = useT();
  const sync = useSyncStatus();
  return wait || (sync.phase === "syncing" && !sync.roundTripConfirmed)
    ? <div role="status" className="td-loading">{t("Loading foods…")}<StepRows/></div>
    : <EmptyDay/>;
}

// A one-point mask keeps the actual OrbitRing arcs, gaps and food art intact.
function fineMask(tone: number) {
  const cells = Array.from({ length: 16 }, (_, i) => {
    const x = i % 4, y = Math.floor(i / 4);
    return isOn(tone, x, y) ? `M${x} ${y}h1v1h-1z` : "";
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path d="${cells}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export function todayScreens(choice: Choice): Partial<CanvasScreens> {
  const html = document.documentElement;
  html.dataset.todayChoice = choice;
  html.style.setProperty("--td-fine", fineMask(0.8125));
  html.style.setProperty("--td-icon", fineMask(0.5));
  const wait = new URLSearchParams(location.search).has("wait");
  return {
    todayCard: props => <TodayCard {...props} choice={choice}/>,
    todayMealStatus: () => <MealStatus wait={wait}/>,
  };
}
