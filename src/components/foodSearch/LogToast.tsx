import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Food } from "../../data/foodTypes";
import { formatLoggedAmount, type LoggedAmount } from "../../lib/loggedAmount";
import { scaleFood } from "../../lib/nutrition";
import { t } from "../../i18n";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Crossfade } from "./Crossfade";
import { MacroLine, macroWords, type Scaled } from "./MacroLine";

/** How long it stays before it slides back down. */
export const TOAST_MS = 2000;
const SWAP_MS = 240;

export interface LoggedFood { id: string; name: string; amount: string; scaled: Scaled }

export function loggedFood(id: string, food: Food, portion: LoggedAmount & { grams: number }): LoggedFood {
  return { id, name: food.name, amount: formatLoggedAmount(portion), scaled: scaleFood(food, portion.grams) };
}

/** What VoiceOver says when the food is logged. */
export function loggedWords({ name, amount, scaled }: LoggedFood): string {
  return [t("Added {name}", { name }), amount, macroWords(scaled)].join(", ");
}

/** What was just logged, sliding up from the bottom and back down (food-search.css). There is one: another log changes what it
 *  says and starts its time again, and one that is on its way down turns around. It stops short of the + column, so the next
 *  food can be logged under it. Drawn only; the list announces it. No Undo: the entry is one tap away in the diary. */
export function LogToast({ logged, covered }: { logged: LoggedFood | null; covered: boolean }) {
  const reduced = useReducedMotion();
  const [up, setUp] = useState(false);
  const down = () => setUp(false);
  useEffect(() => {
    if (!logged) return undefined;
    setUp(true);
    const timer = window.setTimeout(down, TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [logged]);
  // A sheet or a scanner that opens over the list has its own button down there.
  useEffect(() => { if (covered) down(); }, [covered]);
  const shown = up && !covered;
  return createPortal(
    <div className="afs-toast" data-up={shown ? "true" : undefined} data-motion={reduced ? "reduced" : undefined} data-testid="search-log-toast" aria-hidden="true" onPointerDown={down}>
      {logged ? (
        <Crossfade pane={logged.id} ms={SWAP_MS} fadeIn still={reduced || !shown}>
          <b className="afs-toast-name">{logged.name}</b>
          <span className="afs-toast-amount">{logged.amount}</span>
          <MacroLine scaled={logged.scaled} />
        </Crossfade>
      ) : null}
    </div>,
    document.body,
  );
}
