import { useContext, useId, useLayoutEffect, useRef } from "react";
import { Icon } from "./ui/Icon";
import { createPortal } from "react-dom";
import type { NutrientTotal } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import type { DiaryEntry } from "../lib/storage";
import { getTrackingStreaks } from "../lib/trackingStreaks";
import { formatShort } from "../lib/dates";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { useAppState, useDayCompletion } from "../state/AppStateContext";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { MikeStage } from "./motion/MikeStage";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";
import { displayMealName } from "./DiaryMealDrag";
import { useT } from "../i18n";
import { useDismissOverlays } from "../lib/dismissOverlays";

export function DayCompletion({ entries, energy }: { entries: DiaryEntry[]; energy: NutrientTotal }) {
  const t = useT();
  const preview = useContext(RoutePreviewContext);
  const { state, dispatch } = useAppState();
  const setDayComplete = useDayCompletion();
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useId();
  const date = state.selectedDate;
  const { visible, groupsFor } = useDiaryMeals();
  // The day can be wrapped up once the last meal of the day is logged. That is "dinner"; when the person has hidden
  // dinner, it is the LAST visible meal in their order instead. With the four default meals this is unchanged.
  const closingMeal = visible.some((meal) => meal.id === "dinner") ? "dinner" : visible[visible.length - 1]?.id;
  if (!entries.some((entry) => entry.meal === closingMeal)) return null;

  const completed = state.completedDays.includes(date);
  const error = state.dayCompletionError?.date === date ? state.dayCompletionError.message : null;
  // The meals the day reward lists: the person's own meals (and names) that have food, in their order.
  const slots = groupsFor(entries).filter((group) => group.entryIds.length > 0);

  return (
    <section className="day-completion" data-completed={completed} aria-labelledby={title}>
      <div className="day-completion-copy">
        <Icon name="calendar" size={20} />
        <div>
          <h2 id={title}>{completed ? t("Day complete") : t("Done for the day?")}</h2>
          <p>{completed ? t("You can still add or edit food.") : t("Wrap up your log and see what you recorded.")}</p>
        </div>
      </div>
      <button
        ref={trigger}
        type="button"
        className={completed ? "mike-button mike-button-quiet" : "mike-button"}
        onClick={() => setDayComplete(date, !completed)}
      >
        {completed ? t("Reopen day") : t("Mark day complete")}
      </button>
      {error ? <p className="day-completion-error" role="alert">{error}</p> : null}
      {!preview && completed && state.dayRewardDate === date ? (
        <DayReward
          date={date}
          meals={slots.map(({ name }) => displayMealName(name))}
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
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);

  // React removes this dialog in one commit; a copy plays the exit (motion/exitGhost.ts). Declared before the
  // effects below so it can see the dialog while it is still open.
  const exitRef = useExitGhost<HTMLDialogElement>("dialog");
  const dialogNodeRef = useMergedRefs<HTMLDialogElement>(dialog, exitRef);
  const heading = useRef<HTMLHeadingElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const title = useId();
  const energyLabel = energy.sum == null ? "—" : `${formatNumber(energy.sum, "kcal")} kcal`;

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    node.showModal();
    heading.current?.focus({ preventScroll: true });
  }, []);

  useDismissOverlays(true, onDismiss);

  return createPortal(
    <dialog
      ref={dialogNodeRef}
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
            <h2 id={title} ref={heading} tabIndex={-1}>{t("Day complete!")}</h2>
            <p className="day-reward-date">{formatShort(date)}</p>
          </header>
          <dl className="day-reward-stats">
            <div>
              <dt>{t("Logged meals")}</dt>
              <dd><small>{meals.join(", ")}</small></dd>
            </div>
            <div>
              <dt>{t("Reported energy")}</dt>
              <dd>
                {energyLabel}
                {energy.sum != null && !energy.complete ? <small>{t("Some foods have no reported energy.")}</small> : null}
              </dd>
            </div>
            <div>
              <dt>{t("Days in a row")}</dt>
              <dd>{streak}</dd>
            </div>
          </dl>
        </div>
        <div className="day-reward-actions">
          <button ref={done} type="button" className="mike-button" onClick={() => dialog.current?.close()}>
            {t("Back to Today")}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
