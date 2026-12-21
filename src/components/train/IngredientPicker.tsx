import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { loadCatalog, loadedCatalogFoods } from "../../data/catalogAccess";
import type { Food } from "../../data/foodTypes";
import { FOODS } from "../../data/foods";
import { customToFood } from "../../lib/foods";
import { filterFoods } from "../../lib/search";
import { useAppState } from "../../state/AppStateContext";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";

export function IngredientPicker({ replace, onPick, onClose }: {
  replace?: string;
  onPick: (food: Food) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { state } = useAppState();
  const [foods, setFoods] = useState(() => loadedCatalogFoods() ?? FOODS);
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query.trim());
  useEffect(() => { void loadCatalog().then(setFoods).catch(() => {}); }, []);
  const catalog = useMemo(() => [...state.customFoods.filter(food => !food.archived && !food.quickMacro)
    .map(customToFood), ...foods], [foods, state.customFoods]);
  const matches = useMemo(() => term ? filterFoods(catalog, term, "all").slice(0, 8) : [], [catalog, term]);

  return <div className="review-search">
    <div>
      <input autoFocus aria-label={t("Find a food")} placeholder={replace ? t("Replace {food}", { food: replace }) : t("Find a food")}
        autoComplete="off" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}/>
      <button onClick={onClose} aria-label={t("Close food search")}><Icon name="close" size={16}/></button>
    </div>
    {term && !matches.length && <small>{t("No matches. Try another name.")}</small>}
    {matches.map(food => <button key={food.id} onClick={() => onPick(food)}>
      <span>{food.name}<small>{food.qualifier || food.brand || food.description}</small></span>
      <Icon name={replace ? "arrow" : "plus"} size={16}/>
    </button>)}
  </div>;
}
