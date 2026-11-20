import { useState } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { SearchScreen } from "../SearchScreen";
import { CustomFoodScreen } from "../CustomFoodScreen";
import { PortionScreen } from "../PortionScreen";
import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { formatShort } from "../../lib/dates";
import type { Food } from "../../data/foodTypes";
import type { DraftRow, DraftRowSnapshot, ServingBasis } from "../../lib/firstMeal";
import { draftChip, mealTitle, portionLabel } from "./firstMealFormat";
import { transitionOnboarding } from "./transitionOnboarding";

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
}

type Mode = "list" | "search" | "portion";

/** The meal being built (design: Your lunch / Food search and portion).
 *
 *  The draft holds a BATCH: several foods, each with its own portion. The
 *  existing search and portion surfaces are reused as the draft
 *  destination, so the catalogue, the quiet search and the live nutrient
 *  panel behave exactly as they do elsewhere. */
export function FirstMealAddFood({ api, onExit, onChangeMeal, onDiscard, onReview, initialEditRowId }: FirstMealAddFoodProps) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const initialRow = api.draft?.rows.find((row) => row.rowId === initialEditRowId);
  const [mode, setMode] = useState<Mode>(initialRow ? "portion" : "list");
  const [direction, setDirection] = useState<"forward" | "back">();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Food | null>(() => initialRow ? foodForDraftRow(initialRow, getFood(initialRow.food.foodId)) : null);
  const [editingRowId, setEditingRowId] = useState<string | null>(initialRow?.rowId ?? null);
  const [error, setError] = useState<string | null>(null);
  const draft = api.draft;
  const openMode = (next: Mode, prepare?: () => void) => {
    const direction = next === "list" ? "back" : "forward";
    transitionOnboarding(direction, () => {
      prepare?.();
      setDirection(direction);
      setMode(next);
    }, "food");
  };

  if (!draft) {
    return null;
  }

  const meal = draft.meal;
  const chip = draftChip(meal, formatShort(draft.date));

  if (mode === "search" && state.customOpen) {
    return <div className="fm-inner"><span className="fm-chip">{chip}</span><CustomFoodScreen fromFirstMeal /></div>;
  }

  if (mode === "search") {
    return (
      <div className="fm-inner fm-food-view" data-testid="fm-search" data-enter={!!direction} data-direction={direction}>
        <div className="fm-top">
          <button type="button" className="fm-back" onClick={() => openMode("list")}>
            Back
          </button>
          <p className="fm-wordmark">mike</p>
        </div>
        <span className="fm-chip">{chip}</span>
        <h1 className="fm-title">What was in your {mealTitle(meal).toLowerCase()}?</h1>
        <SearchScreen
          draft={{
            query,
            onQueryChange: setQuery,
            onSelect: (food) => openMode("portion", () => {
              setSelected(food);
              setEditingRowId(null);
            }),
            onCreateCustom: () => {
              setQuery("");
              dispatch({ type: "openCustom" });
            },
          }}
        />
      </div>
    );
  }

  if (mode === "portion" && selected) {
    const editingRow = draft.rows.find((row) => row.rowId === editingRowId);
    return (
      <div className="fm-inner fm-food-view" data-testid="fm-portion" data-enter={!!direction} data-direction={direction}>
        <div className="fm-top">
          <button type="button" className="fm-back" onClick={() => openMode("list")}>
            Back
          </button>
          <p className="fm-wordmark">mike</p>
        </div>
        <span className="fm-chip">{chip}</span>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
        <PortionScreen
          draft={{
            food: selected,
            meal,
            portion: editingRow,
            onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => {
              const outcome = editingRowId ? api.updateRow(editingRowId, row) : api.addRow(row);
              setError(outcome.error);
              if (!outcome.ok) return;
              openMode("list", () => {
                setSelected(null);
                setEditingRowId(null);
              });
            },
            onCancel: () => openMode("list", () => {
              setSelected(null);
              setEditingRowId(null);
            }),
          }}
        />
      </div>
    );
  }

  const rows = draft.rows;

  return (
    <div className="fm-inner fm-food-view" data-testid="fm-add-food" data-enter={!!direction} data-direction={direction}>
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onExit}>
          Back
        </button>
        <p className="fm-wordmark">mike</p>
      </div>
      <span className="fm-chip">{chip}</span>
      <h1 className="fm-title">
        {rows.length === 0 ? `What's in your ${mealTitle(meal).toLowerCase()}?` : `Your ${mealTitle(meal).toLowerCase()}`}
      </h1>

      {rows.length === 0 ? (
        <p className="fm-body">Start with one food you remember. You can add more before you save.</p>
      ) : (
        <div>
          {rows.map((row) => (
            <div key={row.rowId}>
              <div className="fm-row" data-testid="fm-draft-row">
                <span className="fm-row-text">
                  <span className="fm-row-title">{row.food.name}</span>
                  <span className="fm-row-sub">{portionLabel(row.amount, row.basis)}</span>
                </span>
                <button
                  type="button"
                  className="mike-row-action"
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
                  onClick={() => api.removeRow(row.rowId)}
                >
                  Remove
                </button>
              </div>
              <hr className="mike-rule" />
            </div>
          ))}
        </div>
      )}

      <div className="fm-actions">
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="fm-add-another-food"
          onClick={() => openMode("search")}
        >
          {rows.length === 0 ? "Add a food" : "Add another food"}
        </button>
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-review-meal"
          disabled={rows.length === 0}
          onClick={onReview}
        >
          Review meal
        </button>
      </div>

      <div className="fm-resume-actions">
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-change-meal"
          onClick={onChangeMeal}
        >
          Change meal
        </button>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-defer"
          onClick={() => {
            api.defer();
            onExit();
          }}
        >
          Do this later
        </button>
        <button type="button" className="fm-resume-action" data-testid="fm-discard" onClick={onDiscard}>
          Discard draft
        </button>
      </div>

      <p className="mike-note">Nothing is logged until you save the meal.</p>
    </div>
  );
}

function foodForDraftRow(row: DraftRow, catalogFood?: Food): Food {
  const { food, basis } = row;
  const servings = catalogFood?.servings ?? [];
  return {
    id: food.foodId,
    name: food.name,
    qualifier: food.qualifier,
    source: catalogFood?.source ?? (food.foodId.startsWith("custom-") ? "label" : "usda"),
    per100g: food.per100g,
    servings: basis.kind === "serving" ? [basis, ...servings.filter((serving) => serving.label !== basis.label)] : servings,
  };
}
