import { useEffect, useRef, useState } from "react";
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
import "../motion/shell-motion.css";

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
  useEffect(() => {
    dialog.current?.focus();
  }, []);

  // The intro is marked as seen the moment it starts, so it can never play
  // twice — and it writes nothing else.
  useEffect(() => {
    if (!intro) return;
    markLaunchIntroSeen();
  }, [intro]);

  useEffect(() => {
    if (screen === "nutrition" && dialog.current) dialog.current.scrollTop = 0;
    if (screen === "none" && welcomeSettled) personalizeButton.current?.focus();
  }, [screen, welcomeSettled]);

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

  // Entering content fades in over 240 ms with a 10 px forward travel and
  // a 2 px overshoot. The key changes with the visible screen, so the
  // transition plays once per step. The background, the dock and the scroll
  // geometry never move.
  const stepKey = screen !== "none" ? `dialog-${screen}` : `step-${api.step ?? "welcome"}`;

  return (
    <div ref={dialog} className="fm-overlay" data-testid="fm-overlay" role="dialog" aria-modal="true" aria-label={screen === "nutrition" ? "Nutrition setup" : "Log your first meal"} tabIndex={-1}>
      {intro ? (
        <LaunchIntro onDone={() => setIntro(false)} />
      ) : (
      <div className="fm-step-host ms-step-host" key={stepKey}>
        {screen === "discard" ? (
          <FirstMealDiscard api={api} onExit={onExit} onBack={() => setScreen("none")} />
        ) : screen === "change-meal" ? (
          <FirstMealChangeMeal api={api} onExit={onExit} onBack={() => setScreen("none")} />
        ) : screen === "stale" ? (
          <FirstMealStale api={api} onExit={onExit} onBack={() => setScreen("none")} />
        ) : screen === "nutrition" ? (
          <NutritionSetup onFinish={() => setScreen("none")} />
        ) : api.step === "welcome" || api.step == null ? (
          <FirstMealWelcome
            api={api}
            onExit={onExit}
            onPersonalize={() => {
              setWelcomeSettled(true);
              setScreen("nutrition");
            }}
            personalizeRef={personalizeButton}
            settled={welcomeSettled}
          />
        ) : api.step === "choose-meal" ? (
          <FirstMealChooseMeal api={api} onExit={onExit} />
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
              api.setStep("add-food");
            }}
          />
        ) : (
          <FirstMealAddFood
            api={api}
            onExit={onExit}
            onChangeMeal={() => setScreen("change-meal")}
            onDiscard={() => setScreen("discard")}
            onReview={() => api.setStep("review")}
            initialEditRowId={editRowId}
          />
        )}
      </div>
      )}
    </div>
  );
}
