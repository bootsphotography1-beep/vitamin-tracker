import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { inferMealSlotFromText } from "../../lib/voiceFoodLog";
import { isLogTarget } from "../../lib/diaryMeals";
import { amountLabel, persistFoods, rememberPortions, stepGrams } from "../../lib/gatewayFoods";
import { haptic } from "../../lib/haptics";
import { mealEntries, rememberTypedMeal, validGrams, type MealReview, type Portion } from "../../lib/localMeal";
import { whenLabel, type LogWhen } from "../../lib/logWhen";
import { scaleFood } from "../../lib/nutrition";
import { setVisibleInterval } from "../../lib/visibleInterval";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { NutrientDetails } from "../MealDetail";
import { InlineReveal } from "../motion/InlineReveal";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { Icon } from "../ui/Icon";
import { WhenControl } from "../v7/WhenControl";
import { IngredientPicker } from "./IngredientPicker";
import { ingredient, noteRows, scaleMeal, suggestedTitle, summarize, type Ingredient } from "./mealReviewModel";
import { PhotoLabels, PhotoNutrition } from "./PhotoNutrition";
import { useTraining } from "./TrainingContext";
import { msg, useT } from "../../i18n";
import "./mealReview.css";

const MACRO_LABELS = {
  calories: msg("Calories"),
  protein: msg("Protein"),
  carbs: msg("Carbs"),
  fiber: msg("Fiber"),
} as const;

interface Props {
  initialMeal: MealReview;
  source: "photo" | "typed";
  onBack?: () => void;
  onLogged: () => void;
  stale?: boolean;
  onCheck?: () => void;
  onRecheck?: () => void;
  onRetake?: () => void;
  caption?: string;
  onCaption?: (value: string) => void;
  busy?: boolean;
  message?: string;
}

function IngredientRow({ row, update, remove }: {
  row: Ingredient;
  update: (next: Portion) => void;
  remove: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [swap, setSwap] = useState(false);
  const { food, selected, grams } = row;
  const [primary, ...details] = food.name.split(", ");
  const qualifier = details.join(", ") || food.qualifier;
  const kcal = validGrams(grams) ? scaleFood(food, Number(grams)).energy : null;
  const step = (direction: -1 | 1) => {
    const next = stepGrams(row, direction);
    if (next && validGrams(next)) {
      haptic("selection");
      update({ ...row, grams: next });
    }
  };
  return <div className="local-item" data-origin={row.origin}>
    <div className="review-line">
      <button role="checkbox" aria-label={t("Include {food}", { food: food.name })} aria-checked={selected}
        onClick={() => { haptic("selection"); update({ ...row, selected: !selected }); }}>
        <i>{selected && <Icon name="check" size={16}/>}</i>
      </button>
      <button className="review-food" aria-expanded={open} aria-label={t("Edit {food}", { food: food.name })}
        onClick={() => { setOpen(!open); setSwap(false); }}>
        <span>{primary} <Icon name="chevronDown" size={16}/></span>
        <small>{[qualifier, kcal != null && Math.round(kcal) + " kcal", row.hint].filter(Boolean).join(" · ")}</small>
      </button>
      <label><input aria-label={t("{food} grams", { food: food.name })} disabled={!selected} inputMode="decimal"
        value={grams} maxLength={7} aria-invalid={selected && !validGrams(grams)}
        onFocus={e => e.currentTarget.select()}
        onChange={e => update({ ...row, grams: e.target.value.replace(",", ".") })}/>g</label>
      <button aria-label={t("Remove {food}", { food: food.name })} onClick={remove}><Icon name="minus" size={16}/></button>
    </div>
    <InlineReveal>{open && <div className="review-edit">
      <div className="local-amount" role="group" aria-label={t("How much {food}", { food: food.name })}>
        <button aria-label={row.countable ? t("One piece less") : t("Less")} disabled={!selected || !validGrams(stepGrams(row, -1) ?? "")}
          onClick={() => step(-1)}><Icon name="minus" size={16}/></button>
        <output aria-live="polite">{row.countable ? amountLabel(row) : validGrams(grams) ? grams + " g" : "—"}</output>
        <button aria-label={row.countable ? t("One piece more") : t("More")} disabled={!selected || !validGrams(stepGrams(row, 1) ?? "")}
          onClick={() => step(1)}><Icon name="plus" size={16}/></button>
      </div>
      {!swap && <button className="review-swap" onClick={() => setSwap(true)}>{t("Replace food")}</button>}
      {swap && <IngredientPicker replace={food.name} onClose={() => setSwap(false)} onPick={next => {
        update({ food: next, grams: validGrams(grams) ? grams : "100", selected: true });
        setSwap(false);
        setOpen(false);
      }}/>}
    </div>}</InlineReveal>
  </div>;
}

export function MealReviewScreen({ initialMeal, source, onBack, onLogged, stale, onCheck, onRecheck, onRetake, caption, onCaption, busy, message }: Props) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const { today } = useTraining();
  const { profile } = useNutritionProfile();
  const meals = useDiaryMeals();
  const photo = source === "photo";
  const sheet = useRef<HTMLDivElement>(null);
  const [fixing, setFixing] = useState(() => photo && (!initialMeal.items.some(row => row.selected)
    || initialMeal.items.some(row => row.selected && !validGrams(row.grams))));
  const targetRow = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const panel = sheet.current;
    if (!panel) return;
    const index = targetRow.current;
    const target = index == null ? null : panel.querySelectorAll<HTMLButtonElement>(".review-food")[index];
    targetRow.current = undefined;
    (target ?? panel).focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [fixing]);
  const [expanded, setExpanded] = useState(false);
  const [whenOverride, setWhenOverride] = useState<Partial<LogWhen>>({});
  const [now, setNow] = useState(() => new Date());
  // The inferred meal slot follows the clock; the tick rests while the page is
  // hidden, runs once on return, and only moves the clock when the minute did
  // (the slot inference is minute-granular, so a same-minute tick changes
  // nothing and must not re-render).
  useEffect(() => {
    if (photo || whenOverride.meal) return;
    return setVisibleInterval(() => {
      setNow((prev) => {
        const next = new Date();
        return Math.floor(next.getTime() / 60_000) === Math.floor(prev.getTime() / 60_000) ? prev : next;
      });
    }, 60_000);
  }, [photo, whenOverride.meal]);
  const when: LogWhen = { date: today, time: "", meal: photo ? initialMeal.meal
    : inferMealSlotFromText(initialMeal.typed ?? "", now, meals.config), ...whenOverride };
  const [baseRows, setBaseRows] = useState(() => noteRows(initialMeal.items));
  const [quantity, setQuantity] = useState(1);
  const rows = scaleMeal(baseRows, quantity);
  function setRows(next: Ingredient[]) {
    // A manual edit defines a new whole meal using the weights shown in the editor.
    setBaseRows(next);
    setQuantity(1);
  }
  const nextKey = useRef(0);
  const [removed, setRemoved] = useState<Array<{ row: Ingredient; index: number }>>([]);
  useLayoutEffect(() => {
    if (!photo) setBaseRows(previous => noteRows(initialMeal.items, previous, removed.map(item => item.row)));
  }, [initialMeal, photo]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [recipeId] = useState(() => "recipe-" + crypto.randomUUID());
  const liked = state.customRecipes.some(recipe => recipe.id === recipeId);
  const { chosen, invalid, partial, nutrition } = summarize(rows, when.meal, profile);
  const title = name.trim() || suggestedTitle(rows);
  const disabled = busy || !!submitted || !chosen.length || invalid || !isLogTarget(meals.config, when.meal);
  const storageError = t("Couldn’t save this meal. Check device storage and retry.");

  function saveRecipe() {
    dispatch({ type: "saveCustomRecipe", recipe: {
      id: recipeId, name: title, createdAt: Date.now(), servings: 1,
      ingredients: chosen.map(({ food, grams }) => ({ foodId: food.id, name: food.name, grams: Number(grams) })),
    } });
  }

  function favorite() {
    haptic("selection");
    setError("");
    if (liked) dispatch({ type: "removeCustomRecipe", id: recipeId });
    else if (persistFoods(chosen.map(row => row.food))) saveRecipe();
    else setError(storageError);
  }

  function log() {
    if (disabled || stale) return;
    const entries = mealEntries(chosen, when);
    if (!entries.length) return;
    if (!persistFoods(chosen.map(row => row.food))) { setError(storageError); return; }
    if (name.trim()) entries.forEach(entry => { entry.mealTitle = title; });
    if (liked) saveRecipe();
    setSubmitted(entries[0].id);
    dispatch({ type: "saveEntries", entries, land: true });
  }

  useEffect(() => {
    if (!submitted) return;
    if (!state.diary.some(entry => entry.id === submitted)) {
      setError(storageError);
      setSubmitted("");
      return;
    }
    rememberPortions(chosen.flatMap(row => row.historyKey && row.estimated != null
      ? [{ key: row.historyKey, estimated: row.estimated, grams: Number(row.historyGrams ?? row.grams) }] : []));
    if (initialMeal.typed) rememberTypedMeal(initialMeal.typed, chosen);
    haptic("success");
    onLogged();
  }, [submitted, state.diary]);

  function remove(index: number) {
    haptic("selection");
    setRemoved([...removed, { row: rows[index], index }]);
    setRows(rows.filter((_, i) => i !== index));
  }

  function undo() {
    const last = removed.at(-1);
    if (!last) return;
    const restored = rows.slice();
    restored.splice(last.index, 0, last.row);
    setRows(restored);
    setRemoved(removed.slice(0, -1));
  }

  const context = <div className="review-context">
    <WhenControl variant="summary" testId="local-log-when" value={when}
      onChange={next => setWhenOverride(current => ({ ...current, ...next }))}/>
    {photo && <span>· {whenLabel(when.date, when.time)}</span>}
  </div>;

  const feedback = <>
    {removed.length > 0 && <div className="review-undo" role="status">
      <span>{t("{food} removed", { food: removed.at(-1)?.row.food.name ?? "" })}</span><button onClick={undo}>{t("Undo")}</button>
    </div>}
    {invalid && <p role="alert">{t("Use a weight above 0 and up to 5,000 grams.")}</p>}
    {(error || message) && <p role="alert">{error || message}</p>}
  </>;

  const heart = <button className="mc-icon-btn mc-heart" aria-label={liked ? t("Remove from saved meals") : t("Save meal")}
    aria-pressed={liked} disabled={!liked && (disabled || stale)} onClick={favorite}><Icon name="heart" size={20}/></button>;
  const titleRow = <div className="review-title">
        {editing ? <input aria-label={t("Meal title")} autoFocus maxLength={80} value={name}
          onFocus={e => e.currentTarget.select()} onChange={e => setName(e.target.value)}
          onBlur={() => setEditing(false)} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}/>
          : <h2><button aria-label={t("Edit meal title")} onClick={() => { setName(title); setEditing(true); }}>
            {title} <Icon name="edit" size={16}/></button></h2>}
        {!photo && heart}
      </div>;
  const details = <div className={photo ? "mc-detail-copy" : "review-inline"}>
      {photo ? <div className="review-edit-meta">
        {context}
        {nutrition.calories != null && <b>{nutrition.calories} kcal</b>}
      </div> : <>
        {titleRow}
        {(when.date !== today || when.time) && <p className="mc-detail-meta">{whenLabel(when.date, when.time)}</p>}
        <NutrientDetails coverage={nutrition.coverage}/>
      </>}
      {partial && <small>{t("Some foods have no calorie data.")}</small>}
      {initialMeal.notice && <p role="status">{initialMeal.notice}</p>}
      <div className="review-add">
        <h3>{photo ? t("Ingredients") : t("Foods")}</h3>
        <button aria-label={t("Add food")} onClick={() => setAdding(!adding)}><Icon name="plus" size={16}/>{t("Add")}</button>
      </div>
      <InlineReveal>{adding && <IngredientPicker onClose={() => setAdding(false)} onPick={food => {
        const grams = String(food.servings[0]?.grams || 100);
        setRows([{ ...ingredient({ food, grams, selected: true }, "added-" + nextKey.current++), added: true }, ...rows]);
        setAdding(false);
      }}/>}</InlineReveal>
      {rows.map((row, index) => <IngredientRow key={row.key} row={row} remove={() => remove(index)}
        update={next => setRows(rows.map(item => item === row ? {
          ...ingredient(next, row.key), added: row.added,
          historyGrams: next.grams === row.grams && next.food === row.food ? row.historyGrams : undefined,
        } : item))}/>)}
      {!rows.length && <small>{t("Add a food to log this meal.")}</small>}
      <InlineReveal>{!!initialMeal.hidden?.length && <section className="local-hidden" aria-labelledby="local-hidden-title">
        <h3 id="local-hidden-title">{t("Anything cooked in or added?")}</h3>
        <div className="local-chips">
          {initialMeal.hidden.map(prompt => {
            const index = rows.findIndex(row => row.historyKey === prompt.row.historyKey);
            return <button key={prompt.key} aria-pressed={index >= 0} title={prompt.reason} onClick={() => {
              if (index >= 0) remove(index);
              else {
                // Re-adding an extra also consumes its pending Undo.
                setRemoved(removed.filter(item => item.row.historyKey !== prompt.row.historyKey));
                setRows([...rows, ingredient({ ...prompt.row, selected: true }, "hidden-" + nextKey.current++)]);
              }
            }}><Icon name={index >= 0 ? "check" : "plus"} size={16}/>{prompt.label}<small>{prompt.portion}</small></button>;
          })}
        </div>
      </section>}</InlineReveal>
      {photo && onRecheck && onCaption && <label className="local-note">
        <span>{t("Note for reanalysis")} <small>{t("Optional")}</small></span>
        <input value={caption} maxLength={140} disabled={busy} autoComplete="off"
          placeholder={t("Cooked in 1 tbsp olive oil")} onChange={e => onCaption(e.target.value)}/>
      </label>}
      {photo && <div className="review-photo-actions">
        <button disabled={busy} onClick={onRetake}><Icon name="camera" size={16}/>{t("Retake")}</button>
        {onRecheck && <button disabled={busy} onClick={onRecheck}><Icon name="syncing" size={16}/>{t("Reanalyze")}</button>}
      </div>}
    </div>;

  if (!photo) return <section className="meal-review review-typed" aria-label={t("Meal tab")}>
    <div className="tab-head">
      {context}
      <button className="tab-count" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span key={chosen.length} aria-live="polite">{t("{count, plural, one {# food} other {# foods}}", { count: chosen.length })}</span>
        <Icon name={expanded ? "chevronDown" : "chevronUp"} size={16}/>
      </button>
      <button className="tab-done" disabled={stale ? busy || !onCheck : disabled} onClick={stale ? onCheck : log}>
        {stale && onCheck ? t("Check") : t("Done")}
      </button>
    </div>
    <button className="review-macros" aria-label={expanded ? t("Hide foods") : t("Review foods")}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {(["calories", "protein", "carbs", "fiber"] as const).map(key =>
        <span key={key}><b>{nutrition[key] == null ? "—" : nutrition[key] + (key === "calories" ? "" : " g")}</b>
          {t(MACRO_LABELS[key])}</span>)}
    </button>
    <InlineReveal>{expanded && details}</InlineReveal>
    {feedback}
  </section>;

  function switchView(edit: boolean, index?: number) {
    haptic("selection");
    targetRow.current = index;
    setFixing(edit);
    setAdding(false);
  }

  const less = quantity === 1 ? 0.5 : quantity - 1;
  const more = quantity === 0.5 ? 1 : quantity + 1;
  function changeQuantity(next: number) {
    haptic("selection");
    setQuantity(next);
  }

  return <section className="meal-review review-photo" data-fixing={fixing} aria-label={t("Review meal")}>
    <header className={initialMeal.preview ? "mc-detail-hero" : "review-no-photo"}>
      {initialMeal.preview && <img className="mc-recipe-photo local-preview" alt={t("Selected meal")} src={initialMeal.preview}/>}
      <button className="mc-icon-btn mc-back" aria-label={t("Back")} disabled={busy} onClick={onBack}><Icon name="chevronLeft" size={24}/></button>
      {heart}
      {initialMeal.preview && !fixing && <PhotoLabels rows={rows} onEdit={index => switchView(true, index)}/>}
    </header>
    <div className="photo-sheet" ref={sheet} tabIndex={-1} role="region" aria-label={t("Edit scanned meal")}>
      <div className="mc-detail-scroll" key={String(fixing)}>
        {fixing ? details : <div className="mc-detail-copy photo-summary">
          {context}
          <div className="photo-heading">
            {titleRow}
            {!editing && <div role="group" aria-label={t("Meal quantity")} className="meal-quantity">
              <button aria-label={t("Decrease meal quantity")} onClick={() => changeQuantity(less)}
                disabled={less <= 0 || scaleMeal(baseRows, less).some(row => row.selected && !validGrams(row.grams))}>
                <Icon name="minus" size={16}/>
              </button>
              <output aria-live="polite">{quantity === 0.5 ? "½" : quantity}</output>
              <button aria-label={t("Increase meal quantity")} onClick={() => changeQuantity(more)}
                disabled={scaleMeal(baseRows, more).some(row => row.selected && !validGrams(row.grams))}>
                <Icon name="plus" size={16}/>
              </button>
            </div>}
          </div>
          <PhotoNutrition nutrition={nutrition} onEdit={() => switchView(true)}/>
          {partial && <small>{t("Some foods have no calorie data.")}</small>}
          {initialMeal.notice && <p role="status">{initialMeal.notice}</p>}
        </div>}
      </div>
      <footer className="review-footer">
        {feedback}
        <div className="photo-actions">
          <button disabled={busy || (fixing && (!chosen.length || invalid))} onClick={() => switchView(!fixing)}>
            <Icon name={fixing ? "chevronLeft" : "spark"} size={16}/>{fixing ? t("Summary") : t("Fix results")}
          </button>
          <button className="mc-log-recipe" disabled={disabled} onClick={log}
            aria-description={t("Log to {meal}", { meal: meals.nameOf(when.meal) })}>
            {busy ? t("Checking…") : t("Done")}
          </button>
        </div>
      </footer>
    </div>
  </section>;
}
