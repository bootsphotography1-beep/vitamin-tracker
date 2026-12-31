import { memo, useRef, useState, type CSSProperties } from "react";
import type { Food } from "../../data/foodTypes";
import { formatLoggedAmount } from "../../lib/loggedAmount";
import { foodNameParts } from "../../lib/foodTitle";
import { scaleFood } from "../../lib/nutrition";
import type { StartingAmount } from "../../lib/startingAmount";
import { USUAL_BADGE_LABEL } from "../../lib/usualFoods";
import { useT } from "../../i18n";
import { CustomFoodRowChip } from "../CustomFoodRowChip";
import { shortSource } from "../orbit/foodLabels";
import { Icon } from "../ui/Icon";
import { FoodTile } from "../v7/FoodTile";
import { MacroLine, macroWords } from "./MacroLine";
import type { PortionToLog } from "./types";
import { useHold } from "./useHold";

export const STAR = "M12 3.6l2.5 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8 6.9 19.6l1-5.8-4.2-4.1 5.8-.8z";

export interface RowHandlers {
  add: (food: Food, portion: PortionToLog) => void;
  hold: (food: Food, row: HTMLElement) => void;
}

/** One food: icon | name, source and serving, calories and macros | outlined +. The + and the row are separate buttons. */
export const Row = memo(function Row({ food, start, usual, exclusions, starred, focusFirst, enterAt, logged, restored, on }: {
  food: Food;
  start: StartingAmount;
  /** The "Your usual" reason, or null. */
  usual: string | null;
  exclusions: string[];
  starred: boolean;
  focusFirst: boolean;
  /** The row's place in a freshly typed list, or null when it should just be there. Read once, when the row mounts. */
  enterAt: number | null;
  /** Logged a moment ago: + shows a check. */
  logged: boolean;
  /** Just brought back by Undo: settles in. */
  restored: boolean;
  on: RowHandlers;
}) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const [enter] = useState(enterAt);
  const name = foodNameParts(food);
  const amount = formatLoggedAmount(start);
  const hold = useHold(() => { if (row.current) on.hold(food, row.current); });
  const scaled = scaleFood(food, start.grams);
  // A brand says more than the database it came from; VoiceOver still names both.
  const source = shortSource(food);
  const brand = food.brand?.trim();
  const showBrand = brand && brand !== source && !food.name.toLowerCase().includes(brand.toLowerCase());

  return (
    <div
      ref={row}
      className="search-result-wrap afs-row"
      data-enter={enter == null ? undefined : "true"}
      data-restored={restored ? "true" : undefined}
      style={enter == null ? undefined : ({ "--afs-i": Math.min(enter, 8) } as CSSProperties)}
    >
      <button
        type="button"
        className="afs-open"
        data-result-row={food.id}
        aria-haspopup="dialog"
        {...(focusFirst ? { "data-mike-focus-result": "" } : {})}
        {...hold}
      >
        <FoodTile className="afs-tile" id={food.id} name={food.name} size={40} radius={10} customMeal={food.customMeal} />
        <span className="afs-main">
          <span className="afs-name">
            <b>{name.head}</b>{name.rest ? `, ${name.rest}` : null}
            {starred ? <svg className="afs-star" viewBox="0 0 24 24" aria-hidden="true"><path d={STAR} /></svg> : null}
            {starred ? <span className="sr-only">, {t("Favorite")}</span> : null}
          </span>
          {exclusions.length > 0 ? <span className="food-allergen-pill">{t("Contains {list}", { list: exclusions.join(", ") })}</span> : null}
          {food.custom && !food.customMeal ? <CustomFoodRowChip foodId={food.id} /> : null}
          <span className="afs-sub">
            {usual ? <span title={usual}>{t(USUAL_BADGE_LABEL)} · </span> : null}{showBrand ? brand : source} · {amount}
          </span>
          {showBrand ? <span className="sr-only">{source}</span> : null}
          <MacroLine scaled={scaled} />
          <span className="sr-only" data-testid="search-result-numbers">{macroWords(scaled)}</span>
          {usual ? <span className="search-usual-why sr-only">{usual}</span> : null}
        </span>
      </button>
      <button
        type="button"
        className="afs-add"
        data-haptic="off"
        data-logged={logged ? "true" : undefined}
        data-testid="search-quick-add"
        aria-label={logged ? t("Added {name}", { name: food.name }) : t("Add {name}, {amount}", { name: food.name, amount })}
        onClick={() => { if (!logged) on.add(food, { amount: start.amount, unit: start.unit, grams: start.grams }); }}
      >
        <span className="afs-add-ring" aria-hidden="true">
          <Icon name="plus" size={16} className="afs-plus" />
          <Icon name="check" size={16} className="afs-check" />
        </span>
      </button>
    </div>
  );
});
