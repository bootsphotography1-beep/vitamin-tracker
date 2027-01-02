import { mealPhotosEnabled } from "../../lib/mikeFeatures";
import { MikeProPaywall } from "../premium/MikeProPaywall";
import { UNAVAILABLE_MESSAGES } from "../../lib/premiumGate";
import { usePremiumOptional } from "../../state/PremiumContext";
import { InlineReveal } from "../motion/InlineReveal";
import { useEffect, useMemo, useRef, useState } from "react";
import { FOODS } from "../../data/foods";
import { defaultLogMeal } from "../../lib/diaryMeals";
import { haptic } from "../../lib/haptics";
import { capturePhoto, checkPhoto, isAbortError, readMeal, scanMeal, type MealReview, type PhotoCapture } from "../../lib/localMeal";
import { requestAiConsent } from "../../lib/aiConsent";
import { gatewayAvailable, photoGatewayAvailable, typeLog } from "../../lib/llmGateway";
import { filterFoods } from "../../lib/search";
import { parseTypedWorkout, suggestExercises } from "../../lib/train/typedWorkout";
import { finishDraft, type Draft } from "../../lib/train/workout";
import { sessionDurationLabel } from "../../lib/train/stats";
import { DEFAULT_VIEW, type FrameView } from "../../lib/plateFrame";
import { useAppState } from "../../state/AppStateContext";
import { useExitGhost } from "../motion/exitGhost";
import { Icon } from "../ui/Icon";
import { WorkoutPreview } from "./WorkoutPreview";
import { PlateFramer } from "./PlateFramer";
import { useTraining } from "./TrainingContext";
import { MealReviewScreen } from "./MealReviewScreen";
import { NoteDictation } from "./NoteDictation";
import { historyBoost, parseSupplementQuery, searchSupplements, supplementHistory, supplementRowDose, formatSupplementDose, type SupplementResult } from "../../lib/supplements";
import { openSupplementSheet } from "../../lib/supplements/sheetStore";
import { useT } from "../../i18n";
import "./localLog.css";
import "../../styles/log-supplement.css";

type Review = { meal: MealReview } | { draft: Draft };

export function LocalLog({ workout }: { workout: boolean }) {
  const t = useT();
  const { state } = useAppState();
  const { data, saveSession, show, premium, backLabel, health, today } = useTraining();
  const [attachTo, setAttachTo] = useState<string>();
  const targets = workout && health ? [...health.byId.values()].filter(({ session }) =>
    session.date === today && !data.sessions.some(s => s.id === session.id)) : [];
  const [showPhotoOffer, setShowPhotoOffer] = useState(false);
  // Upgrades on sale (`paywall_enabled`): photo logging offers Mike Pro. Off: a calm note instead.
  const sell = Boolean(usePremiumOptional()?.paywallEnabled);
  const [text, type] = useState("");
  const [review, setReview] = useState<Review>();
  const [error, report] = useState("");
  const [busy, setBusy] = useState("");
  const [listening, setListening] = useState(false);
  const [unmatched, setUnmatched] = useState(false);
  const [analysis, setAnalysis] = useState(0);
  const meal = review && "meal" in review ? review.meal : undefined;
  const [photo, setPhoto] = useState<PhotoCapture>();
  const photoSrc = photo?.upload ?? photo?.preview;
  const notepad = !workout && !photo && !meal?.photo;
  const stale = !!meal && meal.typed !== text.trim();
  const [caption, setCaption] = useState("");
  const [frame, setFrame] = useState<FrameView>(DEFAULT_VIEW);
  const field = useRef<HTMLTextAreaElement>(null);
  const [options, setOptions] = useState<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const exit = useExitGhost<HTMLDivElement>("page", { scrollContainer: ".tr-scroll, .mc-detail-scroll" });
  // Each async operation gets a generation id and an AbortController. Starting a
  // new operation or leaving the screen aborts the previous one, and every await
  // checks the generation and the signal before touching state so a late resolve
  // never overwrites a newer retake, edit, or cancel.
  const op = useRef<{ id: number; controller: AbortController } | null>(null);
  // Created lazily: useRef's argument is evaluated on every render, and an
  // AbortController built there would be thrown away on all but the first.
  function currentOp() {
    if (!op.current) op.current = { id: 0, controller: new AbortController() };
    return op.current;
  }
  function beginOp() {
    const previous = currentOp();
    previous.controller.abort();
    const next = { id: previous.id + 1, controller: new AbortController() };
    op.current = next;
    return next;
  }
  function isCurrent(id: number) {
    const current = op.current;
    // The signal matters as much as the id: abortOp aborts without bumping the id,
    // so a stale continuation (a swallowed typeLog rejection, the camera error
    // fallback) must also check that its operation was never cancelled.
    return current !== null && current.id === id && !current.controller.signal.aborted;
  }
  function abortOp() {
    currentOp().controller.abort();
    // A cancel leaves no operation in flight, so nothing may keep the screen busy.
    setBusy("");
  }
  // Abort in-flight work when the screen unmounts or the mode switches; one effect
  // covers both, because its cleanup runs on a mode change and on unmount.
  useEffect(() => () => abortOp(), [workout]);
  const input = text.split(workout ? /[;\n]/ : /[,;\n]|\band\s+/i).at(-1) ?? "";
  const query = workout ? input.trimStart() : input.trimStart().replace(/^\d+(?:\.\d+)?\s*(?:(?:kg|g|oz|cups?)\s+)?/i, "");
  const suggestions = useMemo(() => {
    if (query.endsWith(" ") || query.length < 2 || query.length > 36 || /\d/.test(query)) return [];
    return workout ? suggestExercises(query).slice(0, 3)
      : filterFoods(FOODS, query, "all").slice(0, 3).map(f => f.name);
  }, [query, workout]);

  // A supplement typed in the note ("vitamin d3 5000 iu") is offered to Log Supplement, which logs it on its own
  // row with its dose and unit instead of reading it as food. Only a strong name match is offered, ranked by
  // what this person logs most; digits are fine here (D3, 5000 IU).
  const [supplementLogged, setSupplementLogged] = useState("");
  // `?? []`: a partial state (tests mock only what the note needs) has no diary.
  const supplementPast = useMemo(() => supplementHistory(state.diary ?? []), [state.diary]);
  const supplementFragment = notepad ? input.trim() : "";
  const supplementMatches = useMemo(() => {
    if (supplementFragment.length < 3 || supplementFragment.length > 60) return [];
    if (parseSupplementQuery(supplementFragment).text.length < 3) return [];
    return searchSupplements(supplementFragment, { history: supplementPast, limit: 2 })
      .filter(r => r.score - historyBoost(r.history?.count ?? 0) >= 66);
  }, [supplementFragment, supplementPast]);
  const showSupplements = supplementMatches.length > 0 && !busy && !photo && !listening;

  function logSupplement(result?: SupplementResult) {
    haptic("selection");
    const note = text;
    const fragment = input;
    openSupplementSheet({
      source: "quick-log",
      query: result ? supplementFragment : "",
      pickKey: result?.key,
      onLogged: entry => {
        // Take the logged supplement out of the note, so the rest is still read as food.
        if (result && fragment && note.endsWith(fragment)) {
          editNote(note.slice(0, note.length - fragment.length).replace(/(?:[,;\n]|\band)\s*$/i, "").trimEnd());
        }
        setSupplementLogged(t("{name} · {dose}", { name: entry.name, dose: supplementRowDose(entry) }));
      },
    });
  }

  function supplementSubline(result: SupplementResult): string {
    if (result.history) return t("Your usual · {dose}", { dose: formatSupplementDose(result.history.usual.amount, result.history.usual.unit) });
    const typed = parseSupplementQuery(supplementFragment).dose;
    if (typed?.unit) return t("{dose} · supplement", { dose: formatSupplementDose(typed.amount, typed.unit) });
    return result.def.detail ?? t("Supplement");
  }

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, [notepad, !!photo, !!meal?.photo, workout && !!review]);

  // WKWebView resizes the visible scroll area as the keyboard arrives. Keep
  // the first match reachable above the fixed review button without moving
  // the whole page or scrolling again for each character.
  const hasSuggestions = !!suggestions.length && !busy && !photo && !listening && (!review || stale);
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

  // A pause in typing may resolve a local note. Only an explicit review may
  // fall through to the gateway. A late parse never overwrites a newer draft.
  useEffect(() => {
    if (!notepad || busy || (review && !stale) || !text.trim()) return;
    // Keep completions tappable while the final word is still a prefix.
    const lower = query.toLowerCase();
    const completion = suggestions[0]?.toLowerCase();
    if (hasSuggestions && completion.startsWith(lower) &&
        /^[a-z]/.test(completion.slice(lower.length)) && !/^s\b/.test(completion.slice(lower.length))) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void readMeal(text.trim(), state.customFoods, true).then(meal => {
        if (current) { setReview({ meal }); setUnmatched(false); }
      }).catch(() => { if (current) setUnmatched(true); });
    }, 350);
    return () => { current = false; window.clearTimeout(timer); };
  }, [notepad, text, busy, review, stale, state.customFoods, hasSuggestions, suggestions, query]);

  function editNote(value: string) {
    type(value);
    setSupplementLogged("");
    setUnmatched(false);
    if (!value.trim()) setReview(undefined);
    report("");
  }

  function offerPhoto() {
    if (sell) setShowPhotoOffer(true);
    else report(UNAVAILABLE_MESSAGES.ai_food_scan);
  }

  async function prepare(source?: "camera" | "library") {
    if (busy || (source && !mealPhotosEnabled())) return;
    // Photo logging is mike_pro only (Fin, 2026-12-20); typing, search and barcode stay free.
    if (source && !premium) {
      offerPhoto();
      return;
    }
    const { id, controller } = beginOp();
    const signal = controller.signal;
    report("");
    field.current?.blur();
    setBusy(source === "camera" ? t("Opening camera…") : source ? t("Opening library…") : t("Checking entry…"));
    try {
      // Asked once, before the camera or library opens. A no keeps the photo on the iPhone.
      if (source && photoGatewayAvailable()) {
        await requestAiConsent("mealPhoto");
        if (!isCurrent(id)) return;
      }
      if (workout) {
        let result = parseTypedWorkout(text, data.settings.unit);
        if (!result.draft && gatewayAvailable()) {
          // The gateway only splits the line; Mike's exercise library still matches every name.
          const reply = await typeLog(text.trim(), signal).catch(() => null);
          if (!isCurrent(id)) return;
          const lines = reply?.exercises.map(e => e.name + (e.weight_kg > 0 ? " " + e.weight_kg + "kg" : "") + " " + e.sets + "x" + e.reps) ?? [];
          if (lines.length) {
            const retry = parseTypedWorkout(lines.join("\n"), data.settings.unit);
            if (retry.draft) result = retry;
          }
        }
        if (!isCurrent(id)) return;
        if (!result.draft) { report(result.errors[0]); return; }
        setReview({ draft: result.draft });
      } else if (source === "camera" || (source === "library" && photoGatewayAvailable())) {
        const captured = await capturePhoto(source, signal);
        if (!isCurrent(id)) return;
        if (!captured) return;
        setCaption("");
        setFrame(DEFAULT_VIEW);
        setPhoto(captured);
        setReview(undefined);
        // The shutter confirms the native crop. A library pick still needs framing.
        if (source === "camera") {
          try {
            await analyze(captured, "", DEFAULT_VIEW, id, signal);
          } catch (err) {
            if (!isCurrent(id)) return;
            if (isAbortError(err)) return;
            // A real shot is still useful for manual entry if recognition failed.
            setAnalysis(value => value + 1);
            setReview({ meal: {
              photo: true, preview: captured.upload ?? captured.preview, items: [], meal: defaultLogMeal(),
              notice: err instanceof Error ? err.message : t("Couldn’t identify the food. Add it below or retake the photo."),
            } });
          }
        }
      } else {
        const meal = source ? await scanMeal(source, signal) : await readMeal(text.trim(), state.customFoods, false, signal);
        if (!isCurrent(id)) return;
        if (meal) { setUnmatched(false); if (meal.photo) setAnalysis(value => value + 1); setReview({ meal }); }
      }
    } catch (err) {
      if (!isCurrent(id)) return;
      if (isAbortError(err)) return;
      report(err instanceof Error ? err.message : t("Couldn’t check this entry. Please try again."));
    } finally {
      if (isCurrent(id)) setBusy("");
    }
  }

  async function analyze(capture: PhotoCapture, note: string, crop: FrameView, id: number, signal: AbortSignal) {
    setBusy(t("Checking photo…"));
    const meal = await checkPhoto(capture, note, crop, signal);
    if (!isCurrent(id)) return;
    setAnalysis(value => value + 1);
    setReview({ meal });
  }

  async function check() {
    if (!photo || busy) return;
    if (!premium) { offerPhoto(); return; }
    const { id, controller } = beginOp();
    const signal = controller.signal;
    report("");
    try {
      await analyze(photo, caption, frame, id, signal);
    } catch (err) {
      if (!isCurrent(id)) return;
      if (isAbortError(err)) return;
      report(err instanceof Error ? err.message : t("Couldn’t check this photo. Please try again."));
    } finally {
      if (isCurrent(id)) setBusy("");
    }
  }

  function saveWorkout() {
    if (!review || !("draft" in review)) return;
    const session = finishDraft(review.draft);
    if (!session) { report(t("Check your weights and reps.")); return; }
    if (attachTo && !targets.some(row => row.session.id === attachTo)) {
      setAttachTo(undefined);
      report(t("That workout is no longer available. Review before saving a separate workout."));
      return;
    }
    if (!saveSession(session, attachTo)) { report(t("Check device storage and try again.")); return; }
    haptic("success");
    show("summary");
  }

  const photoOffer = showPhotoOffer && sell && !premium
    ? <MikeProPaywall placement="ai_food_scan" onClose={() => setShowPhotoOffer(false)} />
    : null;
  if (photo?.framed && photoSrc && busy && !meal?.photo) {
    return <div ref={exit} className="tr tr-full local-log photo-scan" role="dialog" aria-modal="true" aria-label={t("Checking photo")}>
      <button className="mc-icon-btn" aria-label={t("Cancel")} onClick={() => { abortOp(); show(null); }}><Icon name="close"/></button>
      <PlateFramer src={photoSrc} framed view={frame} onView={setFrame} status={busy}/>
    </div>;
  }

  if (meal?.photo) return <div ref={exit} className="tr tr-full local-log photo-result" role="dialog" aria-modal="true" aria-label={t("Review meal")}>
    {photoOffer}
    <MealReviewScreen key={analysis} source="photo" initialMeal={meal} busy={!!busy} message={error}
        onBack={() => { abortOp(); setReview(undefined); setPhoto(undefined); report(""); }}
        onRetake={() => void prepare("camera")} onRecheck={photo && photoGatewayAvailable() ? () => void check() : undefined}
        caption={caption} onCaption={setCaption} onLogged={() => { abortOp(); show(null); }}/>
  </div>;

  const title = notepad ? t("Quick log") : review ? t("Review workout") : photo ? t("Add a note") : t("Type a workout");
  return <div ref={exit} className={"tr tr-full local-log" + (notepad ? " meal-note" : "")} role="dialog" aria-modal="true" aria-label={title}>
    {photoOffer}
    <header className="tr-between">
      <button className="tr-back" onClick={() => {
        if (notepad) { abortOp(); show(null); }
        else if (review) { abortOp(); setReview(undefined); setAttachTo(undefined); report(""); }
        else if (photo) { if (!busy) { abortOp(); setPhoto(undefined); report(""); } }
        else { abortOp(); show(null); }
      }}><Icon name="chevronLeft"/>{notepad ? backLabel : review || photo ? t("Back") : t("Train")}</button>
      {notepad ? <div className="note-tools">
        {mealPhotosEnabled() && premium && <>
          <button disabled={!!busy || listening} aria-label={t("Take photo")} onClick={() => void prepare("camera")}><Icon name="camera"/><span className="sr-only">{t("Take photo")}</span></button>
          <button disabled={!!busy || listening} aria-label={t("Library")} onClick={() => void prepare("library")}><Icon name="library"/></button>
        </>}
        <button disabled={!!busy || listening} aria-label={t("Log supplement")} data-testid="quick-log-supplement" onClick={() => logSupplement()}><Icon name="pill"/></button>
        <NoteDictation text={text} onText={editNote} onListening={setListening} onError={report} disabled={!!busy}/>
      </div> : (review || photo) && <button onClick={() => { abortOp(); show(null); }}>{t("Cancel")}</button>}
    </header>
    <div className={photo ? "tr-scroll photo-note" : "tr-scroll"} key={title}>
      <h1 className={notepad ? "sr-only" : undefined} ref={heading} tabIndex={-1}>{title}</h1>
      {photo && !review ? <>
        {photoSrc && <PlateFramer key={photoSrc} src={photoSrc} framed={photo.framed}
          view={frame} onView={setFrame} status={busy}/>}
        <p>{photo.framed ? t("Mike looks up each food in USDA data. You confirm portions next.") : t("Mike looks up foods in the square in USDA data. You confirm portions next.")}</p>
        <label className="local-note">
          <span>{t("Note")} <small>{t("Optional")}</small></span>
          <input value={caption} maxLength={140} disabled={!!busy} autoComplete="off"
            placeholder={t("Cooked in 1 tbsp olive oil")} onChange={e => setCaption(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") void check(); }}/>
        </label>
        {!photoSrc && busy && <p className="local-feedback" role="status">{busy}</p>}
      </> : !review || notepad ? <>
        {workout && <p>{t("One exercise per line. Include the weight for loaded lifts.")}</p>}
        {listening && <p role="status">{t("Listening…")}</p>}
        <textarea ref={field} aria-label={workout ? t("Workout details") : t("What you ate")} value={text} maxLength={500}
          readOnly={listening} disabled={!!busy} autoComplete="off" spellCheck={false}
          placeholder={workout ? t("Bench press 60kg 3x8\nPush-ups 2x10") : t("Type or say what you ate…")}
          onChange={e => editNote(e.target.value)}/>
        <InlineReveal>
          {hasSuggestions && <div ref={setOptions} className="local-options">
            {suggestions.map((name, i) => <button key={name + i} disabled={!!busy} onClick={() => {
              haptic("selection");
              editNote(text.slice(0, -query.length) + name.replaceAll(",", "") + " ");
              field.current?.focus();
            }}>{name}<Icon name="plus" size={16}/></button>)}
          </div>}
        </InlineReveal>
        {!workout && <div className="supp-ql">
          <InlineReveal>
            {showSupplements && <div className="supp-ql-options" role="group" aria-label={t("Log as a supplement")}>
              {supplementMatches.map(result => <button key={result.key} data-testid={`quick-log-supplement-${result.key}`}
                onClick={() => logSupplement(result)}>
                <span className="supp-tile" data-group={result.def.group} aria-hidden="true"><Icon name="pill" size={16}/></span>
                <span className="supp-ql-text"><span>{t("Log {name} as a supplement", { name: result.name })}</span><small>{supplementSubline(result)}</small></span>
                <Icon name="chevronRight" size={16}/>
              </button>)}
            </div>}
          </InlineReveal>
        </div>}
        {!workout && <div className="supp-ql">
          <InlineReveal>
            {supplementLogged && <p className="supp-ql-done" role="status" data-testid="quick-log-supplement-logged"><Icon name="check" size={16}/> {t("Logged {name}", { name: supplementLogged })}</p>}
          </InlineReveal>
        </div>}
        {busy && <p className="local-feedback" role="status">{busy}</p>}

      </> : "draft" in review && <>
        <WorkoutPreview draft={review.draft}/>
        {targets.length > 0 && <section className="local-attach">
          <strong>{t("Already tracked this workout?")}</strong>
          <small>{t("Select today’s Apple Health session to add your sets without logging another workout.")}</small>
          {targets.map(({ session, source }) => <button key={session.id} type="button"
            className="tr-card tr-line" aria-pressed={attachTo === session.id}
            onClick={() => { haptic("selection"); setAttachTo(id => id === session.id ? undefined : session.id); }}>
            <span>{session.name ? t(session.name) : t("Workout")}<small>{source} · {new Date(session.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {sessionDurationLabel(session)}</small></span>
            <Icon name={attachTo === session.id ? "check" : "plus"} size={20}/>
          </button>)}
        </section>}
      </>}
      {error && <p className="local-feedback" role="alert">{error}</p>}
    </div>
    {meal && <MealReviewScreen initialMeal={meal} source="typed" stale={stale} onCheck={unmatched ? () => void prepare() : undefined}
      busy={listening || !!busy} onLogged={() => { abortOp(); show(null); }}/>}
    {!meal && (!notepad || unmatched) && <button className="tr-primary" disabled={!!busy || listening || (!photo && !text.trim())}
      onClick={() => review ? saveWorkout() : photo ? void check() : void prepare()}>
      {review ? attachTo ? t("Add sets to workout") : targets.length ? t("Log separate workout") : t("Log workout") : photo ? t("Check photo") : workout ? t("Review workout") : t("Review meal")}
    </button>}
  </div>;
}
