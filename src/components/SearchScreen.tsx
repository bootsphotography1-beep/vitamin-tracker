import { useMemo, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { CATALOG_FOODS, sourceLineFor } from "../data/catalog";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { customToFood } from "../lib/foods";
import { filterFoods, MAX_SEARCH_RESULTS } from "../lib/search";
import { ThemedIcon } from "./ui/ThemedIcon";
import { BarcodeScan } from "./BarcodeScan";
import "../styles/mike-food-search.css";

/** The draft destination of the search surface.
 *
 *  The same offline catalogue, the same quiet search control and the same
 *  result rows — but the selection goes into the first-meal DRAFT instead
 *  of the diary, and the screen owns its own query. */
export interface SearchDraftProps {
  query: string;
  onQueryChange: (query: string) => void;
  onSelect: (food: Food) => void;
  onCreateCustom: () => void;
}

/** Add-food search over the offline catalogue and My foods. */
export function SearchScreen({ draft }: { draft?: SearchDraftProps } = {}) {
  const { state, dispatch } = useAppState();
  const [scannerOpen, setScannerOpen] = useState(false);
  const query = draft ? draft.query : state.search.query;
  const tab = draft ? "all" : state.search.tab;

  const custom = useMemo<Food[]>(
    () => state.customFoods.map(customToFood),
    [state.customFoods],
  );
  /** Everything the search can reach: the user's own foods, the curated
   *  picks and the expanded USDA coverage. */
  const all = useMemo<Food[]>(() => [...custom, ...CATALOG_FOODS], [custom]);
  /** A blank query keeps showing the curated picks, as before. */
  const curated = useMemo<Food[]>(() => [...custom, ...FOODS], [custom]);

  const hasQuery = query.trim().length > 0;
  const results = useMemo(
    () => filterFoods(hasQuery ? all : curated, query, tab),
    [all, curated, hasQuery, query, tab],
  );
  const shown = results.slice(0, MAX_SEARCH_RESULTS);
  const hidden = results.length - shown.length;
  const selectFood = (food: Food) => {
    if (draft) {
      draft.onSelect(food);
      return;
    }
    dispatch({ type: "openPortion", target: { foodId: food.id, meal: state.search.meal ?? "breakfast" } });
  };

  return (
    <>
      {!draft ? <div className="screen-head">
        <p className="heading">Add food</p>
        <button
          type="button"
          className="text-link"
          onClick={() => dispatch({ type: "closeSearch" })}
        >
          Cancel
        </button>
      </div> : null}
      {draft ? null : <p className="screen-sub">Find a food. Make it yours.</p>}

      <div className="search-row">
        <label className="sr-only" htmlFor="food-search">
          Search foods
        </label>
        <div className="search-field">
          <span className="search-icon" aria-hidden="true">
            <ThemedIcon
              light="/design-assets/v4/search-light-0.svg"
              dark="/design-assets/v4/search-dark-0.svg"
              width={16.5}
              height={16.5}
            />
          </span>
          <input
            id="food-search"
            className="search-input"
            type="search"
            placeholder="Search foods"
            value={query}
            onChange={(e) =>
              draft ? draft.onQueryChange(e.target.value) : dispatch({ type: "setSearchQuery", query: e.target.value })
            }
            autoComplete="off"
          />
          {query.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() =>
                draft ? draft.onQueryChange("") : dispatch({ type: "setSearchQuery", query: "" })
              }
            >
              ×
            </button>
          )}
        </div>
      </div>

      <button type="button" className="barcode-open" onClick={() => setScannerOpen(true)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M8 8v8m4-8v8m4-8v8" />
        </svg>
        Scan barcode
      </button>

      {scannerOpen ? (
        <BarcodeScan
          onClose={() => setScannerOpen(false)}
          onSelect={(food) => { setScannerOpen(false); selectFood(food); }}
          onCreate={() => {
            setScannerOpen(false);
            if (draft) draft.onCreateCustom();
            else dispatch({ type: "openCustom" });
          }}
        />
      ) : null}

      {draft ? <button type="button" className="mike-row-action" onClick={draft.onCreateCustom}>Create a private food</button> : null}

      {!draft ? (
        <div className="chip-row">
          <ChipSelected tab={tab} value="all" label="All foods" dispatch={dispatch} />
          <ChipSelected tab={tab} value="my" label="My foods" dispatch={dispatch} />
        </div>
      ) : null}

      <p className="kicker">FOOD RESULTS</p>
      <div className="food-search-results">
        {shown.map((f) => (
          <button
            key={f.id}
            type="button"
            className="food-row search-result"
            onClick={() => selectFood(f)}
          >
            <span className="food-content">
              <span className="food-name">{f.name}</span>
              <span className="food-sub">{sourceLineFor(f)}</span>
            </span>
            <span className="food-kcal">
              <span>{f.per100g.energy == null ? "—" : String(Math.round(f.per100g.energy))}</span>
              <span className="food-kcal-unit">kcal</span>
            </span>
          </button>
        ))}
      </div>

      {hidden > 0 ? (
        <p className="food-search-more">
          Showing the first {shown.length} of {results.length} matches. Keep typing to narrow it down.
        </p>
      ) : null}

      {results.length === 0 ? (
        <section className="food-search-empty">
          <p className="strong">No foods match this search.</p>
          <p className="card-body">
            Try a different name or enter the label from your package.
          </p>
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => dispatch({ type: "openCustom" })}
            >
              Create a custom food
            </button>
          ) : null}
        </section>
      ) : (
        <>
          {!draft ? <p className="card-body muted-note">Choose a food to set its portion and meal.</p> : null}
          {!draft ? (
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => dispatch({ type: "openCustom" })}
            >
              Create a custom food
            </button>
          ) : null}
        </>
      )}

      <p className="food-search-note">Food amounts shown per 100 g.</p>
    </>
  );
}

function ChipSelected({
  tab,
  value,
  label,
  dispatch,
}: {
  tab: string;
  value: "all" | "my";
  label: string;
  dispatch: ReturnType<typeof useAppState>["dispatch"];
}) {
  return (
    <button
      type="button"
      className={`chip${tab === value ? " chip-selected" : ""}`}
      aria-pressed={tab === value ? "true" : "false"}
      onClick={() => dispatch({ type: "setSearchTab", tab: value })}
    >
      {label}
    </button>
  );
}
