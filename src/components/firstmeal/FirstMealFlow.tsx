import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppState, type View } from "../../state/AppStateContext";
import { useFirstMeal } from "../../state/useFirstMeal";
import { FirstMealWelcome } from "./FirstMealWelcome";
import { FirstMealChooseMeal } from "./FirstMealChooseMeal";
import { FirstMealAddFood } from "./FirstMealAddFood";
import { FirstMealReview } from "./FirstMealReview";
import { FirstMealResult } from "./FirstMealResult";
import { FirstMealChangeMeal, FirstMealDiscard, FirstMealStale } from "./FirstMealConfirm";
import { NutritionSetup } from "../nutrition-setup/NutritionSetup";
import { LaunchIntro } from "../motion/LaunchIntro";
import { markLaunchIntroSeen, shouldPlayLaunchIntro } from "../motion/launchIntroModel";
import { useReducedMotion } from "../motion/useReducedMotion";
import { transitionOnboarding } from "./transitionOnboarding";
import "../motion/shell-motion.css";
import "./onboarding-motion.css";

const STEP_ORDER = { welcome: 0, "choose-meal": 1, "add-food": 2, review: 3, result: 4 };

/** The first-run walkthrough (design: the first-meal flow).
 *
 *  Every durable action goes through the headless `useFirstMeal` hook: one
 *  write per action, and a failed write keeps the draft so the person can
 *  try again. Nothing is ever shown as saved before the storage write
 *  succeeded.
 *
 *  A TRUE first launch opens with the launch intro (the centered M, the
 *  fade-in and the jump) before the welcome. The intro plays once, records
 *  nothing, and never touches the committed draft or the resume decision:
 *  a routine reopening, a saved-draft launch and Reduce Motion go straight
 *  to the screen they belong to. */
export function FirstMealFlow({ onExit }: { onExit: () => void }) {
  const api = useFirstMeal();
  const { dispatch } = useAppState();
  const reduced = useReducedMotion();
  const [screen, setScreen] = useState<"none" | "discard" | "change-meal" | "stale" | "nutrition">(
    () => api.view.kind === "draft-resume" && api.view.stale ? "stale" : "none",
  );
  const dialog = useRef<HTMLDivElement>(null);
  const personalizeButton = useRef<HTMLButtonElement>(null);
  const [welcomeSettled, setWelcomeSettled] = useState(false);
  const [editRowId, setEditRowId] = useState<string>();
  // The intro belongs to a true first launch only.
  const [intro, setIntro] = useState(() =>
    shouldPlayLaunchIntro({
      viewKind: api.view.kind,
      shouldShow: api.shouldShow,
      reducedMotion: reduced,
    }),
  );
  const launchedHere = useRef(intro);
  const step = api.step ?? "welcome";
  const stepKey = screen === "none" ? step : `dialog-${screen}`;
  const rank = STEP_ORDER[step] + (screen === "none" ? 0 : 0.5);
  const previous = useRef({ key: stepKey, rank, direction: "forward" });
  const direction = stepKey === previous.current.key
    ? previous.current.direction
    : rank < previous.current.rank ? "back" : "forward";
  const content = useRef<HTMLDivElement>(null);
  const finishIntro = useCallback(() => setIntro(false), []);
  const returningToWelcome = step === "welcome" && screen === "none" && welcomeSettled;
  const progress = screen === "none" && rank >= 1 && rank <= 3 ? rank : 0;

  useLayoutEffect(() => {
    previous.current = { key: stepKey, rank, direction };
    if (content.current) content.current.inert = intro;
  }, [stepKey, rank, direction, intro]);

  useEffect(() => {
    if (reduced && intro) finishIntro();
  }, [reduced, intro, finishIntro]);

  useLayoutEffect(() => {
    const overlay = dialog.current;
    if (!overlay) return;
    overlay.scrollTop = 0;
    // The setup owns focus while its fixed header stays mounted.
    if (screen === "nutrition") return;
    const target = returningToWelcome ? personalizeButton.current ?? overlay : overlay;
    target.focus({ preventScroll: true });
  }, [intro, screen, stepKey, returningToWelcome]);

  // The intro is marked as seen the moment it starts, so it can never play
  // twice — and it writes nothing else.
  useEffect(() => {
    if (!intro) return;
    markLaunchIntroSeen();
  }, [intro]);

  const leaveResult = (view: View): string | null => {
    const result = api.result();
    const outcome = api.defer();
    if (!outcome.ok) return outcome.error;
    dispatch({ type: "navigate", view });
    if (result && (view === "diary" || view === "nutrients")) {
      dispatch({ type: "setDate", date: result.date });
    }
    onExit();
    if (result && view === "diary") {
      requestAnimationFrame(() => document.querySelector(`[data-meal="${result.meal}"]`)?.scrollIntoView({ block: "nearest" }));
    }
    return null;
  };

  return (
    <div ref={dialog} className="fm-overlay fm-journey" data-testid="fm-overlay" role="dialog" aria-modal="true" aria-label={screen === "nutrition" ? "Nutrition setup" : "Log your first meal"} tabIndex={-1}>
      {progress > 0 ? (
        <div className="fm-progress" role="progressbar" aria-label="First meal progress" aria-valuemin={0} aria-valuemax={3} aria-valuenow={progress}>
          <span style={{ width: `${(progress / 3) * 100}%` }} />
        </div>
      ) : null}
      <div ref={content} aria-hidden={intro || undefined} className="fm-journey-viewport">
      <div
        className="fm-step-host"
        data-direction={direction}
        data-enter={step !== "welcome" && step !== "result" && screen !== "nutrition" || undefined}
        key={stepKey}
      >
        {screen === "discard" ? (
          <FirstMealDiscard api={api} onExit={onExit} onBack={() => setScreen("none")} />
        ) : screen === "change-meal" ? (
          <FirstMealChangeMeal api={api} onExit={onExit} onBack={() => setScreen("none")} />
        ) : screen === "stale" ? (
          <FirstMealStale api={api} onExit={onExit} onBack={() => setScreen("none")} />
        ) : screen === "nutrition" ? (
          <NutritionSetup onFinish={() => setScreen("none")} />
        ) : step === "welcome" ? (
          <FirstMealWelcome
            api={api}
            onExit={onExit}
            onStartMeal={() => transitionOnboarding("forward", () => { api.chooseMealScreen(); })}
            onPersonalize={() => {
              setWelcomeSettled(true);
              setScreen("nutrition");
            }}
            personalizeRef={personalizeButton}
            settled={welcomeSettled || launchedHere.current}
          />
        ) : api.step === "choose-meal" ? (
          <FirstMealChooseMeal
            api={api}
            onBack={() => transitionOnboarding("back", () => { api.begin(); })}
            onChoose={(meal) => transitionOnboarding("forward", () => { api.chooseMeal(meal); })}
            onExit={onExit}
          />
        ) : api.step === "result" ? (
          <FirstMealResult
            api={api}
            onExit={() => leaveResult("diary")}
            onSeeNutrients={() => leaveResult("nutrients")}
            onSetReminders={() => leaveResult("rhythm")}
          />
        ) : api.step === "review" ? (
          <FirstMealReview
            api={api}
            onExit={onExit}
            onChangeMeal={() => setScreen("change-meal")}
            onStale={() => setScreen("stale")}
            onEdit={(rowId) => {
              setEditRowId(rowId);
              transitionOnboarding("back", () => { api.setStep("add-food"); });
            }}
          />
        ) : (
          <FirstMealAddFood
            api={api}
            onExit={onExit}
            onChangeMeal={() => setScreen("change-meal")}
            onDiscard={() => setScreen("discard")}
            onReview={() => transitionOnboarding("forward", () => { api.setStep("review"); })}
            initialEditRowId={editRowId}
          />
        )}
      </div>
      </div>
      {intro ? <LaunchIntro onDone={finishIntro} /> : null}
    </div>
  );
}
