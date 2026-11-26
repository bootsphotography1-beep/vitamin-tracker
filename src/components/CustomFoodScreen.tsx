import { useState } from "react";
import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { CustomFood } from "../lib/storage";
import { Button } from "./ui/Button";
import { FieldIcon } from "./ui/FieldIcon";
import { InputField } from "./ui/InputField";
import { MikeSelect } from "./ui/MikeSelect";
import { CUSTOM_FOOD_UNITS } from "../lib/portionUnits";

/** Nutrients offered on the label-entry form, in a stable order. */
const LABEL_FIELDS: { id: keyof CustomFood["perServing"]; placeholder: string }[] = [
  { id: "energy", placeholder: "kcal" },
  { id: "protein", placeholder: "g" },
  { id: "carbohydrates", placeholder: "g" },
  { id: "totalFat", placeholder: "g" },
  { id: "fiber", placeholder: "g" },
  { id: "calcium", placeholder: "mg" },
  { id: "iron", placeholder: "mg" },
  { id: "magnesium", placeholder: "mg" },
  { id: "vitaminC", placeholder: "mg" },
  { id: "vitaminD", placeholder: "mcg" },
  { id: "vitaminB12", placeholder: "mcg" },
  { id: "folateDfe", placeholder: "mcg DFE" },
];

/** Custom food label entry (design: 05 · Custom food / label entry).
 *  Blank values are stored as null — unknown — never as zero. */
export function CustomFoodScreen({
  fromFirstMeal = false,
  onSignIn,
}: {
  fromFirstMeal?: boolean;
  onSignIn?: () => void;
} = {}) {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const draft = state.customDraft ?? { name: "", servingGrams: "", servingUnitId: "g", values: {} };
  const servingUnitId = draft.servingUnitId ?? "g";
  const [errors, setErrors] = useState<{ name?: string; serving?: string }>({});
  const selectedUnit = CUSTOM_FOOD_UNITS.find((u) => u.id === servingUnitId) ?? CUSTOM_FOOD_UNITS[0];

  const setServingUnitId = (nextUnitId: string) => {
    dispatch({ type: "setCustomDraft", draft: { ...draft, servingUnitId: nextUnitId } });
  };

  const setValue = (id: NutrientId, value: string) => {
    const values = { ...draft.values };
    if (value === "") delete values[id];
    else values[id] = value;
    dispatch({ type: "setCustomDraft", draft: { ...draft, values } });
  };

  const save = () => {
    const errs: typeof errors = {};
    const name = draft.name.trim();
    const servingInput = Number(draft.servingGrams);
    const servingGrams = Number.isFinite(servingInput) && servingInput > 0
      ? Math.round(servingInput * selectedUnit.gramsPerUnit * 100) / 100
      : 0;
    if (!name) errs.name = "Give this food a name.";
    if (!draft.servingGrams.trim() || !Number.isFinite(servingInput) || servingInput <= 0) {
      errs.serving = "Enter an amount greater than 0.";
    } else if (servingGrams <= 0) {
      errs.serving = "Enter an amount of at least 0.01 g.";
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    // Blank stays unknown: only parse what the user actually typed.
    const perServing: CustomFood["perServing"] = {};
    for (const { id } of LABEL_FIELDS) {
      const raw = draft.values[id];
      if (raw == null || raw.trim() === "") continue;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 0) continue;
      perServing[id] = v;
    }

    const food: CustomFood = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      servingGrams,
      servingLabel: servingUnitId === "g" ? "1 serving" : `${servingInput} ${selectedUnit.shortLabel}`,
      perServing,
      createdAt: Date.now(),
    };
    dispatch({ type: "saveCustomFood", food, fromFirstMeal });
  };

  // Creating a custom food needs an account. There is one honest way forward:
  // create one or sign in. On-device accounts work in unconfigured builds too.
  if (auth.status !== "authenticated") {
    return (
      <section className="card info-card" data-testid="custom-food-auth-gate">
        <div className="screen-head">
          <h1 className="heading" tabIndex={-1}>Sign up to create custom foods</h1>
          <button
            type="button"
            className="mike-close-btn"
            aria-label="Close"
            onClick={() => dispatch({ type: "closeCustom" })}
          >
            <FieldIcon name="close" size={18} />
          </button>
        </div>
        <p className="card-body">
          Create an account to save your own custom nutrition labels.
        </p>
        <p className="card-body">Your food labels are stored on this device.</p>
        <Button
          data-testid="custom-food-go-signup"
          onClick={() => {
            if (onSignIn) {
              onSignIn();
              return;
            }
            dispatch({ type: "closeCustom" });
            dispatch({ type: "navigate", view: "signin" });
          }}
        >
          Sign up or sign in
        </Button>
      </section>
    );
  }

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Create a food</h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={() => dispatch({ type: "closeCustom" })}
        >
          <FieldIcon name="close" size={18} />
        </button>
      </div>
      <p className="screen-sub">Use the nutrition label.</p>

      <InputField
        label="Food name"
        placeholder="My fortified oat drink"
        value={draft.name}
        error={errors.name ?? null}
        onChange={(e) => dispatch({ type: "setCustomDraft", draft: { ...draft, name: e.target.value } })}
        autoComplete="off"
      />

      <div className="amount-grid">
        <InputField
          label="Serving amount"
          inputMode="decimal"
          placeholder="240"
          value={draft.servingGrams}
          error={errors.serving ?? null}
          onChange={(e) => dispatch({ type: "setCustomDraft", draft: { ...draft, servingGrams: e.target.value } })}
          autoComplete="off"
        />
        <div className="field">
          <label className="field-label" htmlFor="custom-serving-unit">
            Unit
          </label>
          <MikeSelect
            id="custom-serving-unit"
            ariaLabel="Serving unit"
            value={servingUnitId}
            options={CUSTOM_FOOD_UNITS.map((u) => ({ value: u.id, label: u.label }))}
            onChange={setServingUnitId}
          />
        </div>
      </div>

      <div className="card custom-values-card">
        <p className="kicker kicker-tight">PER SERVING</p>
        {LABEL_FIELDS.map(({ id, placeholder }) => {
          const n = NUTRIENT_MAP[id];
          return (
            <div key={id} className="custom-row">
              <p className="custom-label">{n.label}</p>
              <label className="sr-only" htmlFor={`custom-${id}`}>
                {n.label} per serving ({n.unit})
              </label>
              <input
                id={`custom-${id}`}
                className="custom-value"
                inputMode="decimal"
                placeholder="—"
                value={draft.values[id] ?? ""}
                onChange={(e) => setValue(id, e.target.value)}
                autoComplete="off"
                data-hint-unit={placeholder}
              />
            </div>
          );
        })}
      </div>
      <p className="card-body muted-note">
        Leave unlisted nutrients blank. Blank means unknown, rather than zero.
      </p>
      <p className="micro-note">
        Energy uses kcal. Protein, carbs, fat, and fiber use grams. Folate uses mcg DFE.
      </p>

      <Button onClick={save}>Save custom food</Button>
      <p className="micro-note">Nutrition label · entered by you</p>
    </>
  );
}
