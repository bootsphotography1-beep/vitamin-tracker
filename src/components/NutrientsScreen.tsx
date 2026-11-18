import { useMemo, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { computeTotals, scaleFood, percentOfDailyValue, type NutrientTotal } from "../lib/nutrition";
import { DV_SOURCE, NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { addDays, formatShort, isFuture, relativeLabel } from "../lib/dates";
import { Button } from "./ui/Button";
import { NutrientCard } from "./ui/NutrientCard";
import { ThemedIcon } from "./ui/ThemedIcon";
import { formatNumber } from "../lib/format";
import type { DiaryEntryLike } from "../lib/nutrition";

type Category = "highlighted" | "vitamins" | "minerals";

const CATEGORIES: { id: Category; label: string }[] = [
  { id: "highlighted", label: "Highlighted" },
  { id: "vitamins", label: "Vitamins" },
  { id: "minerals", label: "Minerals" },
];

/** Daily nutrient detail (design: 06 · Nutrients / daily detail),
 *  plus the per-food contributors list behind "See foods that contribute". */
export function NutrientsScreen() {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const [category, setCategory] = useState<Category>("highlighted");
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((e) => e.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);

  if (state.contributors) {
    return <Contributors nutrientId={state.contributors as NutrientId} date={date} totals={totals.totals} entries={entries} getFood={getFood} />;
  }

  // First known, lowest-coverage nutrient for the contribute button.
  const lowest = lowestCoverage(entries, getFood);

  return (
    <>
      <div className="date-row">
        <button type="button" className="date-arrow" aria-label="Previous day" onClick={() => dispatch({ type: "setDate", date: addDays(date, -1) })}>
          <ThemedIcon
            light="/design-assets/v4/e509f.svg"
            dark="/design-assets/v4/d7c92.svg"
            width={20}
            height={20}
            style={{ transform: "rotate(180deg)" }}
          />
        </button>
        <div className="date-button">
          <p className="date-title">
            {relativeLabel(date)} · {formatShort(date)}
          </p>
          {state.demo && <p className="date-sub">Sample diary</p>}
        </div>
        <button
          type="button"
          className="date-arrow"
          aria-label="Next day"
          disabled={isFuture(date)}
          onClick={() => dispatch({ type: "setDate", date: addDays(date, 1) })}
        >
          <ThemedIcon
            light="/design-assets/v4/eff3b.svg"
            dark="/design-assets/v4/1b921.svg"
            width={20}
            height={20}
          />
        </button>
      </div>

      <div className="screen-head">
        <p className="heading">Your nutrients</p>
      </div>
      <p className="screen-sub">From today’s logged foods.</p>

      <div className="chip-row" role="tablist" aria-label="Nutrient categories">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={category === c.id}
            className={`chip${category === c.id ? " chip-selected" : ""}`}
            onClick={() => setCategory(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {NUTRIENTS.filter((n) => n.category === category).map((n) => (
        <button
          key={n.id}
          type="button"
          className="nutrient-row-button"
          aria-label={`${n.label}: see foods that contribute`}
          onClick={() => dispatch({ type: "openContributors", nutrientId: n.id })}
        >
          <NutrientCard total={totals.totals[n.id]} />
        </button>
      ))}

      <section className="card info-card info-card-soft">
        <p className="strong">A reference, not a diagnosis</p>
        <p className="card-body">
          These are general FDA Daily Values. Individual needs vary, and your diary may be incomplete.
        </p>
      </section>

      <Button onClick={() => dispatch({ type: "openContributors", nutrientId: lowest ?? "calcium" })}>
        See foods that contribute
      </Button>
      <p className="micro-note">{DV_SOURCE.citation}</p>
    </>
  );
}

function lowestCoverage(
  entries: DiaryEntryLike[],
  getFood: (id: string) => import("../data/foodTypes").Food | undefined,
): NutrientId | null {
  const totals = computeTotals(entries, getFood);
  let best: { id: NutrientId; pct: number } | null = null;
  for (const n of NUTRIENTS) {
    const pct = percentOfDailyValue(totals.totals[n.id]);
    if (pct == null) continue;
    if (!best || pct < best.pct) best = { id: n.id, pct };
  }
  return best?.id ?? null;
}

function Contributors({
  nutrientId,
  date,
  totals,
  entries,
  getFood,
}: {
  nutrientId: NutrientId;
  date: string;
  totals: Record<NutrientId, NutrientTotal>;
  entries: { id: string; name: string; foodId: string; grams: number }[];
  getFood: (id: string) => import("../data/foodTypes").Food | undefined;
}) {
  const { dispatch } = useAppState();
  const n = NUTRIENT_MAP[nutrientId];

  const rows = useMemo(() => {
    const out = entries
      .map((e) => {
        const food = getFood(e.foodId);
        const v = food ? scaleFood(food, e.grams)[nutrientId] : null;
        return { name: e.name, grams: e.grams, value: v };
      })
      .filter((r) => r.value != null && r.value > 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    return out;
  }, [entries, getFood, nutrientId]);

  const total = totals[nutrientId];

  return (
    <>
      <div className="screen-head">
        <p className="heading">Foods that contribute</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "closeContributors" })}>
          Back
        </button>
      </div>
      <p className="screen-sub">{n.label}, from {formatShort(date)}’s logged foods.</p>

      <div className="card portion-nutrition">
        <div className="portion-row">
          <p className="portion-label">DAY TOTAL</p>
          <p className="portion-value">
            {total.sum == null
              ? "Incomplete data"
              : total.complete
                ? `${formatNumber(total.sum, n.unit)} ${n.unit}`
                : `${formatNumber(total.sum, n.unit)} ${n.unit} · Partial data`}
          </p>
        </div>
        {rows.map((r, i) => (
          <div key={`${r.name}-${i}`} className="portion-row">
            <p className="portion-label">
              {r.name} <span className="portion-sub">· {Math.round(r.grams * 10) / 10} g</span>
            </p>
            <p className="portion-value">
              {r.value == null ? "—" : `${formatNumber(r.value, n.unit)} ${n.unit}`}
            </p>
          </div>
        ))}
      </div>
      {rows.length === 0 && (
        <section className="card info-card">
          <p className="strong">No known contributions yet</p>
          <p className="card-body">
            Nothing logged today reports this nutrient, so there is nothing to compare.
          </p>
        </section>
      )}
      <p className="micro-note">General reference only. Individual needs vary.</p>
    </>
  );
}
