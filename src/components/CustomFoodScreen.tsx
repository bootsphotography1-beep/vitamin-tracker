import { useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { CustomFood } from "../lib/storage";
import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";

/** Nutrients offered on the label-entry form, in a stable order
 *  (the design shows a subset; all tracked nutrients may be entered). */
const LABEL_FIELDS: { id: NutrientId; placeholder: string }[] = [
  { id: "energy", placeholder: "kcal" },
  { id: "protein", placeholder: "g" },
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
export function CustomFoodScreen() {
  const { state, dispatch } = useAppState();
  const draft = state.customDraft ?? { name: "", servingGrams: "", values: {} };
  const [errors, setErrors] = useState<{ name?: string; serving?: string }>({});

  const setValue = (id: NutrientId, value: string) => {
    const values = { ...draft.values };
    if (value === "") delete values[id];
    else values[id] = value;
    dispatch({ type: "setCustomDraft", draft: { ...draft, values } });
  };

  const save = () => {
    const errs: typeof errors = {};
    const name = draft.name.trim();
    const serving = Number(draft.servingGrams);
    if (!name) errs.name = "Give this food a name.";
    if (!draft.servingGrams.trim() || !Number.isFinite(serving) || serving <= 0) {
      errs.serving = "Enter an amount greater than 0.";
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
      servingGrams: serving,
      servingLabel: "1 serving",
      perServing,
      createdAt: Date.now(),
    };
    dispatch({ type: "saveCustomFood", food });
  };

  return (
    <>
      <div className="screen-head">
        <p className="heading">Create a food</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "closeCustom" })}>
          Cancel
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
        <InputField label="Unit" value="g" readOnly disabled />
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
        Units: kcal for energy, g for protein and fiber, mg for calcium/iron/magnesium/vitamin C, mcg for vitamin D, B12 and folate.
      </p>

      <Button onClick={save}>Save custom food</Button>
      <p className="micro-note">Nutrition label · entered by you</p>
    </>
  );
}

// NUTRIENTS is imported to keep the nutrient list canonical in one place.
void NUTRIENTS;
