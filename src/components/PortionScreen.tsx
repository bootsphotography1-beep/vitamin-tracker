import { useMemo, useState } from "react";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { scaleFood, type MealSlot } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import { NUTRIENT_MAP } from "../data/nutrients";
import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";
import type { DiaryEntry } from "../lib/storage";
import type { DraftRowSnapshot, ServingBasis } from "../lib/firstMeal";
import type { Food } from "../data/foodTypes";

const MEAL_OPTIONS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snacks", label: "Snacks" },
];

/** Nutrients shown in the live "FOR YOUR PORTION" panel (design order). */
const PANEL_ORDER = ["energy", "protein", "fiber", "calcium", "iron", "magnesium"] as const;

/** The draft destination of the portion editor.
 *
 *  The same portion surface — grams or servings, the same live nutrient
 *  panel — but the confirmed amount goes into the first-meal DRAFT instead
 *  of the diary. */
export interface PortionDraftProps {
  food: Food;
  meal: MealSlot;
  /** Preserve the confirmed amount and basis when editing a draft food. */
  portion?: { amount: number; basis: ServingBasis };
  onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => void;
  onCancel: () => void;
}

/** Portion editor (design: Food / portion editor). Portions scale
 *  nutrient amounts; unknown values stay unknown while scaling. */
export function PortionScreen({ draft }: { draft?: PortionDraftProps } = {}) {
  const { state, dispatch } = useAppState();
  const target = draft ? { foodId: draft.food.id, meal: draft.meal } : state.portion;
  const getFood = useFoodResolver(state.customFoods);
  const food = draft ? draft.food : target ? getFood(target.foodId) : undefined;

  const existing = useMemo<DiaryEntry | null>(
    () => (target?.entryId ? state.diary.find((e) => e.id === target.entryId) ?? null : null),
    [target, state.diary],
  );

  const startingBasis = draft?.portion?.basis;
  const startingGrams = existing?.grams ?? target?.presetGrams ?? food?.servings[0]?.grams ?? 100;
  const [mode, setMode] = useState<"grams" | "servings">(startingBasis?.kind === "serving" ? "servings" : "grams");
  const [amount, setAmount] = useState(() =>
    String(draft?.portion?.amount ?? startingGrams),
  );
  const [grams, setGrams] = useState(() =>
    draft?.portion ? draft.portion.amount * (startingBasis?.kind === "serving" ? startingBasis.grams : 1) : startingGrams,
  );
  const [servingLabel, setServingLabel] = useState(() => startingBasis?.kind === "serving" ? startingBasis.label : food?.servings[0]?.label ?? "");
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
    if (draft) {
      // The draft destination: the confirmed portion, never a diary entry.
      const basis: ServingBasis =
        mode === "servings"
          ? { kind: "serving", label: selectedServing?.label ?? servingLabel, grams: selectedServing?.grams ?? grams }
          : { kind: "grams" };
      draft.onDone({
        amount: mode === "servings" ? Number(amount) : grams,
        basis,
        food: {
          foodId: food.id,
          name: food.name,
          qualifier: food.qualifier,
          per100g: { ...food.per100g },
        },
      });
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
        <button type="button" className="text-link" onClick={() => (draft ? draft.onCancel() : dispatch({ type: "closePortion" }))}>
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

      {draft ? null : (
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
      )}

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
              <p className="portion-value">
                {v == null ? "—" : `${formatNumber(v, n.unit)} ${n.unit}`}
              </p>
            </div>
          );
        })}
      </div>
      <p className="card-body muted-note">
        Portions scale nutrient amounts. Values that are not reported stay unknown.
      </p>

      <Button className="btn-dominant" onClick={save}>
        {draft?.portion ? "Update portion" : `Add to ${labelMeal(meal).toLowerCase()}`}
      </Button>

      {existing && !draft ? (
        <Button variant="secondary" onClick={() => dispatch({ type: "removeEntry", entryId: existing.id })}>
          Remove entry
        </Button>
      ) : null}
      {draft ? (
        <p className="micro-note">This food joins the meal you are building. Nothing is logged until you save it.</p>
      ) : (
        <p className="micro-note">Editing an entry? Save changes updates this day only.</p>
      )}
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
