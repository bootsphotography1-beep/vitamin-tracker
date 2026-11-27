import { useContext, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { MEALS, type NutrientTotal } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import type { DiaryEntry } from "../lib/storage";
import { getTrackingStreaks } from "../lib/trackingStreaks";
import { formatShort } from "../lib/dates";
import { useAppState, useDayCompletion } from "../state/AppStateContext";
import { MikeElectricAura } from "./motion/MikeElectricAura";
import { MikeGemsBurst } from "./motion/MikeGemsBurst";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { MikeStage } from "./motion/MikeStage";
import "./day-completion.css";

export function DayCompletion({ entries, energy }: { entries: DiaryEntry[]; energy: NutrientTotal }) {
  const preview = useContext(RoutePreviewContext);
  const { state, dispatch } = useAppState();
  const setDayComplete = useDayCompletion();
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useId();
  const date = state.selectedDate;
  if (!entries.some((entry) => entry.meal === "dinner")) return null;

  const completed = state.completedDays.includes(date);
  const error = state.dayCompletionError?.date === date ? state.dayCompletionError.message : null;
  const slots = MEALS.filter(({ id }) => entries.some((entry) => entry.meal === id));

  return (
    <section className="day-completion" data-completed={completed} aria-labelledby={title}>
      <div className="day-completion-copy">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="5" width="17" height="16" rx="3" />
          <path d="M8 3v4m8-4v4M4 10h16m-11.5 5.5 2.5 2.5 4-4" />
        </svg>
        <div>
          <h2 id={title}>{completed ? "Day complete" : "Done for the day?"}</h2>
          <p>{completed ? "You can still add or edit food." : "Wrap up your log and see what you recorded."}</p>
        </div>
      </div>
      <button
        ref={trigger}
        type="button"
        className={completed ? "mike-button mike-button-quiet" : "mike-button mike-aura-host"}
        onClick={() => setDayComplete(date, !completed)}
      >
        {completed ? "Reopen day" : "Mark day complete"}
        {completed ? null : <MikeElectricAura variant="button" />}
      </button>
      {error ? <p className="day-completion-error" role="alert">{error}</p> : null}
      {!preview && completed && state.dayRewardDate === date ? (
        <DayReward
          date={date}
          meals={slots.map(({ label }) => label)}
          energy={energy}
          streak={getTrackingStreaks(state.diary, new Date()).days}
          onDismiss={() => {
            dispatch({ type: "dismissDayReward", date });
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </section>
  );
}

function DayReward({ date, meals, energy, streak, onDismiss }: { date: string; meals: string[]; energy: NutrientTotal; streak: number; onDismiss: () => void; }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const title = useId();
  const energyLabel = energy.sum == null ? "—" : `${formatNumber(energy.sum, "kcal")} kcal`;
  const loggedMeals = meals.length;
  const mealProgress = loggedMeals / MEALS.length;

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    node.showModal();
    heading.current?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <dialog
      ref={dialog}
      className="day-reward"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title}
      onClose={onDismiss}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        event.preventDefault();
        done.current?.focus();
      }}
    >
      <div className="day-reward-inner">
        <div className="day-reward-scroll">
          <div aria-hidden="true" className="day-reward-art">
            <MikeStage pose="celebrate" size="success" className="day-reward-stage" />
          </div>
          <header className="day-reward-heading">
            <h2 id={title} ref={heading} tabIndex={-1}>Day complete!</h2>
            <p className="day-reward-date">{formatShort(date)}</p>
          </header>
          <div className="day-reward-gems">
            <MikeGemsBurst
              variant="regular"
              progress={mealProgress}
              milestones={3}
              count={loggedMeals}
              countLabel={loggedMeals === 1 ? "meal logged" : "meals logged"}
              progressLabel="Meal slots logged"
              progressText={`${loggedMeals} of ${MEALS.length} meal slots`}
            />
          </div>
          <dl className="day-reward-stats">
            <div>
              <dt>Logged meals</dt>
              <dd><small>{meals.join(", ")}</small></dd>
            </div>
            <div>
              <dt>Reported energy</dt>
              <dd>
                {energyLabel}
                {energy.sum != null && !energy.complete ? <small>Some foods have no reported energy.</small> : null}
              </dd>
            </div>
            <div>
              <dt>Days in a row</dt>
              <dd>{streak}</dd>
            </div>
          </dl>
        </div>
        <div className="day-reward-actions">
          <button ref={done} type="button" className="mike-button" onClick={() => dialog.current?.close()}>
            Back to Diary
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
