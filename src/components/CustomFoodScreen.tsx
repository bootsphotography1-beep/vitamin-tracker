import { useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { submitBarcodeLabel } from "../lib/labelOcr";
import type { CustomFood } from "../lib/storage";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { InputField } from "./ui/InputField";
import { MikeSelect } from "./ui/MikeSelect";
import { CUSTOM_FOOD_UNITS } from "../lib/portionUnits";
import { customToFood } from "../lib/foods";
import { energyProblem, energyProblemMessage } from "../lib/nutritionPlausibility";
import { DiscardConfirmDialog } from "./FoodLogDraft";
import { CREATE_NOTE, OPT_OUT_LABEL } from "../lib/foodVerification/status";
import { readFoodVerifyEnabled } from "../lib/foodVerification/config";
import "../styles/verification-chip.css";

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
  { id: "potassium", placeholder: "mg" },
  { id: "sodium", placeholder: "mg" },
  { id: "vitaminA", placeholder: "mcg" },
  { id: "vitaminC", placeholder: "mg" },
  { id: "vitaminD", placeholder: "mcg" },
  { id: "vitaminB12", placeholder: "mcg" },
  { id: "folateDfe", placeholder: "mcg DFE" },
];

/** True when the person has typed something into the form (a scanned barcode alone is not typing). */
export function customDraftHasTypedFields(draft: {
  name: string;
  brand?: string;
  servingGrams: string;
  values: Partial<Record<string, string>>;
}): boolean {
  return (
    draft.name.trim() !== "" ||
    (draft.brand ?? "").trim() !== "" ||
    draft.servingGrams.trim() !== "" ||
    Object.values(draft.values).some((value) => (value ?? "").trim() !== "")
  );
}

/** Custom food label entry (design: 05 · Custom food / label entry).
 *  Blank values are stored as null — unknown — never as zero. */
export function CustomFoodScreen({
  fromFirstMeal = false,
}: {
  fromFirstMeal?: boolean;
  onSignIn?: () => void;
} = {}) {
  const { state, dispatch } = useAppState();
  const draft = state.customDraft ?? { name: "", servingGrams: "", servingUnitId: "g", values: {} };
  const servingUnitId = draft.servingUnitId ?? "g";
  const [errors, setErrors] = useState<{ name?: string; serving?: string }>({});
  const [discardOpen, setDiscardOpen] = useState(false);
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
    // Blank stays unknown: only parse what the user actually typed.
    const perServing: CustomFood["perServing"] = {};
    for (const { id } of LABEL_FIELDS) {
      const raw = draft.values[id];
      if (raw == null || raw.trim() === "") continue;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 0) continue;
      perServing[id] = v;
    }
    // Block numbers that cannot be right (for example 165 kcal in a 1 g serving), instead of saving and logging them.
    if (servingGrams > 0 && Object.keys(errs).length === 0) {
      const per100g = customToFood({ id: "check", name, servingGrams, servingLabel: "", perServing, createdAt: 0 }).per100g;
      const problem = energyProblem(per100g);
      if (problem) errs.serving = energyProblemMessage(problem, per100g.energy ?? 0);
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const food: CustomFood = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      ...(draft.brand?.trim() ? { brand: draft.brand.trim() } : {}),
      ...(draft.gtinUpc?.trim() ? { gtinUpc: draft.gtinUpc.trim() } : {}),
      ...(draft.sourceLabelPhotoScanned ? { sourceLabelPhotoScanned: true } : {}),
      // Typed foods only: the barcode flow has no opt-out (barcode foods are always checked).
      ...(!draft.gtinUpc && draft.shareOptOut === true ? { shareOptOut: true } : {}),
      servingGrams,
      servingLabel: servingUnitId === "g" ? "1 serving" : `${servingInput} ${selectedUnit.shortLabel}`,
      perServing,
      createdAt: Date.now(),
    };
    dispatch({ type: "saveCustomFood", food, fromFirstMeal });
    if (food.gtinUpc && draft.submitToDb !== false) {
      void submitBarcodeLabel(food, { warnings: draft.ocrWarnings });
    }
  };

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Create a food</h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={() => {
            // Leaving with nothing typed just leaves. Typed fields ask once: Keep editing or Discard.
            if (customDraftHasTypedFields(draft)) setDiscardOpen(true);
            else dispatch({ type: "closeCustom" });
          }}
        >
          <Icon name="close" size={20} />
        </button>
      </div>
      <p className="screen-sub">Use the nutrition label.</p>

      {draft.ocrWarnings && draft.ocrWarnings.length > 0 ? (
        <div className="mike-ocr-warnings-banner" role="status" data-testid="custom-food-ocr-warnings">
          {draft.ocrWarnings.map((warning, idx) => (
            <p key={idx}>{warning}</p>
          ))}
        </div>
      ) : null}

      {draft.gtinUpc ? (
        <div className="mike-custom-meta-bar">
          <span className="barcode-digits mike-barcode-pill" data-testid="custom-food-gtin">{draft.gtinUpc}</span>
        </div>
      ) : null}

      <InputField
        label="Food name"
        placeholder="My fortified oat drink"
        value={draft.name}
        error={errors.name ?? null}
        onChange={(e) => dispatch({ type: "setCustomDraft", draft: { ...draft, name: e.target.value } })}
        autoComplete="off"
      />

      {(draft.gtinUpc || draft.brand !== undefined) ? (
        <InputField
          label="Brand (optional)"
          placeholder="e.g. Trader Joe’s"
          value={draft.brand ?? ""}
          onChange={(e) => dispatch({ type: "setCustomDraft", draft: { ...draft, brand: e.target.value } })}
          autoComplete="off"
        />
      ) : null}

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
        <p className="kicker kicker-tight">Per serving</p>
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

      {readFoodVerifyEnabled() && !draft.gtinUpc ? (
        <>
          <p className="card-body muted-note mike-vcreate-note" data-testid="custom-food-verify-note">{CREATE_NOTE}</p>
          <button
            type="button"
            role="switch"
            aria-checked={draft.shareOptOut === true}
            className="settings-row mike-vcreate-switch"
            data-testid="custom-food-share-opt-out"
            onClick={() =>
              dispatch({
                type: "setCustomDraft",
                draft: { ...draft, shareOptOut: draft.shareOptOut !== true },
              })
            }
          >
            <span className="settings-row-copy">
              <strong>{OPT_OUT_LABEL}</strong>
            </span>
            <span className="settings-row-state" data-on={draft.shareOptOut === true ? "true" : undefined} aria-hidden="true">
              {draft.shareOptOut === true ? "On" : "Off"}
            </span>
          </button>
        </>
      ) : null}

      <Button onClick={save}>Save custom food</Button>
      <p className="micro-note">Saved on this device. Sign in anytime to sync.</p>

      <DiscardConfirmDialog
        open={discardOpen}
        title="Discard this food?"
        description={draft.name.trim() ? `The details for ${draft.name.trim()} have not been saved.` : "The details you entered have not been saved."}
        testId="custom-food-discard"
        onKeepEditing={() => setDiscardOpen(false)}
        onDiscard={() => {
          setDiscardOpen(false);
          dispatch({ type: "setCustomDraft", draft: null });
          dispatch({ type: "closeCustom" });
        }}
      />
    </>
  );
}
