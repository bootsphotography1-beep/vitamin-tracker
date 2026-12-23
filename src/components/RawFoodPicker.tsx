import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useT } from "../i18n";
import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { customToFood } from "../lib/foods";
import { MAX_RAW_RESULTS, rawPickerResults } from "../lib/rawFood";
import type { CustomFood } from "../lib/storage";
import { useSearchSubmit } from "./search/useSearchSubmit";
import { Icon } from "./ui/Icon";
import { MotionSheet } from "./motion/MotionSheet";

/** The line under a name, unless the name already says it ("Oat bran, raw"). */
function detail(food: Food): string | undefined {
  const text = food.qualifier || food.brand;
  return text && !food.name.toLowerCase().includes(text.toLowerCase()) ? text : undefined;
}

/** Search for the raw food a custom food starts from: the catalogue and the person's own foods, raw ones first. */
export function RawFoodPicker({ open, customFoods, onPick, onClose }: {
  open: boolean;
  customFoods: CustomFood[];
  onPick: (food: Food) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [catalog, setCatalog] = useState(loadedCatalogFoods);
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  useEffect(() => {
    if (!open || catalog) return;
    let active = true;
    void loadCatalog()
      .then((loaded) => {
        if (active) setCatalog(loaded);
      })
      .catch(() => {
        // Keep the curated and own foods if the catalogue fails to load.
      });
    return () => {
      active = false;
    };
  }, [open, catalog]);

  const own = useMemo(
    () => customFoods.filter((c) => !c.quickMacro && !c.archived).map(customToFood),
    [customFoods],
  );
  // Nothing is searched while the sheet is shut; the last list stays up while it slides away.
  const [wanted, setWanted] = useState(open);
  if (open && !wanted) setWanted(true);
  const matches = useMemo(
    () => (wanted ? rawPickerResults(own, catalog ?? FOODS, term, FOODS, Infinity) : []),
    [wanted, own, catalog, term],
  );
  const search = useSearchSubmit({ query, preview: MAX_RAW_RESULTS, total: () => matches.length });
  const results = matches.slice(0, search.limit);

  return (
    <MotionSheet
      open={open}
      onClose={onClose}
      size="tall"
      className="raw-picker"
      aria-label={t("Start from a raw food")}
      data-testid="raw-picker"
    >
      <div className="raw-picker-head">
        <h2 className="raw-picker-title">{t("Start from a raw food")}</h2>
        <button type="button" className="mike-close-btn" aria-label={t("Close")} onClick={onClose}>
          <Icon name="close" size={20} />
        </button>
      </div>
      <input
        type="search"
        className="mike-ing-search raw-picker-search"
        placeholder={t("Search foods…")}
        aria-label={t("Find a food")}
        autoComplete="off"
        enterKeyHint="search"
        value={query}
        onKeyDown={search.onKeyDown}
        onChange={(e) => setQuery(e.target.value)}
      />
      {results.length === 0 && term.trim() ? <p className="raw-picker-none">{t("No matches. Try another name.")}</p> : null}
      <div className="raw-picker-results">
        {results.map((food) => (
          <button
            key={food.id}
            type="button"
            className="mike-ing-result raw-picker-result"
            data-testid={`raw-pick-${food.id}`}
            onClick={() => onPick(food)}
          >
            <span className="raw-picker-name">
              {food.name}
              {detail(food) ? <small>{detail(food)}</small> : null}
            </span>
            <span className="raw-picker-kcal">
              {food.per100g.energy != null ? `${Math.round(food.per100g.energy)} kcal / 100 g` : "—"}
            </span>
          </button>
        ))}
        {search.more()}
      </div>
    </MotionSheet>
  );
}
