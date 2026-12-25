import { showCanvasScreens, type CanvasScreens } from "../components/canvas/slot";
import { LedgerToday, LedgerTrain, LedgerTrends } from "../components/canvas/Ledger";
import { DialToday, DialTrain, DialTrends } from "../components/canvas/Dial";
import { TimelineToday, TimelineTrain, TimelineTrends } from "../components/canvas/Timeline";
import { HeadlineToday, HeadlineTrain, HeadlineTrends } from "../components/canvas/Headline";
import { MosaicToday, MosaicTrain, MosaicTrends } from "../components/canvas/Mosaic";
import { BoardToday, BoardTrain, BoardTrends } from "../components/canvas/Board";
import { PlainToday, PlainTrain, PlainTrends } from "../components/canvas/Plain";
import { NumbersToday, NumbersTrends } from "../components/canvas/Numbers";
import { NextToday, NextTrends } from "../components/canvas/Next";
import { WeekToday, WeekTrends } from "../components/canvas/Week";
import { BarCard, RingCard } from "../components/canvas/cards";
import { EatenBar, EatenLanes, EatenRider } from "../components/canvas/eaten";
import { EatenRing, ScoreTop } from "../components/canvas/ring";
import { RingTrends } from "../components/canvas/RingTrends";
import { RingTrain, RingTrainStart } from "../components/canvas/RingTrain";
import { RingMuscles } from "../components/canvas/RingMuscles";
import { DateCapsule, NoWeek } from "../components/canvas/DateCapsule";
import "../styles/canvas/base.css";
import "../styles/canvas/ledger.css";
import "../styles/canvas/dial.css";
import "../styles/canvas/timeline.css";
import "../styles/canvas/headline.css";
import "../styles/canvas/mosaic.css";
import "../styles/canvas/board.css";
import "../styles/canvas/plain.css";
import "../styles/canvas/easy.css";
import "../styles/canvas/cards.css";
import "../styles/canvas/eaten.css";
import "../styles/canvas/ring.css";
import "../styles/canvas/ring-muscles.css";
import "../styles/canvas/ring-workout.css";
import "../styles/canvas/date-capsule.css";
import "../styles/canvas/switcher.css";

/** Preview only: directions for Today, Trends and Train on the real data, for Fin to pick from. main.tsx loads this in
 *  development and in `vite build --mode canvas-preview`, never in a normal build.
 *
 *  The switch above the tab bar offers the four that came out of the second design argument (docs/design/today-card-debate-2026-12-24.md):
 *  Ring, which Fin picked and which also has its own Trends and Train and the score on top of the Micros page (`ring-start` puts the workout above the week on Train), then Bar, Rider and Lanes, which change only
 *  the top card on Today. All show what you have had today and stand under the date capsule. Everything else is the shipped app. Earlier rounds open from the address only: `top` (the capsule with the shipped card), `bar-left` and
 *  `ring-left` (what is left), A to C (the dial), D to F ("doing too much"), G Plain, H Numbers, J Next and K Week.
 *
 *  `?canvas=ring`, `bar`, `g`, or `off` picks one; the preview build opens on Ring. In development nothing shows until the address has `?canvas`. Phones
 *  only: a wide window keeps the normal screens.
 *  Once one is picked: keep base.css, that direction's css and component file, put its screens straight into the slots, and
 *  delete this file with the others. */
const KEY = "mike:canvas-preview";
const CHOICES = [["off", "Now"], ["ring", "Ring"], ["bar", "Bar"], ["rider", "Rider"], ["lanes", "Lanes"]] as const;
const EARLIER = ["ring-start", "top", "bar-left", "ring-left", "a", "b", "c", "d", "e", "f", "g", "h", "j", "k"] as const;
type Canvas = (typeof CHOICES)[number][0] | (typeof EARLIER)[number];
/** The date capsule in the top bar, without the title and week strip it replaces. */
const TOP: Partial<CanvasScreens> = { todayTop: DateCapsule, todayWeek: NoWeek };
const SCREENS: Record<Canvas, Partial<CanvasScreens>> = {
  off: {},
  top: TOP,
  bar: { todayCard: EatenBar, ...TOP },
  ring: { todayCard: EatenRing, trends: RingTrends, microsTop: ScoreTop, train: RingTrain, muscles: RingMuscles, ...TOP },
  "ring-start": { todayCard: EatenRing, trends: RingTrends, microsTop: ScoreTop, train: RingTrainStart, muscles: RingMuscles, ...TOP },
  rider: { todayCard: EatenRider, ...TOP },
  lanes: { todayCard: EatenLanes, ...TOP },
  "bar-left": { todayCard: BarCard },
  "ring-left": { todayCard: RingCard },
  a: { today: LedgerToday, trends: LedgerTrends, train: LedgerTrain },
  b: { today: DialToday, trends: DialTrends, train: DialTrain },
  c: { today: TimelineToday, trends: TimelineTrends, train: TimelineTrain },
  d: { today: HeadlineToday, trends: HeadlineTrends, train: HeadlineTrain },
  e: { today: MosaicToday, trends: MosaicTrends, train: MosaicTrain },
  f: { today: BoardToday, trends: BoardTrends, train: BoardTrain },
  g: { today: PlainToday, trends: PlainTrends, train: PlainTrain },
  h: { today: NumbersToday, trends: NumbersTrends },
  j: { today: NextToday, trends: NextTrends },
  k: { today: WeekToday, trends: WeekTrends },
};
const isCanvas = (value: string | null): value is Canvas => value !== null && Object.hasOwn(SCREENS, value);

export function startCanvasPreview() {
  const asked = new URLSearchParams(window.location.search).get("canvas");
  const saved = sessionStorage.getItem(KEY);
  // A plain dev server (and the browser tests on it) stays exactly as it ships until ?canvas asks.
  if (asked === null && saved === null && import.meta.env.MODE !== "canvas-preview") return;
  const phone = window.matchMedia("(max-width: 767.98px)");
  let current: Canvas = isCanvas(asked) ? asked : isCanvas(saved) ? saved : "ring";
  const apply = () => {
    const shown = phone.matches ? current : "off";
    if (shown === "off") delete document.documentElement.dataset.canvas;
    else document.documentElement.dataset.canvas = shown;
    sessionStorage.setItem(KEY, current);
    showCanvasScreens(SCREENS[shown]);
  };
  apply();
  phone.addEventListener("change", apply);
  // The screenshot script sets this, so the pictures show the app alone.
  if (sessionStorage.getItem(`${KEY}:bare`)) return;

  const bar = document.createElement("div");
  bar.className = "canvas-switch";
  bar.setAttribute("role", "radiogroup");
  bar.setAttribute("aria-label", "Canvas preview");
  const buttons = CHOICES.map(([id, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(id === current));
    button.addEventListener("click", () => {
      current = id;
      apply();
      buttons.forEach(other => other.setAttribute("aria-checked", String(other === button)));
    });
    return button;
  });
  bar.append(...buttons);
  document.body.append(bar);
}
