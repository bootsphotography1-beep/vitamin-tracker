import { InlineReveal } from "../motion/InlineReveal";
import { useEffect, useMemo, useRef, useState } from "react";
import { FOODS } from "../../data/foods";
import { isLogTarget } from "../../lib/diaryMeals";
import { haptic } from "../../lib/haptics";
import { capturePhoto, checkPhoto, mealEntries, readMeal, rememberTypedMeal, scanMeal, validGrams, type MealReview, type PhotoCapture } from "../../lib/localMeal";
import { gatewayAvailable, typeLog } from "../../lib/llmGateway";
import { amountLabel, persistFoods, rememberPortions, stepGrams } from "../../lib/gatewayFoods";
import { type LogWhen } from "../../lib/logWhen";
import { scaleFood } from "../../lib/nutrition";
import { filterFoods } from "../../lib/search";
import { parseTypedWorkout, suggestExercises } from "../../lib/train/typedWorkout";
import { finishDraft, type Draft } from "../../lib/train/workout";
import { DEFAULT_VIEW, type FrameView } from "../../lib/plateFrame";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { useExitGhost } from "../motion/exitGhost";
import { Icon } from "../ui/Icon";
import { WhenControl } from "../v7/WhenControl";
import { WorkoutPreview } from "./WorkoutPreview";
import { PlateFramer } from "./PlateFramer";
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
  const [photo, setPhoto] = useState<PhotoCapture>();
  const [caption, setCaption] = useState("");
  const [frame, setFrame] = useState<FrameView>(DEFAULT_VIEW);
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
  }, [!!review, !!photo]);

  // WKWebView resizes the visible scroll area as the keyboard arrives. Keep
  // the first match reachable above the fixed review button without moving
  // the whole page or scrolling again for each character.
  const hasSuggestions = !!suggestions.length && !busy && !review && !photo;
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
        let result = parseTypedWorkout(text, data.settings.unit);
        if (!result.draft && gatewayAvailable()) {
          // The gateway only splits the line; Mike's exercise library still matches every name.
          const reply = await typeLog(text.trim()).catch(() => null);
          const lines = reply?.exercises.map(e => e.name + (e.weight_kg > 0 ? " " + e.weight_kg + "kg" : "") + " " + e.sets + "x" + e.reps) ?? [];
          if (lines.length) {
            const retry = parseTypedWorkout(lines.join("\n"), data.settings.unit);
            if (retry.draft) result = retry;
          }
        }
        if (!result.draft) { report(result.errors[0]); return; }
        setReview({ draft: result.draft });
      } else if (source && gatewayAvailable()) {
        const captured = await capturePhoto(source);
        if (captured) { setCaption(""); setFrame(DEFAULT_VIEW); setPhoto(captured); }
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

  async function check() {
    if (!photo || busy) return;
    report("");
    setBusy("Checking photo…");
    try {
      const meal = await checkPhoto(photo, caption, frame);
      setPhoto(undefined);
      setReview({ meal, when: { meal: meal.meal, date: today, time: "" } });
    } catch (err) {
      report(err instanceof Error ? err.message : "Couldn’t check this photo. Please try again.");
    } finally {
      setBusy("");
    }
  }

  function toggleHidden(key: string) {
    if (!review || !("meal" in review)) return;
    const prompt = review.meal.hidden?.find(p => p.key === key);
    if (!prompt) return;
    haptic("selection");
    const has = review.meal.items.some(i => i.historyKey === prompt.row.historyKey);
    const items = has ? review.meal.items.filter(i => i.historyKey !== prompt.row.historyKey)
      : [...review.meal.items, { ...prompt.row, selected: true }];
    setReview({ ...review, meal: { ...review.meal, items } });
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
      const chosen = review.meal.items.filter(i => i.selected);
      if (!persistFoods(chosen.map(i => i.food))) { report("Couldn’t save this meal. Check device storage and retry."); return; }
      rememberPortions(chosen.flatMap(i => i.historyKey && i.estimated != null ? [{ key: i.historyKey, estimated: i.estimated, grams: Number(i.grams) }] : []));
      if (review.meal.typed) rememberTypedMeal(review.meal.typed, chosen);
      setSubmitted(entries[0].id);
      dispatch({ type: "saveEntries", entries, land: true });
    }
  }

  const selected = review && "meal" in review ? review.meal.items.filter(i => i.selected) : [];
  const invalid = selected.some(i => !validGrams(i.grams));
  const disabled = !!submitted || (!workout && (!selected.length || invalid ||
    (review && "when" in review && !isLogTarget(meals.config, review.when.meal))));
  const title = review ? (workout ? "Review workout" : "Review meal") : photo ? "Add a note" : workout ? "Type a workout" : "Quick log";
  const added = new Set(review && "meal" in review ? review.meal.items.map(i => i.historyKey) : []);
  return <div ref={exit} className="tr tr-full local-log" role="dialog" aria-modal="true" aria-label={title}>
    <header className="tr-between">
      <button className="tr-back" onClick={() => {
        if (review) { setReview(undefined); report(""); }
        else if (photo) { if (!busy) { setPhoto(undefined); report(""); } }
        else show(null);
      }}><Icon name="chevronLeft"/>{review || photo ? "Back" : workout ? "Train" : "Today"}</button>
      {(review || photo) && <button onClick={() => show(null)}>Cancel</button>}
    </header>
    <div className="tr-scroll" key={title}>
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {photo && !review ? <>
        {photo.framed ? (photo.upload ?? photo.preview) && <img className="plate-frame-still" alt="Selected meal" src={photo.upload ?? photo.preview}/>
          : (photo.upload ?? photo.preview) && <PlateFramer key={photo.upload ?? photo.preview} src={(photo.upload ?? photo.preview)!}
            view={frame} onView={setFrame} disabled={!!busy}/>}
        <p>Mike checks the photo and looks up each food in USDA data. You confirm the portions next.</p>
        <label className="local-note">
          <span>Note <small>Optional</small></span>
          <input value={caption} maxLength={140} disabled={!!busy} autoComplete="off"
            placeholder="Cooked in 1 tbsp olive oil, half the rice" onChange={e => setCaption(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") void check(); }}/>
        </label>
        {busy && <p className="local-feedback" role="status">{busy}</p>}
      </> : !review ? <>
        <p>{workout ? "One exercise per line. Include the weight for loaded lifts." : (gatewayAvailable() ? "Describe what you ate or choose a meal photo." : "Describe what you ate or choose a meal photo. Photos stay on your iPhone.")}</p>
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
        {review.meal.notice && <p className="local-feedback" role="status">{review.meal.notice}</p>}
        <p>{review.meal.photo ? "Photo estimates can be off. Choose the foods you see and check the grams." : "Check the matches and adjust portions in grams."}</p>
        {review.meal.items.map((item, index) => {
          const update = (change: Partial<typeof item>) => setReview({ ...review, meal: {
            ...review.meal, items: review.meal.items.map((p, i) => i === index ? { ...p, ...change } : p),
          } });
          const kcal = validGrams(item.grams) ? scaleFood(item.food, Number(item.grams)).energy : null;
          return <div key={item.historyKey ?? index} className="local-item tr-card" data-origin={item.origin}>
            <button role="checkbox" aria-checked={item.selected} onClick={() => { haptic("selection"); update({ selected: !item.selected }); }}>
              <i>{item.selected && <Icon name="check" size={16}/>}</i>
              <span>{item.food.name}<small>{item.food.qualifier && item.food.qualifier + " · "}{kcal != null && Math.round(kcal) + " kcal"}{item.hint && " · " + item.hint}</small></span>
            </button>
            <label><input aria-label={item.food.name + " grams"} disabled={!item.selected} inputMode="decimal"
              value={item.grams} maxLength={7} aria-invalid={item.selected && !validGrams(item.grams)}
              onChange={e => update({ grams: e.target.value.replace(",", ".") })}/> g</label>
            {item.unitGrams != null && (() => {
              const less = stepGrams(item, -1), more = stepGrams(item, 1);
              const step = (grams: string | null) => { if (grams == null) return; haptic("selection"); update({ grams }); };
              return <div className="local-amount" role="group" aria-label={"How much " + item.food.name}>
                <button aria-label={item.countable ? "One piece less" : "Less"} disabled={!item.selected || less == null} onClick={() => step(less)}><Icon name="minus" size={20}/></button>
                <output aria-live="polite">{amountLabel(item)}</output>
                <button aria-label={item.countable ? "One piece more" : "More"} disabled={!item.selected || more == null} onClick={() => step(more)}><Icon name="plus" size={20}/></button>
              </div>;
            })()}
          </div>;
        })}
        <InlineReveal>
          {!!review.meal.hidden?.length && <section className="local-hidden tr-card" aria-labelledby="local-hidden-title">
            <h2 id="local-hidden-title">Anything cooked in or added?</h2>
            <p>Oils, butter, dressings and sauces are easy to miss in a photo.</p>
            <div className="local-chips">
              {review.meal.hidden.map(prompt => <button key={prompt.key} aria-pressed={added.has(prompt.row.historyKey)}
                title={prompt.reason} onClick={() => toggleHidden(prompt.key)}>
                <Icon name={added.has(prompt.row.historyKey) ? "check" : "plus"} size={16}/>{prompt.label}<small>{prompt.portion}</small>
              </button>)}
            </div>
          </section>}
        </InlineReveal>
        {invalid && <p role="alert">Use a weight above 0 and up to 5,000 grams.</p>}
      </>}
      {error && <p className="local-feedback" role="alert">{error}</p>}
    </div>
    <button className="tr-primary" disabled={review ? disabled : photo ? !!busy : !text.trim() || !!busy}
      onClick={() => review ? save() : photo ? void check() : void prepare()}>
      {review ? workout ? "Log workout" : "Log meal" : photo ? "Check photo" : workout ? "Review workout" : "Review meal"}
    </button>
  </div>;
}
