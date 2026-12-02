import { useEffect, useId, useState } from "react";
import {
  buildGettingStartedState,
  dismissGettingStarted,
  GETTING_STARTED_EVENT,
  GETTING_STARTED_STORAGE_KEY,
  readGettingStartedSignals,
  setPendingPreferencesSubpage,
  type GettingStartedStepId,
} from "../lib/gettingStartedModel";
import { MIKE_CHAT_HISTORY_KEY } from "../lib/mikeChatHistory";
import { setPendingHelpAnchor, type MeasuringGuideAnchor } from "../data/measuringGuides";
import { MeasureGuideSheet } from "./MeasureGuideSheet";
import { FieldIcon } from "./ui/FieldIcon";
import { useAppState } from "../state/AppStateContext";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import "../styles/getting-started.css";

/** Compact 5-step onboarding checklist mounted on Today until dismissed or completed. */
export function GettingStartedChecklist() {
  const headingId = useId();
  const { state, dispatch } = useAppState();
  const { profile } = useNutritionProfile();
  const [signals, setSignals] = useState(() => readGettingStartedSignals());
  const [measureGuideOpen, setMeasureGuideOpen] = useState(false);
  const [, setChatTick] = useState(0);

  useEffect(() => {
    const sync = () => setSignals(readGettingStartedSignals());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === GETTING_STARTED_STORAGE_KEY) {
        sync();
      }
      if (event.key === null || event.key === MIKE_CHAT_HISTORY_KEY) {
        setChatTick((tick) => tick + 1);
      }
    };
    window.addEventListener(GETTING_STARTED_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(GETTING_STARTED_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const checklist = buildGettingStartedState({
    profile,
    diaryCount: state.diary.length,
    signals,
  });

  if (!checklist.visible && !measureGuideOpen) {
    return null;
  }

  const firstUndoneId = checklist.steps.find((step) => !step.done)?.id ?? null;

  const handleStepAction = (id: GettingStartedStepId) => {
    switch (id) {
      case "targets":
        setPendingPreferencesSubpage("profile");
        dispatch({ type: "navigate", view: "preferences" });
        break;
      case "first-meal":
        dispatch({ type: "openSearch" });
        break;
      case "weigh-measure":
        setMeasureGuideOpen(true);
        break;
      case "trends":
        dispatch({ type: "navigate", view: "nutrients" });
        break;
      case "ask-mike":
        dispatch({ type: "navigate", view: "recommendations" });
        break;
    }
  };

  const progressWidth = `${(checklist.completedCount / checklist.totalCount) * 100}%`;

  return (
    <>
      {checklist.visible ? (
        <section
          className="mike-gs-card"
          aria-labelledby={headingId}
          data-testid="getting-started-checklist"
        >
          <div className="mike-gs-header">
            <div className="mike-gs-header-main">
              <h2 id={headingId} className="mike-gs-title">
                Start with Mike
              </h2>
              <span className="mike-gs-count" data-testid="getting-started-progress">
                {checklist.completedCount} / {checklist.totalCount}
              </span>
            </div>
            <button
              type="button"
              className="mike-gs-dismiss"
              aria-label="Dismiss getting started checklist"
              data-testid="getting-started-dismiss"
              onClick={dismissGettingStarted}
            >
              <FieldIcon name="close" size={16} />
            </button>
          </div>

          <div className="mike-gs-track" aria-hidden="true">
            <div className="mike-gs-fill" style={{ width: progressWidth }} />
          </div>

          <ol className="mike-gs-list">
            {checklist.steps.map((step) => {
              const isNext = !step.done && step.id === firstUndoneId;
              return (
                <li
                  key={step.id}
                  className="mike-gs-row"
                  data-testid={`getting-started-step-${step.id}`}
                  data-done={step.done ? "true" : "false"}
                >
                  <span
                    className={`mike-gs-badge${step.done ? " is-done" : ""}`}
                    aria-hidden="true"
                  >
                    {step.done ? <FieldIcon name="check" size={14} /> : step.number}
                  </span>
                  <span className="mike-gs-step-title">
                    {step.title}
                    {step.done ? <span className="sr-only"> (completed)</span> : null}
                  </span>
                  {step.done ? (
                    <span
                      className="mike-gs-done-label"
                      data-testid={`getting-started-done-${step.id}`}
                    >
                      Done
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={`mike-gs-action${isNext ? " is-next" : ""}`}
                      data-testid={`getting-started-action-${step.id}`}
                      aria-label={step.actionAriaLabel}
                      onClick={() => handleStepAction(step.id)}
                    >
                      {step.actionLabel}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      {measureGuideOpen ? (
        <MeasureGuideSheet
          initialGuideId="food-scale"
          onClose={() => setMeasureGuideOpen(false)}
          onOpenHelp={(anchor: MeasuringGuideAnchor) => {
            setMeasureGuideOpen(false);
            setPendingHelpAnchor(anchor);
            dispatch({ type: "navigate", view: "help" });
          }}
        />
      ) : null}
    </>
  );
}
