import { useEffect, useRef, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { type NutrientId } from "../data/nutrients";
import { submitBarcodeLabel } from "../lib/labelOcr";
import type { CustomFood } from "../lib/storage";
import { Icon } from "./ui/Icon";
import { FoodRowIcon } from "./ui/FoodRowIcon";
import { MikeSelect } from "./ui/MikeSelect";
import { CUSTOM_FOOD_UNITS } from "../lib/portionUnits";
import { customToFood } from "../lib/foods";
import { energyProblem, energyProblemMessage } from "../lib/nutritionPlausibility";
import { CREATE_NOTE, OPT_OUT_LABEL } from "../lib/foodVerification/status";
import { readFoodVerifyEnabled } from "../lib/foodVerification/config";
import {
  MACRO_ROWS,
  MINERAL_ROWS,
  OTHER_ROWS,
  VITAMIN_ROWS,
  countFilled,
  errorSummary,
  formatAmount,
  liveNetCarbs,
  liveTotal,
  parsePerServing,
  servingGramsOf,
  servingUnitOf,
  validateForm,
  type FormErrorKey,
  type FormErrors,
  type FormRow,
} from "../lib/customFoodForm";
import "../styles/verification-chip.css";
import "../styles/custom-food-form.css";

/** Custom food form (Figma "Custom food form", Dec 12): every tracked nutrient, grouped, with collapsible vitamins and
 *  minerals. Blank values are not stored (unknown), never zero. */
export function CustomFoodScreen({
  fromFirstMeal = false,
}: {
  fromFirstMeal?: boolean;
  onSignIn?: () => void;
} = {}) {
  const { state, dispatch } = useAppState();
  const draft = state.customDraft ?? { name: "", servingGrams: "", servingUnitId: "g", values: {} };
  const servingUnitId = draft.servingUnitId ?? "g";
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [open, setOpen] = useState<{ vitamins: boolean; minerals: boolean }>({ vitamins: false, minerals: false });

  // A failed write leaves the form open: let the person try again.
  useEffect(() => {
    if (saving && state.storageError) {
      savingRef.current = false;
      setSaving(false);
    }
  }, [saving, state.storageError]);

  const update = (patch: Partial<NonNullable<typeof state.customDraft>>) =>
    dispatch({ type: "setCustomDraft", draft: { ...draft, ...patch } });
  const clearError = (...keys: FormErrorKey[]) =>
    setErrors((prev) => {
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });

  const setValue = (id: NutrientId, value: string) => {
    const values = { ...draft.values };
    if (value === "") delete values[id];
    else values[id] = value;
    update({ values });
    if (id === "saturatedFat" || id === "totalFat") clearError("saturatedFat");
  };

  const save = () => {
    if (savingRef.current) return;
    const errs = validateForm(draft);
    // Block numbers that cannot be right (for example 165 kcal in a 1 g serving), instead of saving and logging them.
    if (Object.keys(errs).length === 0) {
      const per100g = customToFood({
        id: "check",
        name: draft.name.trim(),
        servingGrams: servingGramsOf(draft),
        servingLabel: "",
        perServing: parsePerServing(draft.values),
        createdAt: 0,
      }).per100g;
      const problem = energyProblem(per100g);
      if (problem) errs.serving = energyProblemMessage(problem, per100g.energy ?? 0);
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const name = draft.name.trim();
    const servingInput = Number(draft.servingGrams);
    const selectedUnit = servingUnitOf(servingUnitId);
    const perServing = parsePerServing(draft.values);

    const food: CustomFood = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      ...(draft.brand?.trim() ? { brand: draft.brand.trim() } : {}),
      ...(draft.gtinUpc?.trim() ? { gtinUpc: draft.gtinUpc.trim() } : {}),
      ...(draft.sourceLabelPhotoScanned ? { sourceLabelPhotoScanned: true } : {}),
      // Typed foods only: the barcode flow has no opt-out (barcode foods are always checked).
      ...(!draft.gtinUpc && draft.shareOptOut === true ? { shareOptOut: true } : {}),
      servingGrams: servingGramsOf(draft),
      servingLabel: `${servingInput} ${selectedUnit.shortLabel}`,
      servingAmount: servingInput,
      servingUnitId,
      perServing,
      createdAt: Date.now(),
    };
    savingRef.current = true;
    setSaving(true);
    dispatch({ type: "saveCustomFood", food, fromFirstMeal });
    if (food.gtinUpc && draft.submitToDb !== false) {
      void submitBarcodeLabel(food, { warnings: draft.ocrWarnings });
    }
  };

  const errorCount = Object.keys(errors).length;
  const summary = errorSummary(errorCount);
  const total = liveTotal(draft.values);
  const netCarbs = liveNetCarbs(draft.values);
  const trimmedName = draft.name.trim();

  const renderRow = (r: FormRow) => {
    const inputId = `custom-${r.id}`;
    const errId = `${inputId}-error`;
    const err = r.id === "saturatedFat" ? errors.saturatedFat : undefined;
    return (
      <div key={r.id} className="cf-row-wrap" data-indent={r.indent ? "true" : undefined}>
        <div className="cf-row" data-indent={r.indent ? "true" : undefined}>
          <span className="cf-label">
            {r.dot ? <span className="cf-dot" data-dot={r.dot} aria-hidden="true" /> : null}
            <label htmlFor={inputId}>{r.label}</label>
            {r.derived ? <span className="cf-hint">auto</span> : null}
          </span>
          {r.derived ? (
            <output
              id={inputId}
              className="cf-value cf-value-readonly"
              aria-label={`${r.label} per serving (${r.unit})`}
              data-testid="custom-net-carbs"
            >
              {netCarbs === null ? "—" : formatAmount(netCarbs)}
            </output>
          ) : (
            <input
              id={inputId}
              className="cf-value"
              inputMode="decimal"
              placeholder="—"
              value={draft.values[r.id] ?? ""}
              onChange={(e) => setValue(r.id, e.target.value)}
              autoComplete="off"
              aria-label={`${r.label} per serving (${r.unit})`}
              aria-invalid={err ? true : undefined}
              aria-describedby={err ? errId : undefined}
            />
          )}
          <span className="cf-unit" aria-hidden="true">{r.unit}</span>
        </div>
        {err ? <p className="cf-error" id={errId}>{err}</p> : null}
      </div>
    );
  };

  const renderGroup = (key: "vitamins" | "minerals", title: string, rows: FormRow[]) => {
    const expanded = open[key];
    const bodyId = `custom-group-${key}`;
    return (
      <section className="cf-card cf-group" data-testid={`custom-group-${key}`}>
        <button
          type="button"
          className="cf-group-head"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setOpen((prev) => ({ ...prev, [key]: !prev[key] }))}
        >
          <span>
            <strong>{title}</strong>
            <span className="cf-group-count"> · {countFilled(rows, draft.values)} of {rows.length}</span>
          </span>
          <span className="cf-chevron" data-open={expanded ? "true" : undefined} aria-hidden="true">
            <Icon name="chevronDown" size={16} />
          </span>
        </button>
        {expanded ? <div id={bodyId} className="cf-group-body">{rows.map(renderRow)}</div> : null}
      </section>
    );
  };

  return (
    <div className="cf-screen">
      <div className="cf-head">
        <button
          type="button"
          className="mike-close-btn cf-close"
          aria-label="Close"
          onClick={() => {
            // No confirm prompt: leaving just goes back.
            dispatch({ type: "setCustomDraft", draft: null });
            dispatch({ type: "closeCustom" });
          }}
        >
          <Icon name="close" size={20} />
        </button>
        <h1 className="heading cf-title" tabIndex={-1}>Custom food</h1>
        <span className="cf-head-spacer" aria-hidden="true" />
      </div>

      <div className="cf-form" data-saving={saving ? "true" : undefined} aria-busy={saving || undefined}>
        <div className="cf-tile" data-testid="custom-food-tile">
          <FoodRowIcon name="" id="custom-new" size={52} className="cf-tile-icon" />
          <div className="cf-tile-copy">
            <p className="cf-tile-name" data-empty={trimmedName ? undefined : "true"}>{trimmedName || "Name your food"}</p>
            <p className="cf-tile-sub">Custom food · per serving</p>
          </div>
        </div>

        {summary ? <p className="cf-summary" role="alert" data-testid="custom-food-summary">{summary}</p> : null}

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

        <div className="cf-total" data-testid="custom-food-total" aria-label="Total per serving">
          <p className="cf-kcal">
            <span className="cf-kcal-num" data-testid="custom-food-total-kcal">{formatAmount(total.kcal)}</span>
            <span className="cf-kcal-unit"> kcal</span>
          </p>
          <p className="cf-macros">
            <span><span className="cf-dot" data-dot="protein" aria-hidden="true" />{formatAmount(total.protein)} g<span className="sr-only"> protein</span></span>
            <span><span className="cf-dot" data-dot="carbs" aria-hidden="true" />{formatAmount(total.carbs)} g<span className="sr-only"> carbs</span></span>
            <span><span className="cf-dot" data-dot="fat" aria-hidden="true" />{formatAmount(total.fat)} g<span className="sr-only"> fat</span></span>
          </p>
        </div>

        <h2 className="cf-section">Basics</h2>
        <section className="cf-card">
          <div className="cf-row-wrap">
            <div className="cf-row">
              <span className="cf-label"><label htmlFor="custom-name">Name</label></span>
              <input
                id="custom-name"
                className="cf-value cf-value-text"
                placeholder="Required"
                value={draft.name}
                onChange={(e) => {
                  update({ name: e.target.value });
                  clearError("name");
                }}
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "custom-name-error" : undefined}
              />
            </div>
            {errors.name ? <p className="cf-error" id="custom-name-error">{errors.name}</p> : null}
          </div>
          <div className="cf-row-wrap">
            <div className="cf-row">
              <span className="cf-label"><label htmlFor="custom-brand">Brand</label></span>
              <input
                id="custom-brand"
                className="cf-value cf-value-text"
                placeholder="Optional"
                value={draft.brand ?? ""}
                onChange={(e) => update({ brand: e.target.value })}
                autoComplete="off"
              />
            </div>
          </div>
          <div className="cf-row-wrap">
            <div className="cf-row" data-serving="true">
              <span className="cf-label"><label htmlFor="custom-serving">Amount</label></span>
              <input
                id="custom-serving"
                className="cf-value"
                inputMode="decimal"
                placeholder="—"
                value={draft.servingGrams}
                onChange={(e) => {
                  update({ servingGrams: e.target.value });
                  clearError("serving");
                }}
                autoComplete="off"
                aria-label="Serving amount"
                aria-invalid={errors.serving ? true : undefined}
                aria-describedby={errors.serving ? "custom-serving-error" : undefined}
              />
              <span className="cf-unit cf-unit-select">
                <MikeSelect
                  id="custom-serving-unit"
                  ariaLabel="Unit"
                  compact
                  value={servingUnitId}
                  // Short units ("g", "oz", "lb", "fl oz") in the trigger and the menu: a detail column squeezed "fl oz" to "f".
                  options={CUSTOM_FOOD_UNITS.map((u) => ({ value: u.id, label: u.shortLabel }))}
                  onChange={(next) => update({ servingUnitId: next })}
                />
              </span>
            </div>
            {errors.serving ? <p className="cf-error" id="custom-serving-error">{errors.serving}</p> : null}
          </div>
        </section>

        <h2 className="cf-section">Energy and macros</h2>
        <section className="cf-card">{MACRO_ROWS.map(renderRow)}</section>

        {renderGroup("vitamins", "Vitamins", VITAMIN_ROWS)}
        {renderGroup("minerals", "Minerals", MINERAL_ROWS)}

        <h2 className="cf-section">Other nutrients</h2>
        <section className="cf-card">{OTHER_ROWS.map(renderRow)}</section>

        {readFoodVerifyEnabled() && !draft.gtinUpc ? (
          <>
            <button
              type="button"
              role="switch"
              aria-checked={draft.shareOptOut === true}
              className="settings-row mike-vcreate-switch"
              data-testid="custom-food-share-opt-out"
              onClick={() => update({ shareOptOut: draft.shareOptOut !== true })}
            >
              <span className="settings-row-copy">
                <strong>{OPT_OUT_LABEL}</strong>
              </span>
              <span className="settings-row-state" data-on={draft.shareOptOut === true ? "true" : undefined} aria-hidden="true">
                {draft.shareOptOut === true ? "On" : "Off"}
              </span>
            </button>
            <p className="card-body muted-note mike-vcreate-note" data-testid="custom-food-verify-note">{CREATE_NOTE}</p>
          </>
        ) : null}
      </div>

      <button
        type="button"
        className="btn btn-primary btn-full cf-save"
        onClick={save}
        disabled={saving}
        aria-busy={saving || undefined}
        data-testid="custom-food-save"
      >
        {saving ? (
          <>
            <span className="cf-spinner" aria-hidden="true" />
            Saving…
          </>
        ) : (
          "Save custom food"
        )}
      </button>
    </div>
  );
}
