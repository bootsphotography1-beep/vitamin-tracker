import { showDitherPreview, type DitherPreview, type DitherVariant } from "../components/dither/slot";
import { FillA, FillB, FillC } from "../components/dither/Fill";
import { LoaderA, LoaderB, LoaderC } from "../components/dither/Loader";
import { EmptyA, EmptyB, EmptyC } from "../components/dither/Empty";
import "../styles/dither-preview.css";

/** Preview only: three ways to bring dither into Mike, for Fin to pick from. main.tsx loads this in development and in
 *  `vite build --mode dither-preview`, never in a normal build.
 *
 *  Each covers the same three places: the blank workout (a still), the area under Trends' lines (drawn on change) and the
 *  food search's wait (arrives once, then rests). A Fine is a soft 8 x 8 grain at 1 pt, B Steps is a bold
 *  4 x 4 pattern at 2 pt in flat levels, C Edge keeps shapes plain and dithers only where they end.
 *
 *  `?dither=a`, `b`, `c` or `now` picks one and the bar above the tabs switches. Phones only.
 *  Once one is picked: put its parts straight into StockLine, SearchScreen and the logger, and delete this file, slot.ts
 *  and the other two. */
const KEY = "mike:dither-preview";
const CHOICES = [["now", "Now"], ["a", "A Fine"], ["b", "B Steps"], ["c", "C Edge"]] as const;
type Choice = (typeof CHOICES)[number][0];
const PREVIEWS: Record<DitherVariant, DitherPreview> = {
  a: { id: "a", Fill: FillA, Loader: LoaderA, Empty: EmptyA },
  b: { id: "b", Fill: FillB, Loader: LoaderB, Empty: EmptyB },
  c: { id: "c", Fill: FillC, Loader: LoaderC, Empty: EmptyC },
};
const isChoice = (value: string | null): value is Choice => CHOICES.some(([id]) => id === value);

export function startDitherPreview(): void {
  const asked = new URLSearchParams(window.location.search).get("dither"), saved = sessionStorage.getItem(KEY);
  let current: Choice = isChoice(asked) ? asked : isChoice(saved) ? saved : "a";
  const phone = window.matchMedia("(max-width: 767.98px)");
  const apply = () => {
    const shown = phone.matches ? current : "now";
    document.documentElement.dataset.dither = shown;
    sessionStorage.setItem(KEY, current);
    showDitherPreview(shown === "now" ? null : PREVIEWS[shown]);
  };
  apply();
  phone.addEventListener("change", apply);
  // The screenshot script sets this, so the pictures show the app alone.
  if (sessionStorage.getItem(`${KEY}:bare`)) return;

  const bar = document.createElement("div");
  bar.className = "dth-switch";
  bar.setAttribute("role", "radiogroup");
  bar.setAttribute("aria-label", "Dither preview");
  const buttons = CHOICES.map(([id, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(id === current));
    button.addEventListener("click", () => {
      current = id;
      apply();
      buttons.forEach((other) => other.setAttribute("aria-checked", String(other === button)));
    });
    return button;
  });
  bar.append(...buttons);
  document.body.append(bar);
}
