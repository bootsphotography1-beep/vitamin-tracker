import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppState, type View } from "../../state/AppStateContext";
import { useAuth } from "../../state/AuthContext";
import { useFirstMeal } from "../../state/useFirstMeal";
import { useMikeCustomizationOptional } from "../../state/MikeCustomizationContext";
import { formatShort } from "../../lib/dates";
import { FirstMealWelcome, type WelcomeHandoffState } from "./FirstMealWelcome";
import { FirstMealChangeMeal, FirstMealDiscard, FirstMealStale } from "./FirstMealConfirm";
import { mealTitle, mealTitleLower } from "./firstMealFormat";
import { DeferredScreen, deferredScreen } from "../DeferredScreen";
import { Toast } from "../Toast";
import type { SigninScreenProps } from "../SigninScreen";
import { cancelOnboardingTransition, transitionOnboarding } from "./transitionOnboarding";
import { useReducedMotion } from "../motion/useReducedMotion";
import "../../styles/onboarding-motion.css";
import { deferLabel, deferMessage } from "./firstMealFormat";
import { trackEvent, trackOnboardingStep, type OnboardingStepName } from "../../lib/analytics";
import { markPostOnboardingHelpPending } from "../../lib/foodScalePicks";
import { loadProfile } from "../../lib/nutrientReference";
import { manualCalorieGoal } from "../../lib/nutritionTargets";
import {
  deriveActivityFromWorkouts,
  isAppleHealthActivityOverrideEnabled,
  readStoredAppleHealthWorkoutSummary,
} from "../../lib/appleHealth";
import { FirstMealNameStep } from "./FirstMealNameStep";
import { JourneyStartsMoment } from "./JourneyStartsMoment";
import { useOnboardingSound } from "./useOnboardingSound";
import { cue } from "../../lib/sfx";
import { readCustomizationSnapshot, writeJourneySeen } from "./mikeCustomizationStore";
import type { NutritionSetupStep } from "../nutrition-setup/NutritionSetup";

const NutritionSetup = deferredScreen(async () => (await import("../nutrition-setup/NutritionSetup")).NutritionSetup);
const SigninScreen = deferredScreen<SigninScreenProps>(async () => (await import("../SigninScreen")).SigninScreen);
const FirstMealChooseMeal = deferredScreen(async () => (await import("./FirstMealChooseMeal")).FirstMealChooseMeal);
const FirstMealAddFood = deferredScreen(async () => (await import("./FirstMealAddFood")).FirstMealAddFood);
const FirstMealReview = deferredScreen(async () => (await import("./FirstMealReview")).FirstMealReview);
const FirstMealResult = deferredScreen(async () => (await import("./FirstMealResult")).FirstMealResult);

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
export interface FirstMealFlowProps {
  initialWelcomeAction?: "get-started" | "sign-in" | null;
  welcomeHandoff?: WelcomeHandoffState;
}

/** Every screen the walkthrough can be on.
 *
 *  "name" is the first-run name question; "journey" is the moment that
 *  closes the first run. */
type FirstMealScreen =
  | "none"
  | "discard"
  | "change-meal"
  | "stale"
  | "name"
  | "nutrition"
  | "account"
  | "journey";

/** A screen name a person would understand, for the dialog's label. */
const SCREEN_DESCRIPTION: Record<string, string> = {
  name: "Your first name",
  journey: "Your journey starts now",
};

/** Where each Phase 2 screen sits in the walkthrough, so Back really goes
 *  back and Forward really goes forward. */
const SCREEN_RANK: Record<string, number> = {
  name: 0.1,
  journey: 6,
};

let mountedFlows = 0;

/** A saved nutrition profile (any field beyond the optional `firstName`). */
function hasSavedProfileFields(): boolean {
  return Object.keys(loadProfile().profile).some((key) => key !== "firstName");
}

/** Code for the screen a welcome tap that was queued before the app arrived
 *  opens on. The walkthrough mounts straight on that screen (it never saw the
 *  welcome), so it would suspend on a loading placeholder for a frame or two;
 *  the fast launch shell waits for this before it hands the tap over, so the
 *  screen is in the same commit and the welcome stays up until then. */
export async function preloadQueuedScreen(action: "get-started" | "sign-in"): Promise<void> {
  try {
    if (action === "sign-in") {
      SigninScreen.preload();
      await import("../SigninScreen");
    } else if (hasSavedProfileFields()) {
      NutritionSetup.preload();
      await import("../nutrition-setup/NutritionSetup");
    } else {
      return;
    }
    // The wrapper records the loaded component a few microtasks after the
    // import settles; one task later it is certain to have.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  } catch {
    // The screen still loads (and reports a failure itself) when it mounts.
  }
}

export function FirstMealFlow({ initialWelcomeAction, welcomeHandoff }: FirstMealFlowProps = {}) {
  const api = useFirstMeal();
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const customization = useMikeCustomizationOptional();
  /** The app's Reduce Motion answer (the same hook the splash, the welcome and
   *  the shell read). The overlay mirrors it as `data-motion` so the step
   *  transitions, the hero loops and the press feedback all go still together;
   *  the CSS also honours the system setting directly. */
  const reducedMotion = useReducedMotion();
  /** A saved nutrition profile (any field beyond the optional Phase 2
   *  `firstName`) means this is not a fresh first run: the walkthrough opens
   *  straight on the nutrition setup, exactly as it always did. Saving only a
   *  first name before relaunching keeps the name → look steps reachable. */
  const [hadSavedProfile] = useState(hasSavedProfileFields);
  /** The journey moment is shown once. Without the provider the state is
   *  read from the same local key, so it still never repeats. */
  const [fallbackCustomization, setFallbackCustomization] = useState(readCustomizationSnapshot);
  const [screen, setScreen] = useState<FirstMealScreen>(
    () => {
      if (api.view.kind === "draft-resume" && api.view.stale) return "stale";
      if (initialWelcomeAction === "get-started") return hadSavedProfile ? "nutrition" : "name";
      if (initialWelcomeAction === "sign-in") return "account";
      return "none";
    },
  );
  const [accountMode, setAccountMode] = useState<"signup" | "signin">(
    () => (initialWelcomeAction === "sign-in" ? "signin" : "signup"),
  );
  /** The setup opens on the profile when the welcome starts it, and on the
   *  reminders when the meal step sends the person back to it. */
  const [nutritionStep, setNutritionStep] = useState<NutritionSetupStep>("profile");
  const dialog = useRef<HTMLDivElement>(null);
  useOnboardingSound(dialog);
  const personalizeButton = useRef<HTMLButtonElement>(null);
  /** The welcome has been left (or was skipped past by a queued tap): coming
   *  back to it shows the finished ring and never replays the reveal. */
  const [welcomeSettled, setWelcomeSettled] = useState(() => initialWelcomeAction != null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [editRowId, setEditRowId] = useState<string>();
  const [exitError, setExitError] = useState<string | null>(null);
  const step = api.step ?? "welcome";
  const fromYou = state.view === "preferences";
  const exitLabel = deferLabel(!!api.draft);
  const saved = api.result();
  const accountSummary = saved
    ? `${mealTitle(saved.meal)} · ${saved.savedCount} food${saved.savedCount === 1 ? "" : "s"} saved for today.`
    : undefined;
  const hasTargetsProfile =
    profileSaved || Object.keys(loadProfile().profile).some((key) => key !== "firstName");
  const signupHeading = saved ? `Keep your ${mealTitleLower(saved.meal)}` : "Create your account";
  const signupSubtitle = saved
    ? hasTargetsProfile
      ? "Create your account to keep today’s log and your targets."
      : "Create your account to keep today’s log."
    : "";
  const stepDescription = screen === "nutrition"
    ? "Nutrition setup"
    : screen === "account"
      ? (accountMode === "signin" ? "Sign in" : signupHeading)
      : SCREEN_DESCRIPTION[screen]
        ?? `${STEP_DESCRIPTION[step] ?? step}${screen !== "none" ? ` — ${screen} confirmation` : ""}`;
  const stepKey = screen === "none" ? step : `dialog-${screen}`;
  const rank = screen === "account"
    ? 5
    : SCREEN_RANK[screen] ?? (STEP_ORDER[step] + (screen === "none" ? 0 : 0.5));
  const previous = useRef({ key: stepKey, rank, direction: "forward" });
  const direction = stepKey === previous.current.key
    ? previous.current.direction
    : rank < previous.current.rank ? "back" : "forward";
  const content = useRef<HTMLDivElement>(null);
  const returningToWelcome = step === "welcome" && screen === "none" && welcomeSettled;
  const isWelcomeBleed = step === "welcome" && screen === "none";
  const progress = screen === "none" && rank >= 1 && rank <= 3 ? rank : 0;

  // A step change that is still waiting on its exit must not fire after the
  // walkthrough has gone. (React's development double-mount runs this cleanup
  // once right after the first mount, which must not end a transition that
  // handed the walkthrough its first step; a remount is told apart by count.)
  useEffect(() => {
    mountedFlows += 1;
    return () => {
      mountedFlows -= 1;
      window.setTimeout(() => {
        if (mountedFlows === 0) cancelOnboardingTransition();
      }, 0);
    };
  }, []);

  // PostHog onboarding funnel tracking: started once per mount + each viewed step.
  useEffect(() => {
    trackEvent("onboarding_started", {
      launch_type: fromYou ? "replay" : api.view.kind === "draft-resume" ? "draft_resume" : "first_run",
      from_you: fromYou,
      initial_action: initialWelcomeAction ?? null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (screen === "nutrition") return; // NutritionSetup tracks its own granular micro-steps
    const trackedStep: OnboardingStepName | null =
      screen === "account"
        ? "account"
        : screen === "name"
          ? "name"
          : screen === "journey"
              ? "journey_starts"
              : screen !== "none"
                ? null
                : step === "choose-meal"
                  ? "choose_meal"
                  : step === "add-food"
                    ? "add_food"
                    : step === "review"
                      ? "review"
                      : step === "result"
                        ? "result"
                        : "welcome";
    if (!trackedStep) return;
    trackOnboardingStep(trackedStep, {
      from_you: fromYou,
      ...(trackedStep === "account" ? { account_mode: accountMode } : {}),
    });
  }, [screen, step, fromYou, accountMode]);

  useEffect(() => {
    if (isWelcomeBleed) {
      NutritionSetup.preload();
      SigninScreen.preload();
      FirstMealChooseMeal.preload();
    } else if (step === "choose-meal") {
      FirstMealAddFood.preload();
    } else if (step === "add-food") {
      FirstMealReview.preload();
    } else if (step === "review") {
      FirstMealResult.preload();
    }
  }, [isWelcomeBleed, step]);

  useLayoutEffect(() => {
    previous.current = { key: stepKey, rank, direction };
  }, [stepKey, rank, direction]);

  // The first meal is saved: two rising notes, with a haptic on each.
  const lastStep = useRef(step);
  useEffect(() => {
    if (step === "result" && lastStep.current === "review") cue("success");
    lastStep.current = step;
  }, [step]);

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
  }, [screen, stepKey, returningToWelcome]);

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
    trackEvent("onboarding_deferred", { step, had_draft: hadDraft, from_you: fromYou });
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
    trackEvent("onboarding_discarded", { step, from_you: fromYou });
    setScreen("none");
    if (!fromYou) {
      deferExit();
    }
  };

  /** Leaving the result ALWAYS lands at the top of the diary (with the saved
   *  date selected) so Daily Nutrients is the first thing seen. Scrolling to
   *  the meal is a separate, explicit opt-in — never an automatic re-center. */
  const leaveResult = (view: View, jumpToMeal = false): string | null => {
    const result = api.result();
    const outcome = api.defer();
    if (!outcome.ok) return outcome.error;
    if (!fromYou) markPostOnboardingHelpPending();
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
    transitionOnboarding("forward", () => {
      setAccountMode(mode);
      setExitError(null);
      setScreen("account");
    });
  };

  const mealExit = () => {
    if (!fromYou && auth.status !== "authenticated") {
      openAccount("signup");
      return;
    }
    deferExit();
  };

  /** True until the journey moment has been seen. */
  const journeySeen = customization
    ? customization.state.journeySeen
    : fallbackCustomization.journeySeen;

  /** True while the journey moment plays straight after the name step. */
  const [journeyAfterName, setJourneyAfterName] = useState(false);

  /** The journey moment belongs to the first run only: never on a replay
   *  opened from You, and never twice. */
  const shouldShowJourney = !fromYou && !journeySeen;

  /** What is already true by the time the journey moment plays, in the
   *  person's words. Only real outcomes are listed: a saved first meal,
   *  saved targets, and Apple Health setting the activity level. */
  const journeyHighlights = (): string[] => {
    const lines: string[] = [];
    const result = api.result();
    if (result) lines.push(`Your ${mealTitleLower(result.meal)} is already in your diary.`);
    if (hasTargetsProfile) {
      // A calorie number the person typed is theirs, not "tuned" by Mike.
      lines.push(
        manualCalorieGoal(loadProfile().profile) != null
          ? "Your daily calorie goal is set."
          : "Your daily targets are tuned to you.",
      );
    }
    if (
      isAppleHealthActivityOverrideEnabled() &&
      deriveActivityFromWorkouts(readStoredAppleHealthWorkoutSummary()) != null
    ) {
      lines.push("Apple Health keeps your activity up to date.");
    }
    return lines;
  };

  /** Remember that the journey moment has been seen. */
  const rememberJourney = () => {
    if (customization) customization.markJourneySeen();
    else setFallbackCustomization(writeJourneySeen());
  };

  /** Close the walkthrough and land on the diary. The journey moment's one
   *  button does exactly what finishing the account does. */
  const completeFirstRun = () => {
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

  /** Skip optional sign-up during onboarding and land cleanly in Diary. */
  const skipAccountToDiary = (): string | null => {
    const outcome = api.skipAccount();
    if (!outcome.ok) {
      setExitError(outcome.error);
      return outcome.error;
    }
    const result = api.result();
    if (!fromYou) markPostOnboardingHelpPending();
    trackEvent("onboarding_completed", {
      had_first_meal: Boolean(result),
      did_save_profile: profileSaved,
      auth_mode: "guest_skipped",
      from_you: fromYou,
    });
    if (shouldShowJourney) {
      transitionOnboarding("forward", () => setScreen("journey"));
      return null;
    }
    completeFirstRun();
    return null;
  };

  /** The meal is already durable in `bloom:v1`. Account creation only closes
   *  the walkthrough and lands on the saved date — nothing is cleared. */
  const finishAccount = () => {
    const result = api.result();
    if (!fromYou) markPostOnboardingHelpPending();
    trackEvent("onboarding_completed", {
      had_first_meal: Boolean(result),
      did_save_profile: profileSaved,
      auth_mode: accountMode,
      from_you: fromYou,
    });
    if (shouldShowJourney) {
      transitionOnboarding("forward", () => setScreen("journey"));
      return;
    }
    completeFirstRun();
  };

  return (
    <div
      ref={dialog}
      className="fm-overlay fm-journey"
      data-testid="fm-overlay"
      data-step={step}
      data-screen={screen}
      data-welcome-bleed={isWelcomeBleed ? "true" : undefined}
      data-motion={reducedMotion ? "still" : "animated"}
      role="dialog"
      aria-modal="true"
      aria-label={`Log your first meal — ${stepDescription}`}
      aria-describedby={api.draft ? "fm-step-description" : undefined}
      tabIndex={-1}
    >
      <DeferredScreen>
      {api.draft ? (
        <p id="fm-step-description" className="ms-sr-only">
          {stepDescription}. {api.draft.rows.length} food{api.draft.rows.length === 1 ? "" : "s"} in your draft for {formatShort(api.draft.date)}.
        </p>
      ) : null}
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
            <span style={{ transform: `scaleX(${progress / 3})` }} />
          </div>
        </div>
      ) : null}
      <div ref={content} className="fm-journey-viewport">
      <Toast inline />
      {exitError ? <p className="fm-error" role="alert">{exitError}</p> : null}
      <div
        className="fm-step-host"
        data-direction={direction}
        data-enter={(screen !== "none" || step !== "welcome" || returningToWelcome) ? "true" : undefined}
        key={stepKey}
      >
        {screen === "discard" ? (
          <FirstMealDiscard onExit={discardExit} onBack={() => { setExitError(null); setScreen("none"); }} />
        ) : screen === "change-meal" ? (
          <FirstMealChangeMeal api={api} onBack={() => setScreen("none")} />
        ) : screen === "stale" ? (
          <FirstMealStale api={api} onBack={() => setScreen("none")} />
        ) : screen === "name" ? (
          <FirstMealNameStep
            onBack={() => transitionOnboarding("back", () => setScreen("none"))}
            onNext={() => transitionOnboarding("forward", () => {
              setNutritionStep("profile");
              setFallbackCustomization(readCustomizationSnapshot());
              // "Hi, <name>. Your journey starts now" greets the person as
              // soon as they've said their name, then setup continues.
              if (shouldShowJourney) {
                setJourneyAfterName(true);
                setScreen("journey");
                return;
              }
              setScreen("nutrition");
            })}
          />
        ) : screen === "journey" && journeyAfterName ? (
          <JourneyStartsMoment
            firstName={loadProfile().profile.firstName}
            themeId={customization?.state.appearance.themeId ?? fallbackCustomization.themeId}
            highlights={[]}
            ctaLabel="Let’s set you up"
            /* The moment keeps its own 640 ms "dome swells away" exit (its
               button is disabled while it plays, so no input is held); this
               is the point where it hands off. It used to cut straight to the
               setup; now the setup crossfades in over the moment's last
               picture like every other step. */
            onBegin={() => transitionOnboarding("forward", () => {
              rememberJourney();
              setJourneyAfterName(false);
              setScreen("nutrition");
            })}
          />
        ) : screen === "journey" ? (
          <JourneyStartsMoment
            firstName={loadProfile().profile.firstName}
            themeId={customization?.state.appearance.themeId ?? fallbackCustomization.themeId}
            returning={accountMode === "signin"}
            highlights={journeyHighlights()}
            onBegin={() => {
              rememberJourney();
              completeFirstRun();
            }}
          />
        ) : screen === "nutrition" ? (
          <NutritionSetup
            initialStep={nutritionStep}
            onBack={() => transitionOnboarding("back", () => {
              if (!fromYou && api.step === "choose-meal") api.begin();
              setScreen("none");
            })}
            onFinish={(didSaveProfile) => transitionOnboarding("forward", () => {
              const savedTargetsProfile =
                didSaveProfile && Object.keys(loadProfile().profile).some((key) => key !== "firstName");
              setProfileSaved(savedTargetsProfile);
              if (fromYou) {
                // Replaying Personalize Nutrition from the Profile/You tab
                // finishes cleanly back on the Diary instead of looping to the
                // start of the walkthrough.
                const outcome = api.defer();
                if (!outcome.ok) {
                  setExitError(outcome.error ?? null);
                  return;
                }
                setScreen("none");
                if (savedTargetsProfile) {
                  dispatch({ type: "toast", toast: { kind: "success", message: "Nutrition profile saved" } });
                }
                dispatch({ type: "navigate", view: "diary" });
                return;
              }
              setScreen("none");
              // First run: setup flows straight into the gentle meal lead-in.
              const outcome = api.chooseMealScreen();
              if (!outcome.ok) setExitError(outcome.error ?? null);
            })}
          />
        ) : screen === "account" ? (
          <SigninScreen
            initialMode={accountMode}
            onModeChange={setAccountMode}
            heading={accountMode === "signup" ? signupHeading : "Sign in"}
            subtitle={accountMode === "signin" ? "Sign in to pick up where you left off." : signupSubtitle}
            summaryNote={accountSummary}
            onboarding
            onBack={() => transitionOnboarding("back", () => setScreen("none"))}
            onSuccess={finishAccount}
            onContinueAsGuest={() => {
              void skipAccountToDiary();
            }}
          />
        ) : step === "welcome" ? (
          <FirstMealWelcome
            onExit={() => {
              trackEvent("onboarding_welcome_action", { action: "close", from_you: fromYou });
              deferExit();
            }}
            onGetStarted={() => {
              trackEvent("onboarding_welcome_action", { action: "get_started", from_you: fromYou });
              // All of it runs inside the transition's update, so the picture
              // of the welcome that leaves is taken before it settles.
              transitionOnboarding("forward", () => {
                setWelcomeSettled(true);
                setNutritionStep("profile");
                setScreen(hadSavedProfile ? "nutrition" : "name");
              });
            }}
            onSignIn={() => {
              trackEvent("onboarding_welcome_action", { action: "sign_in", from_you: fromYou });
              openAccount("signin");
            }}
            onStartMeal={() => {
              trackEvent("onboarding_welcome_action", { action: "start_meal", from_you: fromYou });
              transitionOnboarding("forward", () => { api.chooseMealScreen(); });
            }}
            onPersonalize={() => {
              trackEvent("onboarding_welcome_action", { action: "personalize", from_you: fromYou });
              transitionOnboarding("forward", () => {
                setWelcomeSettled(true);
                setNutritionStep("profile");
                setScreen("nutrition");
              });
            }}
            personalizeRef={personalizeButton}
            settled={welcomeSettled}
            fromYou={fromYou}
            profileSaved={profileSaved}
            handoff={welcomeHandoff}
          />
        ) : api.step === "choose-meal" ? (
          <FirstMealChooseMeal
            onBack={() => transitionOnboarding("back", () => {
              setNutritionStep("exclusions");
              setScreen("nutrition");
            })}
            onChoose={(meal) => {
              trackEvent("onboarding_step_completed", { step: "choose_meal", meal_slot: meal, skipped: false });
              transitionOnboarding("forward", () => { api.chooseMeal(meal); });
            }}
            onExit={() => {
              trackEvent("onboarding_step_completed", { step: "choose_meal", skipped: true });
              mealExit();
            }}
          />
        ) : api.step === "result" ? (
          <FirstMealResult
            api={api}
            onExit={() => {
              if (auth.status === "authenticated" || fromYou) {
                if (!fromYou) markPostOnboardingHelpPending();
                trackEvent("onboarding_completed", {
                  had_first_meal: Boolean(api.result()),
                  did_save_profile: profileSaved,
                  auth_mode: "existing_session",
                  from_you: fromYou,
                });
                if (shouldShowJourney) {
                  transitionOnboarding("forward", () => setScreen("journey"));
                  return null;
                }
                return leaveResult("diary");
              }
              openAccount("signup");
              return null;
            }}
            onSeeNutrients={() => leaveResult("nutrients")}
            onJumpToMeal={() => leaveResult("diary", true)}
            onCreateAccount={fromYou ? undefined : () => openAccount("signup")}
            onSkipAccount={fromYou ? undefined : skipAccountToDiary}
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
            onReview={() => {
              trackEvent("onboarding_step_completed", {
                step: "add_food",
                food_count: api.draft?.rows.length ?? 0,
                meal_slot: api.draft?.meal ?? null,
                skipped: false,
              });
              transitionOnboarding("forward", () => { api.setStep("review"); });
            }}
            initialEditRowId={editRowId}
          />
        )}
      </div>
      </div>
      </DeferredScreen>
    </div>
  );
}
