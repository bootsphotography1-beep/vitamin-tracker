import { useId, type Ref } from "react";
import "../../styles/today-halo.css";
import type { NutrientId } from "../../data/nutrients";
import { msg, useT } from "../../i18n";
import { formatNumber } from "../../lib/format";
import { foodNameParts } from "../../lib/foodTitle";
import type { DiaryEntry } from "../../lib/storage";
import { FoodNameText, wholeGrams } from "../MacroColumns";
import { OrbitRing, macroArcs } from "../orbit/OrbitRing";
import { FavouriteStar } from "../ui/FoodRowIcon";
import { FoodTile } from "../v7/FoodTile";
import { scanPhoto } from "../scan/scanLanding";

/** `initial` is the one-letter key in front of the grams; each language uses its own (German K for Kohlenhydrate). */
const MACROS = [
  { id: "protein", key: "protein", label: msg("Protein"), initial: msg.ctx("macro initial", "P"), kcalPerGram: 4 },
  { id: "carbohydrates", key: "carbs", label: msg("Carbs"), initial: msg.ctx("macro initial", "C"), kcalPerGram: 4 },
  { id: "totalFat", key: "fat", label: msg("Fat"), initial: msg.ctx("macro initial", "F"), kcalPerGram: 9 },
] as const;

const RING_GAP = 0.025;
/** The smallest arc a macro that is there may have: a narrower one reads as a scratch on the ring. */
const MIN_ARC = 0.03;

/** The ring around a logged food: its protein, carbs and fat as shares of the calories they carry, as in food search.
 *  A macro that reads "0 g" draws nothing; one that is there but tiny keeps an arc wide enough to see. */
export function haloArcs(protein: number | null, carbs: number | null, fat: number | null) {
  const kcal = [protein, carbs, fat].map((g, i) => (g != null && Math.round(g) > 0 ? g * MACROS[i]!.kcalPerGram : 0));
  const least = kcal.reduce((sum, n) => sum + n, 0) * (RING_GAP + MIN_ARC);
  const [p, c, f] = kcal.map((n, i) => (n > 0 ? Math.max(n, least) / MACROS[i]!.kcalPerGram : 0));
  return macroArcs(p, c, f, RING_GAP);
}

type MacroSums = Partial<Record<NutrientId, number | null>>;

/** Protein, carbs and fat in whole grams, each in its colour behind its one-letter key. */
function MacroGrams({ grams, id }: { grams: MacroSums; id?: string }) {
  const t = useT();
  return (
    <span className="halo-macros" id={id}>
      {MACROS.map((m) => (
        <span key={m.key} className={`is-${m.key}`}>
          <span aria-hidden="true">{t(m.initial)} </span>
          <span className="sr-only">{t(m.label)} </span>
          <span className="halo-grams">{wholeGrams(grams[m.id])}</span>
        </span>
      ))}
    </span>
  );
}

/** The whole meal at a glance, under its name (Fin, 2026-12-22): protein, carbs and fat of all its foods, then how many
 *  nutrients the meal brings to target. */
export function MealTotalsLine({ meal, grams, micros }: { meal: string; grams: MacroSums; micros: number }) {
  const t = useT();
  return (
    <div className="halo-meal-totals" data-testid={`meal-macros-${meal}`}>
      <MacroGrams grams={grams} />
      {micros > 0 ? <span className="mike-meal-sub" data-testid={`meal-sub-${meal}`}>{t("+{count} micros", { count: micros })}</span> : null}
    </div>
  );
}

/** A logged food on Today (Fin's pick "V3 Halo", 2026-12-22): the macro ring goes around the food's own icon, the
 *  calories sit at the right, and the grams keep their colours under the name. The star is beside the row button, never
 *  inside it, so starring a food does not open it. */
export function HaloFoodRow({
  entry, label, amount, kcal, per100g, micros, agent, customMeal, source, tabHidden, rowRef, onOpen,
}: {
  entry: DiaryEntry;
  /** The row's accessible name: the food, when it was logged and how much. */
  label: string;
  /** What was logged, in the unit it was logged in ("6 oz"), or "Custom meal". */
  amount: string;
  kcal: number | null;
  per100g: Partial<Record<NutrientId, number | null>> | null | undefined;
  /** Nutrients this food alone brings to target. */
  micros: number;
  /** The AI agent that logged it, if one did. */
  agent: string | null;
  customMeal: boolean;
  /** Where the numbers come from, for VoiceOver. */
  source: string | null;
  tabHidden?: boolean;
  rowRef?: Ref<HTMLButtonElement>;
  onOpen: () => void;
}) {
  const t = useT();
  const id = useId();
  const photo = scanPhoto(entry.id);
  const gramsOf = (macro: NutrientId) => {
    const per = per100g?.[macro];
    return typeof per === "number" ? (per * entry.grams) / 100 : null;
  };
  const [protein, carbohydrates, totalFat] = MACROS.map((m) => gramsOf(m.id)) as [number | null, number | null, number | null];
  return (
    <div className="mike-food-row-wrap halo-wrap">
      <button
        type="button"
        className="mike-food-row halo-row"
        tabIndex={tabHidden ? -1 : undefined}
        aria-label={label}
        aria-describedby={`${id}-kcal ${id}-macros`}
        ref={rowRef}
        onClick={onOpen}
      >
        <OrbitRing
          size={56}
          className="halo-ring"
          rings={[{ width: 4, track: true, arcs: haloArcs(protein, carbohydrates, totalFat) }]}
        >
          {photo ? <img width={42} height={42} className="scan-meal-thumb" src={photo} alt="" /> :
            <FoodTile className="mike-food-thumb" id={entry.foodId} name={entry.name} size={42} radius={21} customMeal={customMeal} />}
        </OrbitRing>
        <span className="halo-text">
          <span className="mike-food-name">
            <FoodNameText {...foodNameParts({ name: entry.name, qualifier: entry.qualifier, custom: customMeal })} />
          </span>
          <span className="mike-food-notes">
            <span data-testid={`diary-amount-${entry.id}`}>{amount}</span>
            {agent ? <span className="mike-food-agent-tag" data-testid={`diary-agent-tag-${entry.id}`}>{t("via {agent}", { agent })}</span> : null}
            {micros > 0 ? <span className="mike-food-micros halo-pill">{t("+{count} micros", { count: micros })}</span> : null}
          </span>
        </span>
        <MacroGrams grams={{ protein, carbohydrates, totalFat }} id={`${id}-macros`} />
        <span className="halo-kcal" id={`${id}-kcal`}>
          <span className="halo-kcal-value">{kcal == null ? "—" : formatNumber(kcal, "kcal")}</span>{" "}
          <span className="halo-kcal-unit">kcal</span>
        </span>
        {source ? <span className="sr-only">{source}</span> : null}
      </button>
      <FavouriteStar className="halo-star" foodId={entry.foodId} name={entry.name} qualifier={entry.qualifier} />
    </div>
  );
}
