import { memo } from "react";
import type { Food } from "../../data/foodTypes";
import { rememberBarcodeFood } from "../../lib/barcodeLookup";
import { formatLoggedAmount } from "../../lib/loggedAmount";
import { foodNameParts } from "../../lib/foodTitle";
import type { StartingAmount } from "../../lib/startingAmount";
import { useT } from "../../i18n";
import { USUAL_BADGE_LABEL } from "../../lib/usualFoods";
import { CustomFoodRowChip } from "../CustomFoodRowChip";
import { databaseName } from "../FoodSourceLine";
import { FavouriteStar } from "../ui/FoodRowIcon";
import { FoodTile } from "../v7/FoodTile";
import { Icon } from "../ui/Icon";
import { OrbitRing, macroArcs } from "./OrbitRing";
import { shortSource } from "./foodLabels";

/** The short database name at the right of a result: "USDA SR", "USDA FDC", "Open Food Facts". */
function searchSourceLabel(food: Parameters<typeof databaseName>[0]): string {
  const { label } = databaseName(food);
  return label === "USDA Foundation" || label === "USDA branded" ? "USDA FDC" : label;
}

/** One Orbit search result row: tile, name, amount · source line, macro ring with kcal.
 *  The star and delete sit OUTSIDE the row button, so tapping them never opens the food. */
export const OrbitResultRow = memo(function OrbitResultRow({
  food,
  start,
  usual,
  exclusions,
  focusFirst,
  onDelete,
  restored = false,
  getCatalogFood,
}: {
  food: Food;
  /** The amount this row's numbers are for (last logged, custom serving, or 100 g/mL). */
  start: StartingAmount;
  /** The "Your usual" reason, or null. */
  usual: string | null;
  exclusions: string[];
  focusFirst: boolean;
  /** Custom foods and meals on the Custom tab: delete at once, with Undo. */
  onDelete?: (row: HTMLElement | null) => void;
  /** Just brought back by Undo: settles in. */
  restored?: boolean;
  getCatalogFood: (id: string) => Food | undefined;
}) {
  const t = useT();
  const factor = start.grams / 100;
  const energy = typeof food.per100g.energy === "number" && Number.isFinite(food.per100g.energy)
    ? (food.per100g.energy * factor)
    : null;
  const protein = typeof food.per100g.protein === "number" && Number.isFinite(food.per100g.protein)
    ? food.per100g.protein * factor
    : null;
  const carbs = typeof food.per100g.carbohydrates === "number" && Number.isFinite(food.per100g.carbohydrates)
    ? food.per100g.carbohydrates * factor
    : null;
  const fat = typeof food.per100g.totalFat === "number" && Number.isFinite(food.per100g.totalFat)
    ? food.per100g.totalFat * factor
    : null;
  const name = foodNameParts(food);
  const amountText = formatLoggedAmount(start);

  const macroSummary = [
    `${t("Protein")} ${protein != null ? `${Math.round(protein)}\u00A0g` : "—"}`,
    `${t("Carbs")} ${carbs != null ? `${Math.round(carbs)}\u00A0g` : "—"}`,
    `${t("Fat")} ${fat != null ? `${Math.round(fat)}\u00A0g` : "—"}`,
  ].join(", ");

  return (
    <div
      className="search-result-wrap orb-result-wrap"
      data-restored={restored ? "true" : undefined}
      data-deletable={onDelete ? "true" : undefined}
    >
      <button
        type="button"
        className={`food-row search-result orb-result${usual ? " is-usual" : ""}`}
        data-result-row={food.id}
        {...(focusFirst ? { "data-mike-focus-result": "" } : {})}
      >
        <span className="orb-result-tile" aria-hidden="true">
          <FoodTile
            className="search-result-icon"
            id={food.id}
            name={food.name}
            size={38}
            radius={10}
            customMeal={food.customMeal}
          />
        </span>
        <span className="orb-result-main">
          <span className="orb-result-name">
            <span className="orb-result-name-head">{name.head}</span>
            {name.rest ? <span className="orb-result-name-rest">, {name.rest}</span> : null}
          </span>
          {usual ? (
            <span className="orb-result-badges">
              <span className="search-usual-badge">{t(USUAL_BADGE_LABEL)}</span>
              <span className="search-usual-why sr-only">{usual}</span>
            </span>
          ) : null}
          {exclusions.length > 0 ? (
            <span className="food-allergen-pill">{t("Contains {list}", { list: exclusions.join(", ") })}</span>
          ) : null}
          {food.custom && !food.customMeal ? <CustomFoodRowChip foodId={food.id} /> : null}
          <span className="orb-result-sub">
            {amountText}
            {/* On the Custom tab the heading already says it. */}
            <span className={onDelete ? "sr-only" : undefined}> · {shortSource(food)}</span>
          </span>
          {food.custom ? null : (
            <span className="sr-only" data-testid="search-result-source">{searchSourceLabel(food)}</span>
          )}
          <span className="sr-only">{macroSummary}</span>
        </span>
        <OrbitRing
          size={42}
          className="orb-result-ring"
          rings={[
            {
              width: 3.5,
              track: true,
              arcs: macroArcs(protein, carbs, fat, 0.03),
            },
          ]}
        >
          <span className="orb-result-kcal" data-testid="search-result-kcal">
            {energy != null ? Math.round(energy) : "—"}
            <span className="sr-only"> kcal {t("for {amount}", { amount: amountText })}</span>
          </span>
        </OrbitRing>
      </button>
      <FavouriteStar
        foodId={food.id}
        name={food.name}
        qualifier={food.qualifier}
        onWillStar={() => {
          // An online food must stay on this device to resolve after reload.
          if (!food.custom && !getCatalogFood(food.id)) rememberBarcodeFood(food);
        }}
      />
      {onDelete ? (
        <button
          type="button"
          className="food-delete"
          data-testid="custom-food-delete"
          aria-label={food.customMeal
            ? t("Delete custom meal {name}", { name: food.name })
            : t("Delete custom food {name}", { name: food.name })}
          onClick={(event) => {
            event.stopPropagation();
            onDelete(event.currentTarget.closest<HTMLElement>(".search-result-wrap"));
          }}
        >
          <Icon name="trash" size={20} />
        </button>
      ) : null}
    </div>
  );
});
