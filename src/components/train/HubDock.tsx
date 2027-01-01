import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { RecordLabel, SetProgress, useRecordStyle } from "./SetProgress";
import { Icon } from "../ui/Icon";
import { haptic } from "../../lib/haptics";
import { setVisibleInterval } from "../../lib/visibleInterval";
import { clock, type Draft } from "../../lib/train/workout";
import { countedSets } from "../../lib/train/suggestions";
import { secondsLeft } from "../../lib/train/rest";
import { useUndoToast } from "../motion/UndoToast";
import { Odometer } from "../motion/Odometer";
import { useTraining } from "./TrainingContext";

/** Discard the workout in progress: instant, no question, Undo brings it back.
 *  Shared by the minimized bubble's X and the hub's dock card. */
export function useDiscardWorkout() {
  const t = useT();
  const { setData, show } = useTraining();
  const { showUndoToast } = useUndoToast();
  return (draft: Draft) => {
    haptic("warning");
    show(null);
    setData(old => ({ ...old, draft: undefined }));
    showUndoToast({ variant: "train", message: t("Workout discarded"), durationMs: 6000, onUndo: () => {
      haptic("light");
      setData(old => ({ ...old, draft }));
      show("logger");
    } });
  };
}

/** How far a docked card is from its own slot, 0..1: 0 floating over the
 *  dock line, 1 resting in the list. `gap` is the slot's bottom minus the
 *  card's painted bottom, in px; `span` is the distance the morph takes. */
export function dockProgress(gap: number, span = 72): number {
  if (!Number.isFinite(gap)) return 1;
  return Math.min(1, Math.max(0, 1 - gap / span));
}

/** The nearest scrolling ancestor, or the document's scroller. */
function scrollerOf(el: HTMLElement | null): HTMLElement | Window {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if (o === "auto" || o === "scroll") return n;
  }
  return window;
}

/**
 * The Train hub's workout card (Pass 1, lifting polish, after Fin's
 * 60fps.design reference). While its place in the list is below the fold it
 * docks above the tab bar, a high-contrast pill like the minimized bubble it
 * replaces on the hub. As the list scrolls up to its slot it tracks the
 * scroll 1:1 and compresses into an inline card: the radius eases from pill
 * to card and the float shadow drains away. Progress stays visible in both.
 */
export function HubDock({ draft }: { draft: Draft }) {
  const t = useT();
  const { premium, show, setProgress } = useTraining();
  const { records, glint } = setProgress;
  const recordStyle = useRecordStyle(glint);
  const discard = useDiscardWorkout();
  const card = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const [now, tick] = useState(Date.now);

  // The elapsed/rest clock rests while the page is hidden (a workout with a
  // wearable keeps this JS alive behind the lock screen) and reads once on
  // return, so the dock shows the right time straight away.
  useEffect(() => {
    return setVisibleInterval(() => tick(Date.now()), draft.timer ? 250 : 1000);
  }, [draft.timer]);

  useLayoutEffect(() => {
    const el = card.current, mark = slot.current;
    if (!el || !mark) return;
    const scroller = scrollerOf(el);
    let raf = 0;
    const measure = () => {
      raf = 0;
      const gap = mark.getBoundingClientRect().top - el.getBoundingClientRect().bottom;
      const p = dockProgress(gap);
      el.style.setProperty("--dock", p.toFixed(3));
      el.dataset.docked = p < 1 ? "true" : "false";
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure); };
    measure();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const rows = draft.lifts.flatMap(l => l.rows);
  const done = countedSets(draft);
  const elapsed = clock(Math.max(0, Math.floor((now - draft.start) / 1000)));
  const left = draft.timer ? secondsLeft(draft.timer.endAt, now) : 0;
  const share = rows.length ? done / rows.length : 0;

  return <>
    <div ref={card} style={recordStyle} className="tr-hub-dock" data-docked="true" data-testid="train-hub-dock">
      <button type="button" className="tr-hub-dock-main" onClick={() => { haptic("light"); show("logger"); }}
        aria-label={t("Resume workout, {name}, {done} of {total} sets", { name: draft.name, done, total: rows.length })}>
        <span className="tr-hub-mark">
          <Icon name="train"/>
          {!!records?.size && <RecordLabel/>}
        </span>
        <span className="tr-hub-dock-text">
          <b>{t("Workout in progress · {tier}", { tier: premium ? t("Premium") : t("Free") })}</b>
          <small><span>{draft.name}</span><span aria-hidden="true"> · </span><Odometer value={elapsed}/></small>
        </span>
        {left > 0 && <span className="tr-hub-dock-rest"><Icon name="timer" size={16}/><Odometer value={clock(left)}/></span>}
        <Icon name="chevronUp"/>
      </button>
      <button type="button" className="tr-hub-dock-x" aria-label={t("Discard workout")} onClick={() => discard(draft)}>
        <Icon name="close" size={20}/>
      </button>
      <span className="tr-hub-dock-track" aria-hidden="true">
        <SetProgress share={share} total={rows.length} records={records} glintId={glint?.rowId}/>
        <span className="tr-set-count">{t("{done} of {total} sets", { done, total: rows.length })}</span>
      </span>
    </div>
    <div ref={slot} className="tr-hub-dock-slot" aria-hidden="true"/>
  </>;
}
