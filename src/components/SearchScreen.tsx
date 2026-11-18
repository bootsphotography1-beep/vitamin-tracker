import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { customToFood } from "../lib/foods";
import { filterFoods } from "../lib/search";
import { ThemedIcon } from "./ui/ThemedIcon";

/** Add-food search over the offline starter catalogue and My foods. */
export function SearchScreen() {
  const { state, dispatch } = useAppState();
  const query = state.search.query;
  const tab = state.search.tab;

  const all = useMemo<Food[]>(() => [...state.customFoods.map(customToFood), ...FOODS], [state.customFoods]);
  const results = useMemo(() => filterFoods(all, query, tab), [all, query, tab]);

  return (
    <>
      <div className="screen-head">
        <p className="heading">Add food</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "closeSearch" })}>
          Cancel
        </button>
      </div>
      <p className="screen-sub">Find a food. Make it yours.</p>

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
            onChange={(e) => dispatch({ type: "setSearchQuery", query: e.target.value })}
            autoComplete="off"
          />
          {query.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() => dispatch({ type: "setSearchQuery", query: "" })}
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div className="chip-row">
        <ChipSelected tab={tab} value="all" label="All foods" dispatch={dispatch} />
        <ChipSelected tab={tab} value="my" label="My foods" dispatch={dispatch} />
      </div>

      <p className="kicker">FOOD RESULTS</p>
      {results.map((f) => (
        <button
          key={f.id}
          type="button"
          className="food-row search-result"
          onClick={() =>
            dispatch({
              type: "openPortion",
              target: { foodId: f.id, meal: "breakfast" },
            })
          }
        >
          <span className="food-content">
            <span className="food-name">{f.name}</span>
            <span className="food-sub">{f.source === "usda" ? "USDA · per 100 g" : "Your label · per serving"}</span>
          </span>
          <span className="food-kcal">
            <span>{f.per100g.energy == null ? "—" : String(Math.round(f.per100g.energy))}</span>
            <span className="food-kcal-unit">kcal</span>
          </span>
        </button>
      ))}
      {results.length === 0 && (
        <section className="card info-card">
          <p className="strong">Can’t find it?</p>
          <p className="card-body">Try another name, or add the nutrition label as a custom food.</p>
        </section>
      )}
      <p className="card-body muted-note">Choose a food to set its portion and meal.</p>
      <button
        type="button"
        className="btn btn-primary btn-full"
        onClick={() => dispatch({ type: "openCustom" })}
      >
        Create a custom food
      </button>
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
