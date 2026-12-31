import { createElement } from "react";
import { keepsFood } from "../components/searchPreview/amounts";
import { List } from "../components/searchPreview/List";
import { showFoodSearchPreview, type FoodSearchPreview, type SearchVariant } from "../components/searchPreview/slot";
import { Top } from "../components/searchPreview/Top";
import "../styles/food-search-preview.css";

/** Preview only: three Add food searches on the real data, for Fin to pick from. main.tsx loads this in development and in
 *  `vite build --mode food-search-preview`, never in a normal build.
 *
 *  A  close to the reference: action squares, chips, Frequent, + logs, a row opens the full detail in a sheet.
 *  B  calmer: Frequent first, hairline rows, the actions as one quiet row under the list, a compact sheet.
 *  C  the row does it: a row opens in place into − amount + and Log. No sheet.
 *
 *  `?search=a`, `b`, `c` or `now` picks one; the bar at the top of the open search switches between them. In development
 *  nothing shows until the address has `?search`. Phone only (SearchScreen asks the slot only there).
 *  Once one is picked: move its parts into SearchScreen and delete this file, the slot and the others. */
const KEY = "mike:food-search-preview";
const CHOICES = [["now", "Now"], ["a", "A"], ["b", "B"], ["c", "C"]] as const;
type Choice = (typeof CHOICES)[number][0];
const isChoice = (value: string | null): value is Choice => CHOICES.some(([id]) => id === value);

const variation = (id: SearchVariant): FoodSearchPreview => ({
  id,
  Top: (props) => createElement(Top, { ...props, variant: id }),
  List: (props) => createElement(List, { ...props, variant: id }),
  noFavorites: "Press and hold any food to add it here.",
  keeps: keepsFood,
});
const VARIATIONS: Record<SearchVariant, FoodSearchPreview> = { a: variation("a"), b: variation("b"), c: variation("c") };

export function startFoodSearchPreview(): void {
  const asked = new URLSearchParams(window.location.search).get("search");
  const saved = sessionStorage.getItem(KEY);
  // A plain dev server (and the browser tests on it) stays exactly as it ships until ?search asks.
  if (asked === null && saved === null && import.meta.env.MODE !== "food-search-preview") return;
  let current: Choice = isChoice(asked) ? asked : isChoice(saved) ? saved : "a";
  const apply = () => {
    sessionStorage.setItem(KEY, current);
    showFoodSearchPreview(current === "now" ? null : VARIATIONS[current]);
  };
  apply();
  // Screenshots and recordings set this, so they show the app alone.
  if (sessionStorage.getItem(`${KEY}:bare`)) return;

  const bar = document.createElement("div");
  bar.className = "fsv-switch";
  bar.setAttribute("role", "radiogroup");
  bar.setAttribute("aria-label", "Food search preview");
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
