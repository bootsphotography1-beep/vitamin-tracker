import { InlineReveal } from "../motion/InlineReveal";
import { useEffect, useMemo, useRef, useState } from "react";
import { FOODS } from "../../data/foods";
import { isLogTarget } from "../../lib/diaryMeals";
import { haptic } from "../../lib/haptics";
import { mealEntries, readMeal, scanMeal, validGrams, type MealReview } from "../../lib/localMeal";
import { type LogWhen } from "../../lib/logWhen";
import { scaleFood } from "../../lib/nutrition";
import { filterFoods } from "../../lib/search";
import { parseTypedWorkout, suggestExercises } from "../../lib/train/typedWorkout";
import { finishDraft, type Draft } from "../../lib/train/workout";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { useExitGhost } from "../motion/exitGhost";
import { Icon } from "../ui/Icon";
import { WhenControl } from "../v7/WhenControl";
import { WorkoutPreview } from "./WorkoutPreview";
import { useTraining } from "./TrainingContext";
import "./localLog.css";

type Review = { meal: MealReview; when: LogWhen } | { draft: Draft };

export function LocalLog({ workout }: { workout: boolean }) {
  const { state, dispatch } = useAppState();
  const { data, saveSession, today, show } = useTraining();
  const meals = useDiaryMeals();
  const [text, type] = useState("");
  const [review, setReview] = useState<Review>();
  const [error, report] = useState("");
  const [busy, setBusy] = useState("");
  const [submitted, setSubmitted] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const [options, setOptions] = useState<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const exit = useExitGhost<HTMLDivElement>("page", { scrollContainer: ".tr-scroll" });
  const input = text.split(workout ? /[;\n]/ : /[,;\n]|\band\s+/i).at(-1) ?? "";
  const query = workout ? input.trimStart() : input.trimStart().replace(/^\d+(?:\.\d+)?\s*(?:(?:kg|g|oz|cups?)\s+)?/i, "");
  const suggestions = useMemo(() => {
    if (query.endsWith(" ") || query.length < 2 || query.length > 36 || /\d/.test(query)) return [];
    return workout ? suggestExercises(query).slice(0, 3)
      : filterFoods(FOODS, query, "all").slice(0, 3).map(f => f.name);
  }, [query, workout]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, [!!review]);

  // WKWebView resizes the visible scroll area as the keyboard arrives. Keep
  // the first match reachable above the fixed review button without moving
  // the whole page or scrolling again for each character.
  const hasSuggestions = !!suggestions.length && !busy && !review;
  useEffect(() => {
    const input = field.current;
    const scroller = input?.parentElement;
    if (!hasSuggestions || !input || !options || !scroller || !window.ResizeObserver) return;
    const reveal = () => {
      const first = options.firstElementChild;
      if (!first || document.activeElement !== input) return;
      const overflow = first.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
      if (overflow > 0) scroller.scrollBy({ top: overflow + 8,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(scroller);
    // The grid clips the list until its opening transition finishes.
    scroller.addEventListener("transitionend", afterExpand);
    function afterExpand(event: TransitionEvent) {
      if (event.propertyName === "grid-template-rows") reveal();
    }
    input.addEventListener("focus", reveal);
    return () => {
      observer.disconnect();
      scroller.removeEventListener("transitionend", afterExpand);
      input.removeEventListener("focus", reveal);
    };
  }, [hasSuggestions, options]);

  useEffect(() => {
    if (!submitted) return;
    if (state.diary.some(entry => entry.id === submitted)) {
      haptic("success");
      show(null);
    } else {
      report("Couldn’t save this meal. Check device storage and retry.");
      setSubmitted("");
    }
  }, [submitted, state.diary, show]);

  async function prepare(source?: "camera" | "library") {
    if (busy) return;
    report("");
    field.current?.blur();
    setBusy(source ? "Checking photo…" : "Checking entry…");
    try {
      if (workout) {
        const result = parseTypedWorkout(text, data.settings.unit);
        if (!result.draft) { report(result.errors[0]); return; }
        setReview({ draft: result.draft });
      } else {
        const meal = source ? await scanMeal(source) : await readMeal(text.trim(), state.customFoods);
        if (meal) setReview({ meal, when: { meal: meal.meal, date: today, time: "" } });
      }
    } catch (err) {
      report(err instanceof Error ? err.message : "Couldn’t check this entry. Please try again.");
    } finally {
      setBusy("");
    }
  }

  function save() {
    if (!review || submitted) return;
    if ("draft" in review) {
      const session = finishDraft(review.draft);
      if (!session) { report("Check your weights and reps."); return; }
      if (!saveSession(session)) { report("Check device storage and try again."); return; }
      haptic("success");
      show("summary");
    } else {
      const entries = mealEntries(review.meal.items, review.when);
      if (!entries.length) return;
      setSubmitted(entries[0].id);
      dispatch({ type: "saveEntries", entries, land: true });
    }
  }

  const selected = review && "meal" in review ? review.meal.items.filter(i => i.selected) : [];
  const invalid = selected.some(i => !validGrams(i.grams));
  const disabled = !!submitted || (!workout && (!selected.length || invalid ||
    (review && "when" in review && !isLogTarget(meals.config, review.when.meal))));
  const title = review ? (workout ? "Review workout" : "Review meal") : workout ? "Type a workout" : "Quick log";
  return <div ref={exit} className="tr tr-full local-log" role="dialog" aria-modal="true" aria-label={title}>
    <header className="tr-between">
      <button className="tr-back" onClick={() => {
        if (review) { setReview(undefined); report(""); }
        else show(null);
      }}><Icon name="chevronLeft"/>{review ? "Back" : workout ? "Train" : "Today"}</button>
      {review && <button onClick={() => show(null)}>Cancel</button>}
    </header>
    <div className="tr-scroll" key={title}>
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {!review ? <>
        <p>{workout ? "One exercise per line. Include the weight for loaded lifts." : "Describe what you ate or choose a meal photo. Photos stay on your iPhone."}</p>
        {!workout && <div className="local-sources">
          <button disabled={!!busy} onClick={() => void prepare("camera")}><Icon name="camera"/>Take photo</button>
          <button disabled={!!busy} onClick={() => void prepare("library")}><Icon name="library"/>Library</button>
        </div>}
        <textarea ref={field} aria-label={workout ? "Workout details" : "What you ate"} value={text} maxLength={500}
          disabled={!!busy} autoComplete="off" spellCheck={false}
          placeholder={workout ? "Bench press 60kg 3x8\nPush-ups 2x10" : "2 eggs and a banana for breakfast"}
          onChange={e => { type(e.target.value); report(""); }}/>
        <InlineReveal>
          {hasSuggestions && <div ref={setOptions} className="local-options">
            {suggestions.map((name, i) => <button key={name + i} disabled={!!busy} onClick={() => {
              haptic("selection");
              type(text.slice(0, -query.length) + name.replaceAll(",", "") + " ");
              field.current?.focus();
            }}>{name}<Icon name="plus" size={16}/></button>)}
          </div>}
        </InlineReveal>
        {busy && <p className="local-feedback" role="status">{busy}</p>}
      </> : "draft" in review ? <WorkoutPreview draft={review.draft}/> : <>
        <div className="v7"><WhenControl testId="local-log-when" value={review.when}
          onChange={next => setReview({ ...review, when: { ...review.when, ...next } })}/></div>
        {review.meal.preview && <img className="local-preview" alt="Selected meal" src={review.meal.preview}/>}
        <p>{review.meal.photo ? "Photo estimates can be off. Choose the foods you see and check the grams." : "Check the matches and adjust portions in grams."}</p>
        {review.meal.items.map((item, index) => {
          const update = (change: Partial<typeof item>) => setReview({ ...review, meal: {
            ...review.meal, items: review.meal.items.map((p, i) => i === index ? { ...p, ...change } : p),
          } });
          const kcal = validGrams(item.grams) ? scaleFood(item.food, Number(item.grams)).energy : null;
          return <div key={index} className="local-item tr-card">
            <button role="checkbox" aria-checked={item.selected} onClick={() => { haptic("selection"); update({ selected: !item.selected }); }}>
              <i>{item.selected && <Icon name="check" size={16}/>}</i>
              <span>{item.food.name}<small>{item.food.qualifier && item.food.qualifier + " · "}{kcal != null && Math.round(kcal) + " kcal"}</small></span>
            </button>
            <label><input aria-label={item.food.name + " grams"} disabled={!item.selected} inputMode="decimal"
              value={item.grams} maxLength={7} aria-invalid={item.selected && !validGrams(item.grams)}
              onChange={e => update({ grams: e.target.value.replace(",", ".") })}/> g</label>
          </div>;
        })}
        {invalid && <p role="alert">Use a weight above 0 and up to 5,000 grams.</p>}
      </>}
      {error && <p className="local-feedback" role="alert">{error}</p>}
    </div>
    <button className="tr-primary" disabled={review ? disabled : !text.trim() || !!busy}
      onClick={() => review ? save() : void prepare()}>
      {review ? workout ? "Log workout" : "Log meal" : workout ? "Review workout" : "Review meal"}
    </button>
  </div>;
}
