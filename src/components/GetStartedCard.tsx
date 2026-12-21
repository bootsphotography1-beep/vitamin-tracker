import { useEffect, useRef, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { loadProfile } from "../lib/nutrientReference";
import { requestGoalsEditor } from "../lib/goalsEditorRequest";
import { trackEvent } from "../lib/analytics";
import { cue } from "../lib/sfx";
import { arcPath, RING_SIZE } from "./micronutrientRingGeometry";
import { Icon } from "./ui/Icon";
import { useT } from "../i18n";
import "../styles/first-meal-ring.css";

const DISMISSED_KEY = "mike:get-started-dismissed:v1";
const PROGRESS_KEY = "mike:get-started-progress:v1";

function readNumber(key: string): number {
  try {
    return Number(window.localStorage.getItem(key) ?? "0") || 0;
  } catch {
    return 0;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A convenience only: the card still works without storage.
  }
}

/** Three steps, drawn as Mike's ring in three segments that light as each is done. */
function StepRing({ done }: { done: number }) {
  const segments = [0, 1, 2].map((index) => {
    const start = -90 + index * 120 + 6;
    return arcPath(start, start + 108);
  });
  return (
    <svg className="mike-get-started-ring" viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} width={44} height={44} aria-hidden="true">
      {segments.map((d, index) => (
        <path key={index} d={d} fill="none" strokeWidth={22} className={index < done ? "is-done" : undefined} />
      ))}
    </svg>
  );
}

/**
 * Today's first-days card: log a meal, set your targets, log again tomorrow.
 * It goes away by itself once all three are done (or when dismissed). Each
 * step newly found done plays a success buzz the first time Today shows it.
 */
export function GetStartedCard() {
  const t = useT();
  const { state, dispatch } = useAppState();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(DISMISSED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [hasTargets] = useState(() => Object.keys(loadProfile().profile).some((key) => key !== "firstName"));
  const hasMeal = state.diary.length > 0;
  const days = new Set(state.diary.map((entry) => entry.date)).size;
  const steps = [
    { id: "meal", label: t("Log a meal"), done: hasMeal },
    { id: "targets", label: t("Set your targets"), done: hasTargets },
    { id: "tomorrow", label: t("Log again tomorrow"), done: days >= 2 },
  ] as const;
  const done = steps.filter((step) => step.done).length;
  const visible = !dismissed && done < steps.length;
  const reportedViewRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      reportedViewRef.current = false;
      return;
    }
    if (reportedViewRef.current) return;
    reportedViewRef.current = true;
    trackEvent("get_started_viewed", { done });
    if (done > readNumber(PROGRESS_KEY)) {
      write(PROGRESS_KEY, String(done));
      try {
        cue("success");
      } catch {
        // Sound and haptics are decorative; Today must never fail on them.
      }
    }
    // Once per visit to Today.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible) return null;

  const act = (id: (typeof steps)[number]["id"]) => {
    trackEvent("get_started_tapped", { item: id });
    if (id === "meal") dispatch({ type: "openSearch" });
    if (id === "targets") {
      requestGoalsEditor();
      dispatch({ type: "navigate", view: "preferences" });
    }
  };

  return (
    <section className="mike-get-started" aria-labelledby="mike-get-started-title" data-testid="get-started-card">
      <StepRing done={done} />
      <div>
        <h2 id="mike-get-started-title" className="mike-get-started-title">{t("Get started")}</h2>
        <p className="mike-get-started-sub">{t("{done} of 3 done. Each one fills the ring.", { done })}</p>
        <ul className="mike-get-started-list">
          {steps.map((step) => {
            const inner = (
              <>
                <span className="mike-get-started-check" aria-hidden="true">
                  {step.done ? <Icon name="check" size={16} /> : null}
                </span>
                <span>{step.label}</span>
                {!step.done && step.id !== "tomorrow" ? (
                  <span className="mike-get-started-go" aria-hidden="true">
                    <Icon name="chevronRight" size={16} />
                  </span>
                ) : null}
              </>
            );
            return (
              <li key={step.id}>
                {!step.done && step.id !== "tomorrow" ? (
                  <button
                    type="button"
                    className="mike-get-started-item"
                    data-done="false"
                    data-testid={`get-started-${step.id}`}
                    onClick={() => act(step.id)}
                  >
                    {inner}
                  </button>
                ) : (
                  <p className="mike-get-started-item" data-done={step.done ? "true" : "false"}>
                    {inner}
                    {step.done ? <span className="ms-sr-only"> {t("(done)")}</span> : null}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <button
        type="button"
        className="mike-get-started-close"
        aria-label={t("Hide Get started")}
        data-testid="get-started-dismiss"
        onClick={() => {
          trackEvent("get_started_dismissed", { done });
          write(DISMISSED_KEY, "true");
          setDismissed(true);
        }}
      >
        <Icon name="close" size={20} />
      </button>
    </section>
  );
}
