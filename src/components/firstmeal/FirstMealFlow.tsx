import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { msg, useT } from "../../i18n";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useAppState } from "../../state/AppStateContext";
import { useAuth } from "../../state/AuthContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import { useNutrientNudgesOptional } from "../../state/NutrientNudgeContext";
import { FirstRunNotifications } from "../nudges/FirstRunNotifications";
import { useFirstMeal } from "../../state/useFirstMeal";
import { useMikeCustomizationOptional } from "../../state/MikeCustomizationContext";
import { formatShort, todayKey } from "../../lib/dates";
import { FirstMealWelcome, type WelcomeHandoffState } from "./FirstMealWelcome";
import { FirstMealChangeMeal, FirstMealStale } from "./FirstMealConfirm";
import { mealTitleLower } from "./firstMealFormat";
import { DeferredScreen, deferredScreen } from "../DeferredScreen";
import { Toast } from "../Toast";
import type { SigninScreenProps } from "../SigninScreen";
import { cancelOnboardingTransition, transitionOnboarding } from "./transitionOnboarding";
import { useReducedMotion } from "../motion/useReducedMotion";
import "../../styles/onboarding-motion.css";
import { deferLabel, deferMessage } from "./firstMealFormat";
import { trackEvent, trackOnboardingStep, type OnboardingStepName } from "../../lib/analytics";
import { useOverlayScreen } from "../../lib/useScreenAnalytics";
import { markPostOnboardingHelpPending } from "../../lib/foodScalePicks";
import { loadProfile } from "../../lib/nutrientReference";
import { estimateNutritionTargets, manualCalorieGoal } from "../../lib/nutritionTargets";
import {
  deriveActivityFromWorkouts,
  isAppleHealthActivityOverrideEnabled,
  readStoredAppleHealthWorkoutSummary,
} from "../../lib/appleHealth";
import { FirstMealNameStep } from "./FirstMealNameStep";
import { JourneyStartsMoment } from "./JourneyStartsMoment";
import { setSelectionOrigin } from "./setSelectionOrigin";
import { useOnboardingSound } from "./useOnboardingSound";
import { familyColor, MEAL_FAMILY } from "../../lib/nutrientFamilies";
import { readCustomizationSnapshot, writeJourneySeen } from "./mikeCustomizationStore";
import type { NutritionSetupStep } from "../nutrition-setup/NutritionSetup";
import "../../styles/first-run.css";
import { mealSlotForNow } from "./quickPicks";
import { FirstMealTargetsReveal } from "./FirstMealTargetsReveal";
import { FirstMealKeepCard } from "./FirstMealKeepCard";
import { FirstMealConnectAgent } from "./FirstMealConnectAgent";
import { agentMcpBaseUrl } from "../../lib/agentGrants";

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
  "choose-meal": msg("Choose a meal"),
  "add-food": msg("Add your foods"),
  review: msg("Review"),
};

/** Spoken name of the step actually on screen, so the dialog never reports a
 *  generic label while a different step is visible. */
const STEP_DESCRIPTION: Record<string, string> = {
  welcome: msg("Welcome"),
  "choose-meal": msg("Choose a meal"),
  "add-food": msg("Add your foods"),
  review: msg("Review your meal"),
  result: msg("Meal saved"),
  account: msg("Create your account"),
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
  | "change-meal"
  | "stale"
  | "name"
  | "nutrition"
  | "account"
  | "connect-agent"
  | "targets"
  | "notifications"
  | "journey";

/** A screen name a person would understand, for the dialog's label. */
const SCREEN_DESCRIPTION: Record<string, string> = {
  name: msg("Your first name"),
  "connect-agent": msg("Connect your AI"),
  journey: msg("Your journey starts now"),
  targets: msg("Your daily targets"),
  notifications: msg("Nutrient notifications"),
};

/** Where each Phase 2 screen sits in the walkthrough, so Back really goes
 *  back and Forward really goes forward. */
const SCREEN_RANK: Record<string, number> = {
  name: 0.1,
  targets: 4.6,
  notifications: 4.8,
  "connect-agent": 5.5,
  journey: 6,
};

let mountedFlows = 0;

/** A saved nutrition profile (any field beyond the optional `firstName`). */
function hasSavedProfileFields(): boolean {
  return Object.keys(loadProfile().profile).some((key) => key !== "firstName");
}

/** Whether the saved answers add up to daily targets to show. Skipped details and
 *  "Just track" have none, so the targets step is left out instead of opening empty. */
function hasTargetsToShow(): boolean {
  const { profile } = loadProfile();
  const fromHealth = isAppleHealthActivityOverrideEnabled()
    ? deriveActivityFromWorkouts(readStoredAppleHealthWorkoutSummary())
    : null;
  return estimateNutritionTargets({ ...profile, activity: fromHealth ?? profile.activity }) !== null;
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
      // First run opens straight on the food step (meal first, targets after).
      FirstMealAddFood.preload();
      await import("./FirstMealAddFood");
    }
    // The wrapper records the loaded component a few microtasks after the
    // import settles; one task later it is certain to have.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  } catch {
    // The screen still loads (and reports a failure itself) when it mounts.
  }
}

export function FirstMealFlow({ initialWelcomeAction, welcomeHandoff }: FirstMealFlowProps = {}) {
  const t = useT();
  const api = useFirstMeal();
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const premium = usePremiumOptional();
  const nudges = useNutrientNudgesOptional();
  /** Where Back from the alerts step goes: the targets, the goal question, or the saved meal. */
  const [alertOrigin, setAlertOrigin] = useState<"targets" | "nutrition" | "none">("none");
  /** Back from alerts shows the targets as they were left, without building them again. */
  const [returnToTargets, setReturnToTargets] = useState(false);
  const [alertsAnswered, setAlertsAnswered] = useState(false);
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
      if (initialWelcomeAction === "get-started") return hadSavedProfile ? "nutrition" : "none";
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
  const [fromYou] = useState(() => state.view === "preferences");
  const [hadDiary] = useState(() => step !== "result" && state.diary.length > 0);
  const fromApp = fromYou || hadDiary || api.firstMeal?.onboarding.fromApp === true;
  const exitLabel = deferLabel(!!api.draft);
  const saved = api.result();
  const hasTargetsProfile = profileSaved || hasSavedProfileFields();
  const signupHeading = t("Create your account");
  const stepDescription = screen === "nutrition"
    ? t("Nutrition setup")
    : screen === "account"
      ? (accountMode === "signin" ? t("Sign in") : signupHeading)
      : SCREEN_DESCRIPTION[screen]
        ? t(SCREEN_DESCRIPTION[screen])
        : screen !== "none"
          ? t("{step} — {screen} confirmation", { step: STEP_DESCRIPTION[step] ? t(STEP_DESCRIPTION[step]) : step, screen })
          : STEP_DESCRIPTION[step]
            ? t(STEP_DESCRIPTION[step])
            : step;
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
  /** A first run skips the meal picker, so its meal steps are food and review. */
  const mealSteps = fromApp ? 3 : 2;
  const rawProgress = screen === "none" && rank >= 1 && rank <= 3 ? rank : 0;
  const progress = fromApp ? rawProgress : Math.max(0, rawProgress - 1);

  // A step change that is still waiting on its exit must not fire after the
  // walkthrough has gone. (React's development double-mount runs this cleanup
  // once right after the first mount, which must not end a transition that
  // handed the walkthrough its first step; a remount is told apart by count.)
  useEffect(() => {
    mountedFlows += 1;
    return () => {
      mountedFlows -= 1;
      window.setTimeout(() => {
        if (mountedFlows === 0 && !document.documentElement.hasAttribute("data-onb-leaving")) cancelOnboardingTransition();
      }, 0);
    };
  }, []);

  // A "Get started" tapped on the fast launch shell lands on the food step:
  // commit the tiles before the transition measures their landing positions.
  useLayoutEffect(() => {
    if (initialWelcomeAction === "get-started" && !hadSavedProfile && !fromYou) {
      api.startMealNow(mealSlotForNow());
    }
    // Once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // PostHog onboarding funnel tracking: started once per mount + each viewed step
  // (ref-guarded so React StrictMode double-effects never duplicate events).
  const startedTrackedRef = useRef(false);
  const lastTrackedStepKeyRef = useRef<string | null>(null);
  const completedTrackedRef = useRef(false);
  const firstMealLoggedRef = useRef(false);

  const overlayScreenName: string | null =
    screen === "account"
      ? "onboarding_account"
      : screen === "name"
        ? "onboarding_name"
        : screen === "journey"
          ? "onboarding_journey_starts"
          : screen === "targets"
            ? "onboarding_targets_reveal"
            : screen === "connect-agent"
              ? "onboarding_connect_agent"
              : null;
  useOverlayScreen(overlayScreenName);

  useEffect(() => {
    if (startedTrackedRef.current) return;
    startedTrackedRef.current = true;
    trackEvent("onboarding_started", {
      launch_type: fromYou ? "replay" : api.view.kind === "draft-resume" ? "draft_resume" : "first_run",
      from_you: fromYou,
      initial_action: initialWelcomeAction ?? null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (screen === "nutrition") {
      // Clear last step key so returning from NutritionSetup tracks the next step cleanly.
      lastTrackedStepKeyRef.current = null;
      return; // NutritionSetup tracks its own granular micro-steps
    }
    // Skip transient initial "welcome" render when FreshLaunchShell's "Get started"
    // tap is immediately transitioning straight into "add-food".
    if (initialWelcomeAction === "get-started" && !hadSavedProfile && !fromYou && screen === "none" && step === "welcome") {
      return;
    }
    const trackedStep: OnboardingStepName | null =
      screen === "account"
        ? "account"
        : screen === "name"
          ? "name"
          : screen === "journey"
              ? "journey_starts"
              : screen === "targets"
                ? "targets_reveal"
              : screen === "connect-agent"
                ? "connect_agent"
              : screen !== "none"
                ? null
                : step === "choose-meal"
                  ? "choose_meal"
                  : step === "add-food"
                    ? "add_food"
                    : step === "review"
                      ? "review"
                      : step === "result"
                        ? (fromApp ? null : "result")
                        : "welcome";
    if (!trackedStep) return;
    const dedupeKey = `${trackedStep}:${trackedStep === "account" ? accountMode : ""}`;
    if (lastTrackedStepKeyRef.current === dedupeKey) return;
    lastTrackedStepKeyRef.current = dedupeKey;
    trackOnboardingStep(trackedStep, {
      from_you: fromYou,
      ...(trackedStep === "account" ? { account_mode: accountMode } : {}),
    });
  }, [screen, step, fromApp, fromYou, accountMode, initialWelcomeAction, hadSavedProfile]);

  useEffect(() => {
    if (isWelcomeBleed) {
      NutritionSetup.preload();
      SigninScreen.preload();
      FirstMealChooseMeal.preload();
      FirstMealAddFood.preload();
    } else if (step === "choose-meal") {
      FirstMealAddFood.preload();
    } else if (step === "add-food") {
      FirstMealReview.preload();
      FirstMealResult.preload();
    } else if (step === "review") {
      FirstMealResult.preload();
    }
  }, [isWelcomeBleed, step]);

  useLayoutEffect(() => {
    previous.current = { key: stepKey, rank, direction };
  }, [stepKey, rank, direction]);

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
      ? t("You can log a meal whenever you’re ready.")
      : deferMessage(hadDraft);
    dispatch({ type: "toast", toast: { kind: "success", message } });
  };

  const discardExit = () => {
    if (!fromApp) {
      const outcome = api.clearFoods();
      setExitError(outcome.error);
      setScreen("none");
      return;
    }
    const outcome = api.discard();
    if (!outcome.ok) {
      setExitError(outcome.error);
      return;
    }
    setExitError(null);
    trackEvent("onboarding_discarded", { step, from_you: fromYou });
    setScreen("none");
    if (!fromYou) deferExit();
  };

  const openToday = (date: string) => {
    dispatch({ type: "navigate", view: "diary" });
    dispatch({ type: "setDate", date });
    requestAnimationFrame(() => {
      const viewport = document.querySelector(".scroll-viewport");
      if (viewport) viewport.scrollTop = 0;
    });
  };

  const leaveResult = (): string | null => {
    const outcome = api.defer();
    if (!outcome.ok) return outcome.error;
    if (!fromApp) markPostOnboardingHelpPending();
    openToday(saved?.date ?? todayKey());
    return null;
  };

  // A replay saved by an older build can still have an active result on disk.
  useLayoutEffect(() => {
    if (!fromApp || step !== "result" || api.firstMeal?.onboarding.deferred) return;
    const outcome = api.defer();
    if (outcome.ok) {
      dispatch({ type: "navigate", view: "diary" });
      dispatch({ type: "setDate", date: todayKey() });
    } else {
      setExitError(outcome.error);
    }
  }, [api, dispatch, fromApp, step]);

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
    if (!fromApp && auth.status !== "authenticated") {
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
  // The meal-first run ends on the account (or Today): the journey
  // moment is no longer a step of its own. Kept wired for older drafts.
  const shouldShowJourney = false && !fromYou && !journeySeen;

  /** What is already true by the time the journey moment plays, in the
   *  person's words. Only real outcomes are listed: a saved first meal,
   *  saved targets, and Apple Health setting the activity level. */
  const journeyHighlights = (): string[] => {
    const lines: string[] = [];
    const result = api.result();
    if (result) lines.push(t("Your {meal} is already in your diary.", { meal: mealTitleLower(result.meal) }));
    if (hasTargetsProfile) {
      // A calorie number the person typed is theirs, not "tuned" by Mike.
      lines.push(
        manualCalorieGoal(loadProfile().profile) != null
          ? t("Your daily calorie goal is set.")
          : t("Your daily targets are tuned to you."),
      );
    }
    if (
      isAppleHealthActivityOverrideEnabled() &&
      deriveActivityFromWorkouts(readStoredAppleHealthWorkoutSummary()) != null
    ) {
      lines.push(t("Apple Health keeps your activity up to date."));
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
      const message = leaveResult();
      if (message) setExitError(message);
      return;
    }
    const outcome = api.defer();
    if (!outcome.ok) {
      setExitError(outcome.error ?? t("Couldn’t finish setup. Try again."));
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
    if (!completedTrackedRef.current) {
      completedTrackedRef.current = true;
      trackEvent("onboarding_step_completed", { step: "account", skipped: true });
      trackEvent("onboarding_completed", {
        had_first_meal: Boolean(result),
        did_save_profile: profileSaved,
        auth_mode: "guest_skipped",
        from_you: fromYou,
      });
    }
    if (shouldShowJourney) {
      transitionOnboarding("forward", () => setScreen("journey"));
      return null;
    }
    transitionOnboarding("forward", completeFirstRun, "journey", { toToday: true });
    return null;
  };

  /** The "Connect your AI" page is offered only when the MCP server is configured
   *  (`VITE_AGENT_MCP_URL`), the walkthrough is a first run (not a replay from You),
   *  and the account is Premium: connecting your own AI is a paid feature (owner,
   *  2026-12-09). In every other case the run closes exactly as it always did. */
  const offerConnectAgent = () => !fromYou && agentMcpBaseUrl() !== null && premium?.isPremium === true;
  const [finishAfterAccount, setFinishAfterAccount] = useState(false);

  /** The meal is already durable in `bloom:v1`. Account creation only closes
   *  the walkthrough and lands on the saved date — nothing is cleared. */
  const finishAccount = () => {
    const result = api.result();
    if (!fromYou) markPostOnboardingHelpPending();
    if (!completedTrackedRef.current) {
      completedTrackedRef.current = true;
      trackEvent("onboarding_step_completed", { step: "account", skipped: false });
      trackEvent("onboarding_completed", {
        had_first_meal: Boolean(result),
        did_save_profile: profileSaved,
        auth_mode: accountMode,
        from_you: fromYou,
      });
    }
    if (shouldShowJourney) {
      transitionOnboarding("forward", () => setScreen("journey"));
      return;
    }
    // Decided after the next render: an account that just signed in brings its
    // Premium status with it, and only then can "Connect your AI" (paid) be offered.
    setFinishAfterAccount(true);
  };

  useEffect(() => {
    if (!finishAfterAccount) return;
    setFinishAfterAccount(false);
    if (offerConnectAgent()) {
      transitionOnboarding("forward", () => setScreen("connect-agent"));
      return;
    }
    transitionOnboarding("forward", completeFirstRun, "journey", { toToday: true });
    // Once per finished account step, with this render's auth and Premium state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishAfterAccount]);

  const finishAfterTargets = (hasProfileNow: boolean) => {
    if (auth.status === "authenticated") {
      markPostOnboardingHelpPending();
      if (!completedTrackedRef.current) {
        completedTrackedRef.current = true;
        trackEvent("onboarding_completed", {
          had_first_meal: true,
          did_save_profile: hasProfileNow,
          auth_mode: "existing_session",
          from_you: false,
        });
      }
      if (offerConnectAgent()) {
        transitionOnboarding("forward", () => setScreen("connect-agent"));
        return;
      }
      completeFirstRun();
      return;
    }
    setAccountMode("signup");
    setExitError(null);
    setScreen("account");
  };

  /** The targets were seen ("targets"), the questions gave none ("nutrition") or
   *  were skipped ("none"): offer alerts once, else finish into the account or Today. */
  const leaveTargets = (origin: "targets" | "nutrition" | "none", hasProfileNow: boolean) => {
    const offer = !fromApp && saved && !alertsAnswered && nudges && !nudges.effectiveEnabled &&
      (nudges.access === "not-determined" || nudges.access === "on");
    transitionOnboarding("forward", () => {
      setProfileSaved(hasProfileNow);
      if (offer) {
        setAlertOrigin(origin);
        setScreen("notifications");
      } else {
        finishAfterTargets(hasProfileNow);
      }
    }, "journey", { toToday: !offer && auth.status === "authenticated" });
  };

  /** First run: save straight from the food step (no separate review page).
   *  The review page is still used when it has something to say: a possible
   *  duplicate, or a draft that belongs to an earlier day. */
  const saveFromFoodStep = () => {
    const rows = api.draft?.rows ?? [];
    trackEvent("onboarding_step_completed", {
      step: "add_food",
      food_count: rows.length,
      meal_slot: api.draft?.meal ?? null,
      skipped: false,
    });
    if (api.duplicates.length > 0) {
      transitionOnboarding("forward", () => { api.setStep("review"); });
      return;
    }
    transitionOnboarding("forward", () => {
      const outcome = api.commit();
      if (outcome.ok) {
        setExitError(null);
        if (!firstMealLoggedRef.current) {
          firstMealLoggedRef.current = true;
          trackEvent("onboarding_first_meal_logged", { meal_slot: api.draft?.meal ?? null, food_count: rows.length });
        }
        return;
      }
      if (/previous day/i.test(outcome.error ?? "")) {
        setScreen("stale");
        return;
      }
      setExitError(outcome.error ?? t("Your meal couldn't be saved. Your foods are still here."));
    });
  };

  return (
    <div
      ref={dialog}
      className="fm-overlay fm-journey"
      data-testid="fm-overlay"
      onClickCapture={setSelectionOrigin}
      data-step={step}
      data-screen={screen}
      data-welcome-bleed={isWelcomeBleed ? "true" : undefined}
      data-motion={reducedMotion ? "still" : "animated"}
      style={{ "--fm-meal-color": familyColor(MEAL_FAMILY[api.draft?.meal ?? mealSlotForNow()]) } as CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-label={t("Log your first meal — {description}", { description: stepDescription })}
      aria-describedby={api.draft ? "fm-step-description" : undefined}
      tabIndex={-1}
    >
      <DeferredScreen>
      {api.draft ? (
        <p id="fm-step-description" className="ms-sr-only">
          {t("{description}. {count, plural, one {# food} other {# foods}} in your draft for {date}.", { description: stepDescription, count: api.draft.rows.length, date: formatShort(api.draft.date) })}
        </p>
      ) : null}
      {progress > 0 && fromApp ? (
        <div className="fm-progress-group">
          <p className="fm-progress-step" aria-hidden="true">{t("Meal step {step} of {total}", { step: progress, total: mealSteps })}</p>
          <OnboardingProgress
            chapter={2}
            fill={progress / mealSteps}
            className="fm-progress"
            ariaLabel={t("First meal progress")}
            ariaNow={progress}
            ariaMax={mealSteps}
            ariaText={t("Step {step} of {total}: {label}", { step: progress, total: mealSteps, label: STEP_PROGRESS_LABEL[step] ? t(STEP_PROGRESS_LABEL[step]) : "" })}
          />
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
        {screen === "change-meal" ? (
          <FirstMealChangeMeal api={api} onBack={() => transitionOnboarding("back", () => setScreen("none"))} />
        ) : screen === "stale" ? (
          <FirstMealStale api={api} onBack={() => transitionOnboarding("back", () => setScreen("none"))} />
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
            ctaLabel={t("Let’s set you up")}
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
            skipExclusions={!fromApp}
            hideCalorieMode={!fromApp}
            onBack={() => transitionOnboarding("back", () => {
              if (!fromApp && api.step === "choose-meal") api.begin();
              setScreen("none");
            })}
            onFinish={(didSaveProfile) => {
              // First run, meal already logged: targets were the last question.
              if (!fromApp && saved) {
                // Read the stored profile: the setup's own "saved" flag can lag
                // when it finishes on the same tap that saved the last step.
                const hasProfileNow = hasSavedProfileFields();
                if (hasTargetsToShow()) {
                  transitionOnboarding("forward", () => {
                    setProfileSaved(hasProfileNow);
                    setExitError(null);
                    setReturnToTargets(false);
                    setScreen("targets");
                  });
                  return;
                }
                leaveTargets("nutrition", hasProfileNow);
                return;
              }
              transitionOnboarding("forward", () => {
                const savedTargetsProfile =
                  didSaveProfile && Object.keys(loadProfile().profile).some((key) => key !== "firstName");
                setProfileSaved(savedTargetsProfile);
                if (fromApp) {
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
                    dispatch({ type: "toast", toast: { kind: "success", message: t("Nutrition profile saved") } });
                  }
                  dispatch({ type: "navigate", view: "diary" });
                  return;
                }
                setScreen("none");
                // First run: setup flows straight into the gentle meal lead-in.
                const outcome = api.chooseMealScreen();
                if (!outcome.ok) setExitError(outcome.error ?? null);
              });
            }}
          />
        ) : screen === "targets" ? (
          <FirstMealTargetsReveal
            result={saved}
            alreadyBuilt={returnToTargets}
            continueLabel={t("Continue")}
            onContinue={() => {
              trackEvent("onboarding_step_completed", { step: "targets_reveal", skipped: false });
              leaveTargets("targets", true);
            }}
          />
        ) : screen === "notifications" && saved ? (
          <FirstRunNotifications result={saved}
            onBack={() => transitionOnboarding("back", () => {
              if (alertOrigin === "nutrition") setNutritionStep("goal");
              setReturnToTargets(alertOrigin === "targets");
              setScreen(alertOrigin);
            })}
            onDone={() => transitionOnboarding("forward", () => {
              setAlertsAnswered(true);
              finishAfterTargets(hasTargetsProfile);
            }, "journey", { toToday: auth.status === "authenticated" })}
          />
        ) : screen === "connect-agent" ? (
          <FirstMealConnectAgent
            baseUrl={agentMcpBaseUrl() ?? ""}
            onContinue={() => transitionOnboarding("forward", completeFirstRun, "journey", { toToday: true })}
          />
        ) : screen === "account" ? (
          <SigninScreen
            initialMode={accountMode}
            onModeChange={setAccountMode}
            heading={accountMode === "signup" ? signupHeading : t("Sign in")}
            summary={saved ? <FirstMealKeepCard result={saved} /> : undefined}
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
              // of the welcome that leaves is taken before it settles. Its food
              // pictures only lift across when the food step is what opens.
              transitionOnboarding("forward", () => {
                setWelcomeSettled(true);
                if (hadSavedProfile) {
                  setNutritionStep("profile");
                  setScreen("nutrition");
                  return;
                }
                // Meal first: skip the name question and the meal picker and
                // open the food step on the meal that fits the time of day.
                const outcome = api.startMealNow(mealSlotForNow());
                if (!outcome.ok) setExitError(outcome.error ?? null);
              }, "journey", { lift: !fromApp && !hadSavedProfile });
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
            fromYou={fromApp}
            handoff={welcomeHandoff}
          />
        ) : api.step === "choose-meal" ? (
          <FirstMealChooseMeal
            onBack={() => transitionOnboarding("back", () => {
              // Both first-run activity paths finish on the goal.
              setNutritionStep(fromApp ? "exclusions" : "goal");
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
          fromApp ? null : (
            <FirstMealResult
              api={api}
              onExit={leaveResult}
              onSetTargets={() => {
                trackEvent("onboarding_step_completed", { step: "result", skipped: false });
                transitionOnboarding("forward", () => {
                  setNutritionStep("profile");
                  setScreen("nutrition");
                });
              }}
              onSkipTargets={() => {
                trackEvent("onboarding_step_completed", { step: "result", skipped: true });
                leaveTargets("none", hasTargetsProfile);
              }}
            />
          )
        ) : api.step === "review" ? (
          <FirstMealReview
            api={api}
            onExit={mealExit}
            onChangeMeal={() => transitionOnboarding("forward", () => setScreen("change-meal"))}
            onStale={() => transitionOnboarding("forward", () => setScreen("stale"))}
            onEdit={(rowId) => {
              setEditRowId(rowId);
              transitionOnboarding("back", () => { api.setStep("add-food"); });
            }}
            onDiscard={discardExit}
            exitLabel={exitLabel}
            progress={fromApp ? undefined : { step: 2, total: 2 }}
            fromApp={fromApp}
            onSaved={fromApp ? () => openToday(todayKey()) : undefined}
          />
        ) : (
          <FirstMealAddFood
            api={api}
            onExit={mealExit}
            onChangeMeal={() => transitionOnboarding("forward", () => setScreen("change-meal"))}
            onDiscard={discardExit}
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
            progress={fromApp ? undefined : { step: api.draft?.rows.length ? 2 : 1, total: 2 }}
            onSave={fromApp ? undefined : saveFromFoodStep}
          />
        )}
      </div>
      </div>
      </DeferredScreen>
    </div>
  );
}
