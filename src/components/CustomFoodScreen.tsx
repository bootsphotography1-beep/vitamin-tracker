import { trackFirst } from "../lib/analytics";
import { servingQuantity } from "../lib/servingQuantity";
import { useEffect, useRef, useState } from "react";
import { formatNumber, isEnglish, useT } from "../i18n";
import { useAppState } from "../state/AppStateContext";
import { type NutrientId } from "../data/nutrients";
import { submitBarcodeLabel, type CustomFoodDraft } from "../lib/labelOcr";
import { packageScanAvailable } from "../lib/packageScan";
import { haptic } from "../lib/haptics";
import { DeferredScreen } from "./DeferredScreen";
import { PackageScan } from "./DeferredPackageScan";
import { customFoodFromDraft, draftErrors } from "../lib/customFoodDraft";
import { Icon } from "./ui/Icon";
import { FoodRowIcon } from "./ui/FoodRowIcon";
import { MikeSelect } from "./ui/MikeSelect";
import { useLabelEntry } from "./LabelEntryControls";
import { RawFoodPicker } from "./RawFoodPicker";
import { applyRawFood, attachRawFood, detachRawFood, shownRawAmount } from "../lib/rawFood";
import { kcalToKj } from "../lib/labelRegion";
import type { Food } from "../data/foodTypes";
import { CUSTOM_FOOD_UNITS } from "../lib/portionUnits";
import { CREATE_NOTE, OPT_OUT_LABEL } from "../lib/foodVerification/status";
import { readFoodVerifyEnabled } from "../lib/foodVerification/config";
import {
  MACRO_ROWS,
  MINERAL_ROWS,
  OTHER_ROWS,
  VITAMIN_ROWS,
  cookedUnitOfDraft,
  cookedWeightOf,
  countFilled,
  errorSummary,
  formatAmount,
  liveNetCarbs,
  liveTotal,
  type FormErrorKey,
  type FormErrors,
  type FormRow,
} from "../lib/customFoodForm";
import "../styles/verification-chip.css";
import "../styles/custom-food-form.css";
import "../styles/cooked-weight.css";

const COOKED_UNIT_OPTIONS = [
  { value: "g", label: "g" },
  { value: "oz", label: "oz" },
];

/** Custom food form (Figma "Custom food form", Dec 12): every tracked nutrient, grouped, with collapsible vitamins and
 *  minerals. Blank values are not stored (unknown), never zero. */
export function CustomFoodScreen({
  fromFirstMeal = false,
  mobile = false,
}: {
  fromFirstMeal?: boolean;
  mobile?: boolean;
  onSignIn?: () => void;
} = {}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const draft = state.customDraft ?? { name: "", servingGrams: "", servingUnitId: "g", values: {} };
  const servingUnitId = draft.servingUnitId ?? "g";
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [scanSource, setScanSource] = useState<"camera" | "library" | null>(null);
  const scanButton = useRef<HTMLButtonElement | null>(null);
  const openScanner = (source: "camera" | "library", button: HTMLButtonElement) => {
    scanButton.current = button;
    haptic("selection");
    PackageScan.preload();
    setScanSource(source);
  };
  const closeScanner = () => {
    setScanSource(null);
    requestAnimationFrame(() => scanButton.current?.focus({ preventScroll: true }));
  };
  const applyScan = (result: CustomFoodDraft) => {
    // Replace the whole panel together, so an unprinted nutrient can't survive a rescan.
    // A name or brand already typed stays when the reader found none.
    // Sharing is a choice on the form, independent of what the reader found.
    dispatch({ type: "setCustomDraft", draft: { ...result, name: result.name || draft.name, brand: result.brand || draft.brand, shareOptOut: draft.shareOptOut } });
    setErrors({});
    closeScanner();
  };
  const [open, setOpen] = useState<{ vitamins: boolean; minerals: boolean }>({ vitamins: false, minerals: false });

  // A failed write leaves the form open: let the person try again.
  useEffect(() => {
    if (saving && state.storageError) {
      savingRef.current = false;
      setSaving(false);
    }
  }, [saving, state.storageError]);

  // With a raw food attached, every change recalculates what the person has not typed.
  const update = (patch: Partial<NonNullable<typeof state.customDraft>>) =>
    dispatch({ type: "setCustomDraft", draft: applyRawFood({ ...draft, ...patch }) });
  const raw = mobile ? draft.rawFood : undefined;
  const [picking, setPicking] = useState(false);
  const rawChangeButton = useRef<HTMLButtonElement>(null);
  const rawStartButton = useRef<HTMLButtonElement>(null);
  // The name stays on its row while that row folds away; the label fades only once a food has been picked.
  const rawName = useRef("");
  if (raw) rawName.current = raw.name;
  const label = useLabelEntry(draft, mobile, update);
  const clearError = (...keys: FormErrorKey[]) =>
    setErrors((prev) => {
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });

  const pickRawFood = (food: Food) => {
    dispatch({ type: "setCustomDraft", draft: attachRawFood(draft, food) });
    setErrors({});
    setPicking(false);
    haptic("selection");
    requestAnimationFrame(() => rawChangeButton.current?.focus({ preventScroll: true }));
  };
  const removeRawFood = () => {
    dispatch({ type: "setCustomDraft", draft: detachRawFood(draft) });
    setErrors({});
    haptic("selection");
    requestAnimationFrame(() => rawStartButton.current?.focus({ preventScroll: true }));
  };
  const openRawPicker = () => {
    haptic("selection");
    setPicking(true);
  };

  const setValue = (id: NutrientId, value: string) => {
    label.setValue(id, value, raw && !raw.typed.includes(id) ? { rawFood: { ...raw, typed: [...raw.typed, id] } } : undefined);
    if (id === "saturatedFat" || id === "totalFat") clearError("saturatedFat");
  };

  const save = () => {
    if (savingRef.current) return;
    // Blocks numbers that cannot be right (for example 165 kcal in a 1 g serving), instead of saving and logging them.
    const errs = draftErrors(draft);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const food = customFoodFromDraft({ ...draft, servingUnitId, labelRegion: label.region });
    savingRef.current = true;
    setSaving(true);
    trackFirst("first_custom_food_created");
    dispatch({ type: "saveCustomFood", food, fromFirstMeal });
    if (food.gtinUpc && draft.submitToDb !== false) {
      void submitBarcodeLabel(food, { warnings: draft.ocrWarnings });
    }
  };

  const errorCount = Object.keys(errors).length;
  const summary = errorSummary(errorCount);
  const total = liveTotal(label.values);
  const netCarbs = liveNetCarbs(label.values);
  const trimmedName = draft.name.trim();
  const cookedUnit = cookedUnitOfDraft(draft);
  const cooked = cookedWeightOf(draft);
  // Half the cooked weight is half of the serving: the plainest way to say what the field does. The last line is kept
  // while it folds away, so it fades with its words still in it.
  const cookedHelp = useRef("");
  const rawAmount = servingQuantity(draft.servingGrams);
  if (cooked && raw && rawAmount > 0) {
    const shown = (value: number, digits = 2) =>
      isEnglish() ? String(Number(value.toFixed(digits))) : formatNumber(value, { useGrouping: false, maximumFractionDigits: digits });
    // No line break between a number and its unit.
    const weights = { raw: `${shown(rawAmount)}\u00a0${servingUnitId}`, cooked: `${shown(cooked.amount)}\u00a0${cooked.unit}` };
    const kcal = draft.values.energy?.trim() ? Number(draft.values.energy) : NaN;
    const per100 = (kcal / cooked.grams) * 100;
    cookedHelp.current = Number.isFinite(per100)
      ? t("{raw} raw → {cooked} cooked · {energy} per {amount} cooked", {
          ...weights,
          amount: "100\u00a0g",
          energy: `${shown(label.energyUnit === "kJ" ? kcalToKj(per100) : per100, 0)}\u00a0${label.energyUnit}`,
        })
      : t("{raw} raw → {cooked} cooked", weights);
  } else if (cooked && !raw) {
    const half = Math.round(cooked.amount * 50) / 100;
    const text = isEnglish() ? String(half) : formatNumber(half, { useGrouping: false, maximumFractionDigits: 2 });
    cookedHelp.current = t("{amount} cooked = half of this serving", { amount: `${text} ${cooked.unit}` });
  }

  // The result needs both weights; the plain form only the cooked one.
  const resultOpen = Boolean(cooked && (!raw || rawAmount > 0));

  const renderRow = (row: FormRow) => {
    if (row.derived && label.available) return null;
    const r = label.row(row);
    const field = label.input(r.id);
    // A calculated amount is shown rounded; the draft keeps the whole number.
    if (raw && !raw.typed.includes(r.id)) field.value = shownRawAmount(field.value);
    const inputId = `custom-${r.id}`;
    const errId = `${inputId}-error`;
    const err = r.id === "saturatedFat" ? errors.saturatedFat : undefined;
    return (
      <div key={r.id} className="cf-row-wrap" data-indent={r.indent ? "true" : undefined}>
        <div className="cf-row" data-indent={r.indent ? "true" : undefined}>
          <span className="cf-label">
            {r.dot ? <span className="cf-dot" data-dot={r.dot} aria-hidden="true" /> : null}
            <label htmlFor={inputId}>{t(r.label)}</label>
            {r.derived ? <span className="cf-hint">{t("auto")}</span> : null}
          </span>
          {r.derived ? (
            <output
              id={inputId}
              className="cf-value cf-value-readonly"
              aria-label={label.fieldLabel(t(r.label), r.unit)}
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
              {...field}
              onChange={(e) => setValue(r.id, e.target.value)}
              autoComplete="off"
              aria-label={label.fieldLabel(t(r.label), r.unit)}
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
            <span className="cf-group-count"> · {t("{filled} of {total}", { filled: countFilled(rows, draft.values), total: rows.length })}</span>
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
    <div className="cf-screen" {...(scanSource ? { inert: "", "aria-hidden": true } : {})}>
      {scanSource && (
        <DeferredScreen onError={closeScanner}>
          <PackageScan source={scanSource} barcode={draft.gtinUpc} onClose={closeScanner} onScanned={applyScan} />
        </DeferredScreen>
      )}
      <div className="cf-head">
        <button
          type="button"
          className="mike-close-btn cf-close"
          aria-label={t("Close")}
          onClick={() => {
            // No confirm prompt: leaving just goes back.
            dispatch({ type: "setCustomDraft", draft: null });
            dispatch({ type: "closeCustom" });
          }}
        >
          <Icon name="close" size={20} />
        </button>
        <h1 className="heading cf-title" tabIndex={-1}>{t("Custom food")}</h1>
        <span className="cf-head-spacer" aria-hidden="true" />
      </div>

      <div className="cf-form" data-saving={saving ? "true" : undefined} aria-busy={saving || undefined}>
        <div className="cf-tile" data-testid="custom-food-tile">
          <FoodRowIcon name="" id="custom-new" size={52} className="cf-tile-icon" />
          <div className="cf-tile-copy">
            <p className="cf-tile-name" data-empty={trimmedName ? undefined : "true"}>{trimmedName || t("Name your food")}</p>
            <p className="cf-tile-sub">{label.per100 ? t("Custom food · per {amount}", { amount: label.hundred }) : t("Custom food · per serving")}</p>
          </div>
        </div>

        {mobile && packageScanAvailable() && (
          <div className="cf-scan">
            <button type="button" aria-haspopup="dialog" disabled={saving} onClick={(e) => openScanner("camera", e.currentTarget)}>
              <Icon name="camera" size={24} />
              {t("Take a picture")}
            </button>
            <button type="button" className="cf-library" aria-label={t("Choose photo")} aria-haspopup="dialog"
              disabled={saving} onClick={(e) => openScanner("library", e.currentTarget)}>
              <Icon name="photo" size={24} />
            </button>
          </div>
        )}

        {summary ? <p className="cf-summary" role="alert" data-testid="custom-food-summary">{summary}</p> : null}

        {draft.ocrWarnings && draft.ocrWarnings.length > 0 ? (
          <div className="mike-ocr-warnings-banner" role="status" data-testid="custom-food-ocr-warnings">
            {draft.ocrWarnings.map((warning, idx) => (
              <p key={idx}>{t(warning)}</p>
            ))}
          </div>
        ) : null}

        {draft.gtinUpc ? (
          <div className="cooked-unfold" data-open={raw ? "false" : "true"} aria-hidden={raw ? true : undefined}>
            <div>
              <div className="mike-custom-meta-bar">
                <span className="barcode-digits mike-barcode-pill" data-testid="custom-food-gtin">{draft.gtinUpc}</span>
              </div>
            </div>
          </div>
        ) : null}

        {label.controls}
        <div className="cf-total" data-testid="custom-food-total" aria-label={label.per100 ? t("Total per {amount}", { amount: label.hundred }) : t("Total per serving")}>
          <p className="cf-kcal">
            <span className="cf-kcal-num" data-testid="custom-food-total-kcal">{formatAmount(total.kcal)}</span>
            <span className="cf-kcal-unit"> {label.energyUnit}</span>
          </p>
          <p className="cf-macros">
            <span><span className="cf-dot" data-dot="protein" aria-hidden="true" />{formatAmount(total.protein)} g<span className="sr-only"> {t("protein")}</span></span>
            <span><span className="cf-dot" data-dot="carbs" aria-hidden="true" />{formatAmount(total.carbs)} g<span className="sr-only"> {t("carbs")}</span></span>
            <span><span className="cf-dot" data-dot="fat" aria-hidden="true" />{formatAmount(total.fat)} g<span className="sr-only"> {t("fat")}</span></span>
          </p>
        </div>

        <h2 className="cf-section">{t("Basics")}</h2>
        <section className="cf-card">
          {mobile && (
            <div className="cf-row-wrap" data-testid="custom-raw">
              <div className="cooked-unfold" data-open={raw ? "false" : "true"} aria-hidden={raw ? true : undefined}>
                <div>
                  <button ref={rawStartButton} type="button" className="cf-raw-start" aria-haspopup="dialog"
                    data-testid="custom-raw-start" onClick={openRawPicker}>
                    <span>{t("Start from a raw food")}</span>
                    <Icon name="plus" size={16} />
                  </button>
                </div>
              </div>
              <div className="cooked-unfold" data-open={raw ? "true" : "false"} aria-hidden={raw ? undefined : true}>
                <div>
                  <div className="cf-raw-picked">
                    <span className="cf-raw-name" data-testid="custom-raw-name">{rawName.current}</span>
                    <button ref={rawChangeButton} type="button" className="cf-raw-change" aria-haspopup="dialog"
                      data-testid="custom-raw-change" onClick={openRawPicker}>
                      {t("Change")}
                    </button>
                    <button type="button" className="cf-raw-remove" aria-label={t("Remove raw food")}
                      data-testid="custom-raw-remove" onClick={removeRawFood}>
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
          <div className="cf-row-wrap">
            <div className="cf-row">
              <span className="cf-label"><label htmlFor="custom-name">{t("Name")}</label></span>
              <input
                id="custom-name"
                className="cf-value cf-value-text"
                placeholder={t("Required")}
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
              <span className="cf-label"><label htmlFor="custom-brand">{t("Brand")}</label></span>
              <input
                id="custom-brand"
                className="cf-value cf-value-text"
                placeholder={t("Optional")}
                value={draft.brand ?? ""}
                onChange={(e) => update({ brand: e.target.value })}
                autoComplete="off"
              />
            </div>
          </div>
          {mobile && draft.sourceLabelPhotoScanned && (
            <div className="cf-row-wrap">
              <div className="cf-row">
                <span className="cf-label"><label htmlFor="custom-category">{t("Category")}</label></span>
                <input
                  id="custom-category"
                  className="cf-value cf-value-text"
                  placeholder={t("Optional")}
                  value={draft.category ?? ""}
                  onChange={(e) => update({ category: e.target.value })}
                  autoComplete="off"
                />
              </div>
            </div>
          )}
          <div className="cf-row-wrap">
            <div className="cf-row" data-serving="true">
              <span className="cf-label">
                <label key={raw ? "raw" : "serving"} htmlFor="custom-serving" className={rawName.current ? "cf-row-swap" : undefined}>
                  {raw ? t("Raw weight") : mobile ? t("Serving size") : t("Amount")}
                </label>
              </span>
              <input
                id="custom-serving"
                className="cf-value"
                inputMode={servingUnitId === "cup" ? "text" : "decimal"}
                placeholder="—"
                value={draft.servingGrams}
                onChange={(e) => {
                  label.setServing({ servingGrams: e.target.value });
                  clearError("serving", "cookedWeight");
                }}
                autoComplete="off"
                aria-label={raw ? t("Raw weight") : t("Serving amount")}
                aria-invalid={errors.serving ? true : undefined}
                aria-describedby={errors.serving ? "custom-serving-error" : undefined}
              />
              <span className="cf-unit cf-unit-select">
                <MikeSelect
                  id="custom-serving-unit"
                  ariaLabel={t("Unit")}
                  compact
                  value={servingUnitId}
                  // Short units ("g", "oz", "lb", "fl oz") in the trigger and the menu: a detail column squeezed "fl oz" to "f".
                  options={CUSTOM_FOOD_UNITS.filter((u) => !raw || u.id === "g" || u.id === "oz").map((u) => ({ value: u.id, label: u.shortLabel }))}
                  onChange={(next) => {
                    label.setServing({ servingUnitId: next });
                    clearError("serving", "cookedWeight");
                  }}
                />
              </span>
            </div>
            {errors.serving ? <p className="cf-error" id="custom-serving-error">{errors.serving}</p> : null}
          </div>
          {mobile && (
            <div className="cf-row-wrap">
              <div className="cf-row" data-serving="true" data-cooked="true">
                <span className="cf-label"><label htmlFor="custom-cooked">{t("Cooked weight")}</label></span>
                {/* The wrapping label widens the tap target to 44 px without changing how the field looks. */}
                <label className="cf-hit">
                  <input
                    id="custom-cooked"
                    className="cf-value"
                    inputMode="decimal"
                    placeholder={t("Optional")}
                    value={draft.cookedWeight ?? ""}
                    onChange={(e) => {
                      // The unit on screen is pinned with the number, so a later serving unit change can't move it.
                      update({ cookedWeight: e.target.value, cookedUnit });
                      clearError("cookedWeight");
                    }}
                    autoComplete="off"
                    aria-invalid={errors.cookedWeight ? true : undefined}
                    aria-describedby={errors.cookedWeight ? "custom-cooked-error" : resultOpen ? "custom-cooked-help" : undefined}
                  />
                </label>
                <span className="cf-unit cf-unit-select">
                  <MikeSelect
                    id="custom-cooked-unit"
                    ariaLabel={t("Cooked weight unit")}
                    compact
                    value={cookedUnit}
                    options={COOKED_UNIT_OPTIONS}
                    onChange={(next) => {
                      update({ cookedUnit: next === "oz" ? "oz" : "g" });
                      clearError("cookedWeight");
                    }}
                  />
                </span>
              </div>
              {errors.cookedWeight ? <p className="cf-error" id="custom-cooked-error">{errors.cookedWeight}</p> : null}
              <div className="cooked-unfold" data-open={resultOpen ? "true" : "false"} aria-hidden={resultOpen ? undefined : true}>
                <div>
                  <p className="cf-help" id="custom-cooked-help" data-testid="custom-cooked-help">{cookedHelp.current}</p>
                </div>
              </div>
            </div>
          )}
        </section>

        <h2 className="cf-section">{mobile ? t("Energy and macros · {basis}", { basis: label.basis }) : t("Energy and macros")}</h2>
        <section className="cf-card">{MACRO_ROWS.map(renderRow)}</section>

        {renderGroup("vitamins", t("Vitamins"), VITAMIN_ROWS)}
        {renderGroup("minerals", t("Minerals"), MINERAL_ROWS)}

        <h2 className="cf-section">{t("Other nutrients")}</h2>
        <section className="cf-card">{OTHER_ROWS.map(renderRow)}</section>

        {readFoodVerifyEnabled() && !draft.gtinUpc ? (
          // A calculated food is never shared, so the choice does not apply to it.
          <div className="cooked-unfold" data-testid="custom-food-share" data-open={raw ? "false" : "true"} aria-hidden={raw ? true : undefined}>
          <div>
            <button
              type="button"
              role="switch"
              aria-checked={draft.shareOptOut === true}
              className="settings-row mike-vcreate-switch"
              data-testid="custom-food-share-opt-out"
              onClick={() => update({ shareOptOut: draft.shareOptOut !== true })}
            >
              <span className="settings-row-copy">
                <strong>{t(OPT_OUT_LABEL)}</strong>
              </span>
              <span className="settings-row-state" data-on={draft.shareOptOut === true ? "true" : undefined} aria-hidden="true">
                {draft.shareOptOut === true ? t("On") : t("Off")}
              </span>
            </button>
            <p className="card-body muted-note mike-vcreate-note" data-testid="custom-food-verify-note">{t(CREATE_NOTE)}</p>
          </div>
          </div>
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
            {t("Saving…")}
          </>
        ) : (
          t("Save custom food")
        )}
      </button>

      {mobile && (
        <RawFoodPicker open={picking} customFoods={state.customFoods} onPick={pickRawFood} onClose={() => setPicking(false)} />
      )}
    </div>
  );
}
