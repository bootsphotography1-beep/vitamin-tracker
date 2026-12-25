import { showCanvasScreens, type CanvasScreens } from "../components/canvas/slot";
import { LedgerToday, LedgerTrain, LedgerTrends } from "../components/canvas/Ledger";
import { DialToday, DialTrain, DialTrends } from "../components/canvas/Dial";
import { TimelineToday, TimelineTrain, TimelineTrends } from "../components/canvas/Timeline";
import { HeadlineToday, HeadlineTrain, HeadlineTrends } from "../components/canvas/Headline";
import { MosaicToday, MosaicTrain, MosaicTrends } from "../components/canvas/Mosaic";
import { BoardToday, BoardTrain, BoardTrends } from "../components/canvas/Board";
import { PlainToday, PlainTrain, PlainTrends } from "../components/canvas/Plain";
import "../styles/canvas/base.css";
import "../styles/canvas/ledger.css";
import "../styles/canvas/dial.css";
import "../styles/canvas/timeline.css";
import "../styles/canvas/headline.css";
import "../styles/canvas/mosaic.css";
import "../styles/canvas/board.css";
import "../styles/canvas/plain.css";
import "../styles/canvas/switcher.css";

/** Preview only: seven "less cards, more features" directions (round 1: A, B, C; round 2: D, E, F; round 3, easy to read: G) for Today, Trends and Train, running on the real data, for
 *  Fin to pick from. main.tsx loads this in development and in `vite build --mode canvas-preview`, never in a normal build.
 *
 *  `?canvas=a` to `g`, or `off`, picks one; the small switch at the top left changes it live. In development nothing shows
 *  until the address has `?canvas`. Phones only: a wide window keeps the normal screens.
 *  Once one is picked: keep base.css, that direction's css and component file, put its screens straight into the three
 *  slots, and delete this file with the others. */
const KEY = "mike:canvas-preview";
const CHOICES = [["off", "Now"], ["a", "A"], ["b", "B"], ["c", "C"], ["d", "D"], ["e", "E"], ["f", "F"], ["g", "G"]] as const;
type Canvas = (typeof CHOICES)[number][0];
const SCREENS: Record<Canvas, Partial<CanvasScreens>> = {
  off: {},
  a: { today: LedgerToday, trends: LedgerTrends, train: LedgerTrain },
  b: { today: DialToday, trends: DialTrends, train: DialTrain },
  c: { today: TimelineToday, trends: TimelineTrends, train: TimelineTrain },
  d: { today: HeadlineToday, trends: HeadlineTrends, train: HeadlineTrain },
  e: { today: MosaicToday, trends: MosaicTrends, train: MosaicTrain },
  f: { today: BoardToday, trends: BoardTrends, train: BoardTrain },
  g: { today: PlainToday, trends: PlainTrends, train: PlainTrain },
};
const isCanvas = (value: string | null): value is Canvas => CHOICES.some(([id]) => id === value);

export function startCanvasPreview() {
  const asked = new URLSearchParams(window.location.search).get("canvas");
  const saved = sessionStorage.getItem(KEY);
  // A plain dev server (and the browser tests on it) stays exactly as it ships until ?canvas asks.
  if (asked === null && saved === null && import.meta.env.MODE !== "canvas-preview") return;
  const phone = window.matchMedia("(max-width: 767.98px)");
  let current: Canvas = isCanvas(asked) ? asked : isCanvas(saved) ? saved : "off";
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
