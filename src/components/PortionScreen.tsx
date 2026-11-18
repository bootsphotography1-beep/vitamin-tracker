import { useMemo, useState } from "react";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { scaleFood, type MealSlot } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import { NUTRIENT_MAP } from "../data/nutrients";
import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";
import type { DiaryEntry } from "../lib/storage";

const MEAL_OPTIONS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snacks", label: "Snacks" },
];

/** Nutrients shown in the live "FOR YOUR PORTION" panel (design order). */
const PANEL_ORDER = ["energy", "protein", "fiber", "calcium", "iron", "magnesium"] as const;

/** Portion editor (design: 04 · Food / portion editor). Portions scale
 *  nutrient amounts; unknown values stay unknown while scaling. */
export function PortionScreen() {
  const { state, dispatch } = useAppState();
  const target = state.portion;
  const getFood = useFoodResolver(state.customFoods);
  const food = target ? getFood(target.foodId) : undefined;

  const existing = useMemo<DiaryEntry | null>(
    () => (target?.entryId ? state.diary.find((e) => e.id === target.entryId) ?? null : null),
    [target, state.diary],
  );

  const [mode, setMode] = useState<"grams" | "servings">("grams");
  const [amount, setAmount] = useState(() => String(existing?.grams ?? target?.presetGrams ?? food?.servings[0]?.grams ?? 100));
  const [grams, setGrams] = useState(() => existing?.grams ?? target?.presetGrams ?? food?.servings[0]?.grams ?? 100);
  const [servingLabel, setServingLabel] = useState(() => food?.servings[0]?.label ?? "");
  const [meal, setMeal] = useState<MealSlot>(target?.meal ?? "breakfast");
  const [error, setError] = useState<string | null>(null);

  if (!target || !food) {
    return (
      <>
        <div className="screen-head">
          <p className="heading">Not found</p>
          <button type="button" className="text-link" onClick={() => dispatch({ type: "closePortion" })}>
            Close
          </button>
        </div>
        <p className="screen-sub">This food is no longer available.</p>
      </>
    );
  }

  const selectedServing = food.servings.find((s) => s.label === servingLabel) ?? food.servings[0];

  const recomputeGrams = (raw: string, m: "grams" | "servings", sv: { grams: number } | undefined) => {
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(n) || n <= 0) return NaN;
    if (m === "servings") return n * (sv?.grams ?? 0);
    return n;
  };

  const onAmount = (raw: string) => {
    setAmount(raw);
    const g = recomputeGrams(raw, mode, selectedServing);
    if (!Number.isFinite(g) || g <= 0) {
      setGrams(NaN);
      setError("Enter an amount greater than 0.");
      return;
    }
    setGrams(g);
    setError(null);
  };

  const onMode = (m: "grams" | "servings") => {
    setMode(m);
    // Reset amount to a sensible default for the new mode.
    if (m === "servings") {
      setAmount("1");
    } else {
      setAmount(String(selectedServing?.grams ?? 100));
    }
    const g = recomputeGrams(m === "servings" ? "1" : String(selectedServing?.grams ?? 100), m, selectedServing);
    setGrams(g);
    setError(null);
  };

  const onServing = (label: string) => {
    setServingLabel(label);
    const sv = food.servings.find((s) => s.label === label);
    const g = recomputeGrams(amount, mode, sv);
    if (!Number.isFinite(g) || g <= 0) {
      setGrams(NaN);
      setError("Enter an amount greater than 0.");
      return;
    }
    setGrams(g);
    setError(null);
  };

  // Direct call (cheap) — must stay un-memoized because of the early return above.
  const scaled = scaleFood(food, grams);

  const save = () => {
    if (!Number.isFinite(grams) || grams <= 0) {
      setError("Enter an amount greater than 0.");
      return;
    }
    const entry: DiaryEntry = {
      id: existing?.id ?? `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      date: state.selectedDate,
      foodId: food.id,
      grams,
      name: food.name,
      qualifier: food.qualifier,
      meal,
      addedAt: existing?.addedAt ?? Date.now(),
    };
    dispatch({ type: "saveEntry", entry });
  };

  const servingOptions = [
    ...food.servings.map((s) => s.label),
    ...(food.servings.some((s) => s.grams === grams) ? [] : [`${Math.round(grams * 10) / 10} g`]),
  ];

  return (
    <>
      <div className="screen-head">
        <p className="heading">{food.name}</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "closePortion" })}>
          Close
        </button>
      </div>
      <p className="screen-sub">
        {food.qualifier ? `${food.qualifier} · ` : ""}
        {food.source === "usda" ? "USDA FoodData Central" : "Nutrition label · entered by you"}
      </p>

      <p className="heading heading-tight">How much did you have?</p>

      <div className="chip-row" role="group" aria-label="Quantity mode">
        <button
          type="button"
          className={`chip${mode === "grams" ? " chip-selected" : ""}`}
          onClick={() => onMode("grams")}
        >
          Grams
        </button>
        <button
          type="button"
          className={`chip${mode === "servings" ? " chip-selected" : ""}`}
          onClick={() => onMode("servings")}
        >
          Servings
        </button>
      </div>

      <div className="amount-grid">
        <InputField
          label={mode === "grams" ? "Amount (g)" : "Servings"}
          inputMode="decimal"
          value={amount}
          error={error}
          onChange={(e) => onAmount(e.target.value)}
          autoComplete="off"
        />
        <div className="field">
          <label className="field-label" htmlFor="portion-serving">
            Serving
          </label>
          <select
            id="portion-serving"
            className="field-input field-select"
            value={servingLabel || currentServingLabel(food.servings, grams)}
            onChange={(e) => onServing(e.target.value)}
          >
            {servingOptions.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="portion-meal">
          Meal
        </label>
        <select
          id="portion-meal"
          className="field-input field-select"
          value={meal}
          onChange={(e) => setMeal(e.target.value as MealSlot)}
        >
          {MEAL_OPTIONS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <div className="card portion-nutrition">
        <div className="portion-row">
          <p className="portion-label">FOR YOUR PORTION</p>
          <p className="portion-value">
            {Number.isFinite(grams)
              ? mode === "servings"
                ? `${amount} × ${selectedServing?.grams ?? 0} g = ${Math.round(grams * 10) / 10} g`
                : `${Math.round(grams * 10) / 10} g`
              : "—"}
          </p>
        </div>
        {PANEL_ORDER.map((id) => {
          const n = NUTRIENT_MAP[id];
          const v = scaled[id];
          return (
            <div key={id} className="portion-row">
              <p className="portion-label">{n.label}</p>
              <p className="portion-value">{v == null ? "—" : `${formatNumber(v, n.unit)} ${n.unit}`}</p>
            </div>
          );
        })}
      </div>
      <p className="card-body muted-note">
        Portions scale nutrient amounts. Values that are not reported stay unknown.
      </p>

      <Button className="btn-dominant" onClick={save}>
        Add to {labelMeal(meal).toLowerCase()}
      </Button>

      {existing && (
        <Button variant="secondary" onClick={() => dispatch({ type: "removeEntry", entryId: existing.id })}>
          Remove entry
        </Button>
      )}
      <p className="micro-note">Editing an entry? Save changes updates this day only.</p>
    </>
  );
}

function currentServingLabel(
  servings: { label: string; grams: number }[],
  grams: number,
): string {
  const match = servings.find((s) => s.grams === grams);
  if (match) return match.label;
  return Number.isFinite(grams) ? `${Math.round(grams * 10) / 10} g` : "";
}
