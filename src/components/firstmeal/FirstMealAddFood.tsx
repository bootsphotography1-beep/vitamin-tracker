import { Icon } from "../ui/Icon";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { SearchScreen } from "../SearchScreen";
import { CustomFoodScreen } from "../CustomFoodScreen";
import { PortionScreen } from "../PortionScreen";
import { SigninScreen } from "../SigninScreen";
import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { formatShort } from "../../lib/dates";
import type { Food } from "../../data/foodTypes";
import type { DraftRow, DraftRowSnapshot, ServingBasis } from "../../lib/firstMeal";
import { findUniversalUnit } from "../../lib/portionUnits";
import { deferLabel, draftChip, draftFoodEnergy, mealNoun, mealTitle, portionLabel } from "./firstMealFormat";
import { transitionOnboarding } from "./transitionOnboarding";
import { quickPicksFor } from "./quickPicks";
import { MealStepProgress } from "./MealStepProgress";
import { FoodGlyph } from "./foodGlyphs";
import { trackEvent } from "../../lib/analytics";
import { cue } from "../../lib/sfx";
import { customToFood } from "../../lib/foods";
import { FOODS } from "../../data/foods";
import { deferredScreen } from "../DeferredScreen";
import type { FoodPhotoEstimatorProps } from "../FoodPhotoEstimator";

/** The photo sheet is large (Vision, portion anchors, the food matcher), so
 *  it loads with the food step rather than with the walkthrough. */
const FoodPhotoEstimator = deferredScreen<FoodPhotoEstimatorProps>(
  async () => (await import("../FoodPhotoEstimator")).FoodPhotoEstimator,
);

export interface FirstMealAddFoodProps {
  api: FirstMealApi;
  /** Leave the walkthrough (the draft stays resumable). */
  onExit: () => void;
  /** Open the change-meal chooser. */
  onChangeMeal: () => void;
  /** Open the discard confirmation. */
  onDiscard: () => void;
  /** Move to the review step. */
  onReview: () => void;
  initialEditRowId?: string;
  /** First run: the meal progress drawn in this step's top row. */
  progress?: { step: number; total: number };
  /** First run: save straight from here instead of going to a review page. */
  onSave?: () => void;
}

type Mode = "list" | "search" | "portion";

/** The meal being built (design: Your lunch / Food search and portion).
 *
 *  The draft holds a BATCH: several foods, each with its own portion. The
 *  existing search and portion surfaces are reused as the draft
 *  destination, so the catalogue, the quiet search and the live nutrient
 *  panel behave exactly as they do elsewhere. */
export function FirstMealAddFood({ api, onExit, onChangeMeal, onDiscard, onReview, initialEditRowId, progress, onSave }: FirstMealAddFoodProps) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const initialRow = api.draft?.rows.find((row) => row.rowId === initialEditRowId);
  const [mode, setMode] = useState<Mode>(initialRow ? "portion" : "list");
  const [direction, setDirection] = useState<"forward" | "back">();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Food | null>(() => initialRow ? foodForDraftRow(initialRow, getFood(initialRow.food.foodId)) : null);
  const [editingRowId, setEditingRowId] = useState<string | null>(initialRow?.rowId ?? null);
  const [signinOpen, setSigninOpen] = useState(false);
  /** The search opens straight on the barcode scanner (the "Scan" tile). */
  const [startScan, setStartScan] = useState(false);
  /** The photo sheet ("Snap your meal") is open. */
  const [photoOpen, setPhotoOpen] = useState(false);
  /** A photo estimate opened in the portion screen starts at these grams. */
  const [presetGrams, setPresetGrams] = useState<number | null>(null);
  useEffect(() => {
    FoodPhotoEstimator.preload();
  }, []);
  /** What a photo can be matched to: the person's own foods, then the catalogue. */
  const photoFoods = useMemo(
    () => [...state.customFoods.filter((food) => !food.quickMacro).map(customToFood), ...FOODS],
    [state.customFoods],
  );
  const [error, setError] = useState<string | null>(null);
  // Round 9: removing one unsaved row is confirmed in place. The dialog and
  // its error are ephemeral component state — only the confirmed action calls
  // the existing durable api.removeRow, and a failed write leaves both the
  // row and the dialog intact so the same action can be retried.
  const [removingRowId, setRemovingRowId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removeDialogRef = useRef<HTMLDialogElement>(null);
  const removeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const addFoodRef = useRef<HTMLButtonElement>(null);
  const focusAfterRemoveRef = useRef<"trigger" | "add-food" | null>(null);
  const removeTitleId = useId();
  const removeDescId = useId();
  const draft = api.draft;
  const panel = useRef<HTMLDivElement>(null);
  const screen = signinOpen ? "signin" : mode === "search" && state.customOpen ? "custom" : mode;
  const previousScreen = useRef(screen);

  useLayoutEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    const overlay = panel.current?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    panel.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [screen]);

  const openMode = (next: Mode, prepare?: () => void) => {
    const direction = next === "list" ? "back" : "forward";
    transitionOnboarding(direction, () => {
      if (next !== "search") setStartScan(false);
      if (next !== "portion") setPresetGrams(null);
      prepare?.();
      setDirection(direction);
      setMode(next);
    }, "food");
  };

  // Open the native modal; Keep food is first in focus order (autoFocus).
  useEffect(() => {
    const dialog = removeDialogRef.current;
    if (dialog && removingRowId && !dialog.open) dialog.showModal();
  }, [removingRowId]);

  // Focus returns to the tapped Remove row after Keep food / Escape, and to
  // the Add food action after a successful removal (which unmounts the row's
  // trigger button).
  useEffect(() => {
    if (removingRowId !== null) return;
    const target = focusAfterRemoveRef.current;
    focusAfterRemoveRef.current = null;
    if (!target) return;
    const el = target === "add-food" ? addFoodRef.current : removeTriggerRef.current;
    el?.focus({ preventScroll: true });
  }, [removingRowId]);

  const openRemove = (rowId: string, trigger: HTMLButtonElement) => {
    removeTriggerRef.current = trigger;
    focusAfterRemoveRef.current = "trigger";
    setRemoveError(null);
    setRemovingRowId(rowId);
  };

  const keepFood = () => {
    setRemovingRowId(null);
    setRemoveError(null);
  };

  const confirmRemove = () => {
    if (!removingRowId) return;
    const outcome = api.removeRow(removingRowId);
    if (!outcome.ok) {
      // Row and dialog stay put; the SAME Remove food action can retry.
      setRemoveError("Couldn't remove the food. Try again.");
      return;
    }
    focusAfterRemoveRef.current = "add-food";
    setRemoveError(null);
    setRemovingRowId(null);
  };

  if (!draft) {
    return null;
  }

  const meal = draft.meal;
  const chip = draftChip(meal, formatShort(draft.date));

  if (signinOpen) {
    return (
      <div ref={panel} className="fm-inner">
        <span className="fm-chip">{chip}</span>
        <SigninScreen
          onBack={() => setSigninOpen(false)}
          onContinueAsGuest={() => setSigninOpen(false)}
        />
      </div>
    );
  }

  if (mode === "search" && state.customOpen) {
    return (
      <div ref={panel} className="fm-inner">
        <span className="fm-chip">{chip}</span>
        <CustomFoodScreen
          fromFirstMeal
          onSignIn={() => {
            dispatch({ type: "closeCustom" });
            setSigninOpen(true);
          }}
        />
      </div>
    );
  }

  if (mode === "search") {
    return (
      <div ref={panel} className="fm-inner fm-food-view fm-search-view" data-testid="fm-search" data-enter={!!direction} data-direction={direction}>
        <div className="fm-top">
          <button type="button" className="fm-back" onClick={() => openMode("list")}>
            Back
          </button>
        </div>
        <span className="fm-chip">{chip}</span>
        <h1 className="fm-title" tabIndex={-1}>{`What's in your ${mealNoun(meal)}?`}</h1>
        <SearchScreen
          startInBarcode={startScan}
          draft={{
            query,
            meal,
            onQueryChange: setQuery,
            onSelect: (food) => openMode("portion", () => {
              setSelected(food);
              setEditingRowId(null);
            }),
            onQuickAdd: (food, grams) => {
              const outcome = api.addRow({
                amount: grams,
                basis: { kind: "grams" },
                food: {
                  foodId: food.id,
                  name: food.name,
                  qualifier: food.qualifier,
                  per100g: { ...food.per100g },
                },
              });
              setError(outcome.error);
              if (outcome.ok) {
                openMode("list", () => {
                  setSelected(null);
                  setEditingRowId(null);
                });
              }
            },
            onCreateCustom: (customDraft) => {
              dispatch({ type: "openCustom", draft: customDraft });
            },
          }}
        />
      </div>
    );
  }

  if (mode === "portion" && selected) {
    const editingRow = draft.rows.find((row) => row.rowId === editingRowId);
    return (
      <div ref={panel} className="fm-inner fm-food-view" data-testid="fm-portion" data-enter={!!direction} data-direction={direction}>
        <div className="fm-top">
          <button type="button" className="fm-back" onClick={() => openMode("list")}>
            Back
          </button>
        </div>
        <span className="fm-chip">{chip}</span>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
        <PortionScreen
          draft={{
            food: selected,
            meal,
            portion: editingRow,
            ...(presetGrams != null && !editingRow ? { presetGrams } : {}),
            onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => {
              const outcome = editingRowId ? api.updateRow(editingRowId, row) : api.addRow(row);
              setError(outcome.error);
              if (!outcome.ok) return;
              openMode("list", () => {
                setSelected(null);
                setEditingRowId(null);
              });
            },
          }}
        />
      </div>
    );
  }

  const rows = draft.rows;
  /** A photo estimate goes straight into the meal, by weight. */
  const addFromPhoto = (food: Food, grams: number) => {
    const outcome = api.addRow({
      amount: Math.max(1, Math.round(grams)),
      basis: { kind: "grams" },
      food: { foodId: food.id, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } },
    });
    setError(outcome.error);
    if (!outcome.ok) return;
    setPhotoOpen(false);
    trackEvent("onboarding_photo_logged", { meal_slot: meal });
    try {
      cue("success");
    } catch {
      // Sound and haptics are decorative.
    }
  };
  const quickPicks = quickPicksFor(meal).flatMap((pick) => {
    const food = getFood(pick.foodId);
    return food && food.servings[0] ? [{ ...pick, food }] : [];
  });
  /** One tap logs the food's first listed serving into the draft. */
  const addQuickPick = (food: Food) => {
    const serving = food.servings[0];
    const outcome = api.addRow({
      amount: 1,
      basis: { kind: "serving", label: serving.label, grams: serving.grams },
      food: { foodId: food.id, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } },
    });
    setError(outcome.error);
    if (outcome.ok) trackEvent("onboarding_quick_pick_added", { meal_slot: meal });
  };
  const removingRow = rows.find((row) => row.rowId === removingRowId) ?? null;

  return (
    <>
    <div ref={panel} className="fm-inner fm-food-view" data-testid="fm-add-food" data-enter={!!direction} data-direction={direction}>
      <div className="fm-top">
        {/*
         * This is the first step INSIDE a draft: there is no earlier in-draft
         * page to go back to. The header exit defers the draft and returns to
         * wherever the tour was opened from. Its visible text IS its whole
         * accessible name (no aria-label), it is not styled as a Back action,
         * and it is the only exit here — Discard is a separate, explicit
         * destructive choice below.
         */}
        <button
          type="button"
          className="fm-back fm-defer-exit"
          data-testid="fm-close"
          onClick={onExit}
        >
          {deferLabel(!!draft)}
        </button>
        {progress ? (
          <>
            <MealStepProgress step={progress.step} total={progress.total} label="Add your foods" />
            <span className="fm-top-balance" aria-hidden="true" />
          </>
        ) : null}
      </div>
      <header className="fm-food-head">
        <p className="fm-food-kicker">{chip}</p>
        <h1 className="fm-food-title" tabIndex={-1}>
          {rows.length === 0 ? `What's in your ${mealNoun(meal)}?` : `Your ${mealNoun(meal)}`}
        </h1>
      </header>

      {error ? <p className="fm-error" role="alert">{error}</p> : null}
      {rows.length === 0 ? (
        <>
          {/* Logging comes first: a search field is the main way in. */}
          <button
            ref={addFoodRef}
            type="button"
            className="fm-search-pill"
            data-testid="fm-add-another-food"
            data-sfx="advance"
            onClick={() => {
              trackEvent("onboarding_add_method_tapped", { method: "search", meal_slot: meal });
              openMode("search");
            }}
          >
            <Icon name="search" size={20} />
            <span className="fm-search-pill-text">Search for a food</span>
            <span className="fm-search-pill-go" aria-hidden="true">
              <Icon name="arrow" size={20} />
            </span>
          </button>

          <div className="fm-glyph-picks" data-testid="fm-quick-picks">
            <p className="fm-glyph-picks-label">or tap one</p>
            <div className="fm-glyph-row">
              {quickPicks.map(({ food, glyph, name }) => (
                <button
                  key={food.id}
                  type="button"
                  className="fm-glyph-pick"
                  data-testid="fm-quick-pick"
                  data-sfx="pop"
                  aria-label={`Add ${name}, ${food.servings[0].label}`}
                  onClick={() => addQuickPick(food)}
                >
                  <FoodGlyph glyph={glyph} />
                  <span className="fm-glyph-pick-name">{name}</span>
                </button>
              ))}
            </div>
          </div>

          <p className="fm-food-kicker fm-more-label">More ways</p>
          <div className="fm-more-grid" data-testid="fm-add-methods">
            <button
              type="button"
              className="fm-more-card"
              data-testid="fm-scan-barcode"
              onClick={() => {
                trackEvent("onboarding_add_method_tapped", { method: "barcode", meal_slot: meal });
                openMode("search", () => setStartScan(true));
              }}
            >
              <span className="fm-more-icon" aria-hidden="true">
                <Icon name="barcode" size={20} />
              </span>
              <span className="fm-more-title">Scan a barcode</span>
              <span className="fm-more-sub">Anything in a package</span>
            </button>
            <button
              type="button"
              className="fm-more-card"
              data-testid="fm-snap-photo"
              onClick={() => {
                trackEvent("onboarding_add_method_tapped", { method: "photo", meal_slot: meal });
                setPhotoOpen(true);
              }}
            >
              <span className="fm-more-icon" aria-hidden="true">
                <Icon name="camera" size={20} />
              </span>
              <span className="fm-more-title">{`Snap your ${mealNoun(meal)}`}</span>
              <span className="fm-more-sub">Read on your iPhone</span>
            </button>
          </div>
        </>
      ) : null}

      {rows.length > 0 ? (
        <div className="fm-food-list fm-reveal">
          {rows.map((row) => (
            <div key={row.rowId}>
              <div className="fm-row" data-testid="fm-draft-row">
                <span className="fm-row-text">
                  <span className="fm-row-title">{row.food.name}</span>
                  <span className="fm-row-sub">
                    <span>{portionLabel(row.amount, row.basis)}</span> · {draftFoodEnergy(row)}
                  </span>
                </span>
                <button
                  type="button"
                  className="mike-row-action"
                  aria-label={`Edit ${row.food.name}`}
                  onClick={() => openMode("portion", () => {
                    setSelected(foodForDraftRow(row, getFood(row.food.foodId)));
                    setEditingRowId(row.rowId);
                  })}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="mike-row-action"
                  aria-label={`Remove ${row.food.name}`}
                  data-testid="fm-remove-row"
                  onClick={(event) => openRemove(row.rowId, event.currentTarget)}
                >
                  Remove
                </button>
              </div>
              <hr className="mike-rule" />
            </div>
          ))}
        </div>
      ) : null}

      {rows.length > 0 ? (
      <div className="fm-actions">
        {rows.length > 0 ? (
          <button
            ref={addFoodRef}
            type="button"
            className="mike-button mike-button-full mike-button-quiet"
            data-testid="fm-add-another-food"
            onClick={() => openMode("search")}
          >
            Add another food
          </button>
        ) : null}
        {onSave ? (
          <button
            type="button"
            className="mike-button mike-button-full"
            data-testid="fm-save-meal"
            disabled={rows.length === 0}
            onClick={onSave}
          >
            {`Save ${mealNoun(meal)}`}
          </button>
        ) : (
          <button
            type="button"
            className="mike-button mike-button-full"
            data-testid="fm-review-meal"
            disabled={rows.length === 0}
            onClick={onReview}
          >
            Review meal
          </button>
        )}
      </div>
      ) : null}

      <div className={`fm-resume-actions${rows.length === 0 ? " fm-resume-actions-quiet" : ""}`}>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-change-meal"
          onClick={onChangeMeal}
        >
          {rows.length === 0 ? `Not ${meal === "snacks" ? "a snack" : mealNoun(meal)}? Change meal` : "Change meal"}
        </button>
        {rows.length > 0 ? (
          <button type="button" className="fm-resume-action fm-resume-action-danger" data-testid="fm-discard" onClick={onDiscard}>
            Discard draft
          </button>
        ) : null}
      </div>

      {rows.length > 0 ? <p className="mike-note">Nothing is logged until you save the meal.</p> : null}
    </div>

    {photoOpen ? (
      <FoodPhotoEstimator
        open
        mealLabel={mealNoun(meal)}
        foods={photoFoods}
        diet={state.preferences.diet}
        exclusions={state.preferences.exclusions}
        onClose={() => setPhotoOpen(false)}
        onDirectLog={addFromPhoto}
        onApplyEstimate={(food, grams) => {
          setPhotoOpen(false);
          openMode("portion", () => {
            setSelected(food);
            setEditingRowId(null);
            setPresetGrams(Math.max(1, Math.round(grams)));
          });
        }}
      />
    ) : null}

    {removingRow ? (
      <dialog
        ref={removeDialogRef}
        className="mike-confirm-dialog mike-remove-food-dialog"
        role="alertdialog"
        aria-labelledby={removeTitleId}
        aria-describedby={removeDescId}
        data-testid="fm-remove-dialog"
        onCancel={(event) => {
          // Escape is the safe path: keep the draft as it was.
          event.preventDefault();
          keepFood();
        }}
      >
        <h2 id={removeTitleId}>Remove this food?</h2>
        <div id={removeDescId}>
          <p className="fm-remove-detail" data-testid="fm-remove-detail">
            {`${removingRow.food.name} · ${portionLabel(removingRow.amount, removingRow.basis)} · ${mealTitle(meal)}`}
          </p>
          <p className="fm-remove-scope">This removes one food from your unsaved meal.</p>
        </div>
        {removeError ? (
          <p className="fm-remove-error" role="alert" data-testid="fm-remove-error">{removeError}</p>
        ) : null}
        <form
          method="dialog"
          className="mike-confirm-dialog-actions"
          onSubmit={(event) => {
            event.preventDefault();
            keepFood();
          }}
        >
          <button type="submit" className="mike-button" autoFocus data-testid="fm-remove-keep">
            Keep food
          </button>
          <button
            type="button"
            className="mike-button mike-button-quiet mike-button-danger"
            data-testid="fm-remove-confirm"
            onClick={confirmRemove}
          >
            Remove food
          </button>
        </form>
      </dialog>
    ) : null}
    </>
  );
}

function foodForDraftRow(row: DraftRow, catalogFood?: Food): Food {
  const { food, basis } = row;
  const servings = catalogFood?.servings ?? [];
  const shouldInjectBasis = basis.kind === "serving" && !findUniversalUnit(basis.label);
  return {
    id: food.foodId,
    name: food.name,
    qualifier: food.qualifier,
    source: catalogFood?.source ?? (food.foodId.startsWith("custom-") ? "label" : "usda"),
    per100g: food.per100g,
    servings: shouldInjectBasis ? [basis, ...servings.filter((serving) => serving.label !== basis.label)] : servings,
  };
}
