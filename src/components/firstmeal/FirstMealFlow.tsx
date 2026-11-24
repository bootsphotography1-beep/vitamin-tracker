import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppState, type View } from "../../state/AppStateContext";
import { useAuth } from "../../state/AuthContext";
import { useFirstMeal } from "../../state/useFirstMeal";
import { formatShort } from "../../lib/dates";
import { FirstMealWelcome } from "./FirstMealWelcome";
import { FirstMealChooseMeal } from "./FirstMealChooseMeal";
import { FirstMealAddFood } from "./FirstMealAddFood";
import { FirstMealReview } from "./FirstMealReview";
import { FirstMealResult } from "./FirstMealResult";
import { FirstMealChangeMeal, FirstMealDiscard, FirstMealStale } from "./FirstMealConfirm";
import { mealTitle } from "./firstMealFormat";
import { SigninScreen } from "../SigninScreen";
import { NutritionSetup } from "../nutrition-setup/NutritionSetup";
import { LaunchIntro } from "../motion/LaunchIntro";
import { markLaunchIntroSeen, shouldPlayLaunchIntro } from "../motion/launchIntroModel";
import { useReducedMotion } from "../motion/useReducedMotion";
import { transitionOnboarding } from "./transitionOnboarding";
import { deferLabel, deferMessage } from "./firstMealFormat";
import "../motion/shell-motion.css";
import "./onboarding-motion.css";

const STEP_ORDER = { welcome: 0, "choose-meal": 1, "add-food": 2, review: 3, result: 4 };

/** A read-aloud name for each progress position, so the progressbar reports a
 *  meaningful step rather than a bare number ("Step 2 of 3: Add your foods"). */
const STEP_PROGRESS_LABEL: Record<string, string> = {
  "choose-meal": "Choose a meal",
  "add-food": "Add your foods",
  review: "Review",
};

/** Spoken name of the step actually on screen, so the dialog never reports a
 *  generic label while a different step is visible. */
const STEP_DESCRIPTION: Record<string, string> = {
  welcome: "Welcome",
  "choose-meal": "Choose a meal",
  "add-food": "Add your foods",
  review: "Review your meal",
  result: "Meal saved",
  account: "Create your account",
};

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
export function FirstMealFlow() {
  const api = useFirstMeal();
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const reduced = useReducedMotion();
  const [screen, setScreen] = useState<"none" | "discard" | "change-meal" | "stale" | "nutrition" | "account">(
    () => api.view.kind === "draft-resume" && api.view.stale ? "stale" : "none",
  );
  const [accountMode, setAccountMode] = useState<"signup" | "signin">("signup");
  const dialog = useRef<HTMLDivElement>(null);
  const personalizeButton = useRef<HTMLButtonElement>(null);
  const [welcomeSettled, setWelcomeSettled] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [editRowId, setEditRowId] = useState<string>();
  const [exitError, setExitError] = useState<string | null>(null);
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
  const fromYou = state.view === "preferences";
  const exitLabel = deferLabel(!!api.draft);
  const stepDescription = screen === "nutrition"
    ? "Nutrition setup"
    : screen === "account"
      ? "Create your account"
      : `${STEP_DESCRIPTION[step] ?? step}${screen !== "none" ? ` — ${screen} confirmation` : ""}`;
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

  // The food step reads the requested row when it mounts. Once opened,
  // later visits to the meal or date picker should return to the food list.
  useLayoutEffect(() => {
    if (step === "add-food" && screen === "none" && editRowId) setEditRowId(undefined);
  }, [step, screen, editRowId]);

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

  /** "Save for later" / "Do this later" / "Close": defer durably, then say so
   *  on whichever tab the person lands on. We deliberately do NOT dispatch a
   *  navigate — the app's current view already holds the route the tour was
   *  opened from (You or Diary), and that origin must be preserved. */
  const deferExit = () => {
    const hadDraft = !!api.draft;
    const outcome = api.defer();
    if (!outcome.ok) {
      setExitError(outcome.error);
      return;
    }
    setExitError(null);
    const message = step === "choose-meal" && !hadDraft
      ? "You can log a meal whenever you’re ready."
      : deferMessage(hadDraft);
    dispatch({ type: "toast", toast: { kind: "success", message } });
  };

  const discardExit = () => {
    const outcome = api.discard();
    if (!outcome.ok) {
      setExitError(outcome.error);
      return;
    }
    setExitError(null);
    if (!fromYou && auth.status !== "authenticated") {
      // Required sign-up: discarding an onboarding draft returns to the
      // onboarding account step instead of bypassing into guest mode.
      openAccount("signup");
    }
  };

  /** Leaving the result ALWAYS lands at the top of the diary (with the saved
   *  date selected) so Daily Nutrients is the first thing seen. Scrolling to
   *  the meal is a separate, explicit opt-in — never an automatic re-center. */
  const leaveResult = (view: View, jumpToMeal = false): string | null => {
    const result = api.result();
    const outcome = api.defer();
    if (!outcome.ok) return outcome.error;
    dispatch({ type: "navigate", view });
    if (result && (view === "diary" || view === "nutrients")) {
      dispatch({ type: "setDate", date: result.date });
    }
    if (view === "diary") {
      // The shell restores each tab's remembered scroll on navigation; the
      // result must win that race so Daily Nutrients is what you see first.
      requestAnimationFrame(() => {
        const viewport = document.querySelector(".scroll-viewport") as HTMLElement | null;
        if (viewport) viewport.scrollTop = 0;
      });
      if (result && jumpToMeal) {
        // Two frames: the diary's [data-meal] section must exist for the
        // saved date before the explicit jump is attempted.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const heading = document.getElementById(`diary-meal-${result.meal}`);
          heading?.focus({ preventScroll: true });
          heading?.scrollIntoView({ block: "start" });
        }));
      }
    }
    return null;
  };

  /** First-run users finish by creating an account. A mid-meal exit keeps
   *  their draft safe instead of silently dropping them into Diary. */
  const openAccount = (mode: "signup" | "signin") => {
    setAccountMode(mode);
    setExitError(null);
    transitionOnboarding("forward", () => setScreen("account"));
  };

  const mealExit = () => {
    if (!fromYou && auth.status !== "authenticated") {
      openAccount("signup");
      return;
    }
    deferExit();
  };

  /** The meal is already durable in `bloom:v1`. Account creation only closes
   *  the walkthrough and lands on the saved date — nothing is cleared. */
  const finishAccount = () => {
    const result = api.result();
    if (result) {
      const message = leaveResult("diary");
      if (message) setExitError(message);
      return;
    }
    const outcome = api.defer();
    if (!outcome.ok) {
      setExitError(outcome.error ?? "Couldn’t finish setup. Try again.");
      return;
    }
    setExitError(null);
    dispatch({ type: "navigate", view: "diary" });
  };

  const saved = api.result();
  const accountSummary = saved
    ? `Your ${mealTitle(saved.meal)} (${saved.savedCount} food${saved.savedCount === 1 ? "" : "s"}) is already logged and waiting in your diary.`
    : undefined;

  return (
    <div
      ref={dialog}
      className="fm-overlay fm-journey"
      data-testid="fm-overlay"
      data-step={step}
      role="dialog"
      aria-modal="true"
      aria-label={`Log your first meal — ${stepDescription}`}
      aria-describedby="fm-step-description"
      tabIndex={-1}
    >
      <p id="fm-step-description" className="ms-sr-only">
        {stepDescription}.
        {api.draft
          ? ` ${api.draft.rows.length} food${api.draft.rows.length === 1 ? "" : "s"} in your draft for ${formatShort(api.draft.date)}.`
          : ""}
      </p>
      {progress > 0 ? (
        <div className="fm-progress-group">
          <p className="fm-progress-step" aria-hidden="true">Meal step {progress} of 3</p>
          <div
            className="fm-progress"
            role="progressbar"
            aria-label="First meal progress"
            aria-valuemin={0}
            aria-valuemax={3}
            aria-valuenow={progress}
            aria-valuetext={`Step ${progress} of 3: ${STEP_PROGRESS_LABEL[step]}`}
          >
            <span style={{ width: `${(progress / 3) * 100}%` }} />
          </div>
        </div>
      ) : null}
      <div ref={content} aria-hidden={intro || undefined} className="fm-journey-viewport">
      {exitError ? <p className="fm-error" role="alert">{exitError}</p> : null}
      <div
        className="fm-step-host"
        data-direction={direction}
        data-enter={(screen !== "none" || (step !== "welcome" && step !== "result")) || undefined}
        key={stepKey}
      >
        {screen === "discard" ? (
          <FirstMealDiscard onExit={discardExit} onBack={() => { setExitError(null); setScreen("none"); }} />
        ) : screen === "change-meal" ? (
          <FirstMealChangeMeal api={api} onBack={() => setScreen("none")} />
        ) : screen === "stale" ? (
          <FirstMealStale api={api} onBack={() => setScreen("none")} />
        ) : screen === "nutrition" ? (
          <NutritionSetup
            onBack={() => transitionOnboarding("back", () => setScreen("none"))}
            onFinish={(didSaveProfile) => transitionOnboarding("forward", () => {
              setProfileSaved(didSaveProfile);
              setScreen("none");
              // First run: setup flows straight into the gentle meal lead-in.
              if (!fromYou) {
                const outcome = api.chooseMealScreen();
                if (!outcome.ok) setExitError(outcome.error ?? null);
              }
            })}
          />
        ) : screen === "account" ? (
          <SigninScreen
            initialMode={accountMode}
            heading={accountMode === "signup" ? "Create your account" : "Sign in"}
            subtitle={accountMode === "signup" ? "Create an account to finish setup." : "Sign in to finish setup."}
            summaryNote={accountSummary}
            onBack={() => transitionOnboarding("back", () => setScreen("none"))}
            onSuccess={finishAccount}
          />
        ) : step === "welcome" ? (
          <FirstMealWelcome
            onExit={deferExit}
            onGetStarted={() => {
              setWelcomeSettled(true);
              transitionOnboarding("forward", () => setScreen("nutrition"));
            }}
            onSignIn={() => openAccount("signin")}
            onStartMeal={() => transitionOnboarding("forward", () => { api.chooseMealScreen(); })}
            onPersonalize={() => {
              setWelcomeSettled(true);
              transitionOnboarding("forward", () => setScreen("nutrition"));
            }}
            personalizeRef={personalizeButton}
            settled={welcomeSettled || launchedHere.current}
            fromYou={fromYou}
            profileSaved={profileSaved}
          />
        ) : api.step === "choose-meal" ? (
          <FirstMealChooseMeal
            onBack={() => transitionOnboarding("back", () => { api.begin(); })}
            onChoose={(meal) => transitionOnboarding("forward", () => { api.chooseMeal(meal); })}
            onExit={mealExit}
          />
        ) : api.step === "result" ? (
          <FirstMealResult
            api={api}
            onExit={() => leaveResult("diary")}
            onSeeNutrients={() => leaveResult("nutrients")}
            onJumpToMeal={() => leaveResult("diary", true)}
            onCreateAccount={() => openAccount("signup")}
          />
        ) : api.step === "review" ? (
          <FirstMealReview
            api={api}
            onExit={mealExit}
            onChangeMeal={() => setScreen("change-meal")}
            onStale={() => setScreen("stale")}
            onEdit={(rowId) => {
              setEditRowId(rowId);
              transitionOnboarding("back", () => { api.setStep("add-food"); });
            }}
            onDiscard={() => setScreen("discard")}
            exitLabel={exitLabel}
          />
        ) : (
          <FirstMealAddFood
            api={api}
            onExit={mealExit}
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
