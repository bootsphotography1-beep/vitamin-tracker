import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { OnboardingBackButton } from "../onboarding/OnboardingIdentity";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { msg, t, useT } from "../../i18n";
import { useDisclosureState } from "../../lib/disclosureState";
import { todayKey } from "../../lib/dates";
import { trackEvent, trackOnboardingStep, type OnboardingStepName } from "../../lib/analytics";
import { useOverlayScreen } from "../../lib/useScreenAnalytics";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  GOAL_DELTA_DEFAULT_KG,
  GOAL_PACE_DEFAULT_CUT_KG,
  GOAL_PACE_DEFAULT_GAIN_KG,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  manualCaloriesMessage,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  WEIGHT_GOALS,
  clampGoalDeltaKg,
  estimateNutritionTargets,
  goalDeltaKg,
  parseManualCalories,
  validateNutritionProfile,
  type ActivityLevel,
  type CalorieMode,
  type WeightGoal,
} from "../../lib/nutritionTargets";
import { formatNumber, groupThousands } from "../../lib/format";
import { round } from "../../lib/nutrition";
import {
  APPLE_HEALTH_WORKOUT_DAYS,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  setAppleHealthEnabled,
  setAppleHealthActivityOverrideEnabled,
  syncAppleHealthWorkoutActivity,
} from "../../lib/appleHealth";
import { useAppState } from "../../state/AppStateContext";
import { cue } from "../../lib/sfx";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { Icon } from "../ui/Icon";
import { MikeSelect } from "../ui/MikeSelect";
import { MikeMultiSelect } from "../ui/MikeMultiSelect";
import { AppleHealthPanel, hasAnsweredAppleHealthOffer, recordAppleHealthOfferAnswer } from "./AppleHealthPanel";
import { FirstRunHealth } from "./FirstRunHealth";
import { MikeActivitySpeech } from "./MikeActivitySpeech";
import { WeightGoalWheel } from "./WeightGoalWheel";
import { GoalPacePanel } from "./GoalPacePanel";
import {
  KG_PER_LB,
  cmToFeetInches,
  feetInchesToCm,
  kgToLb,
  lbToKg,
  loadUnitSystem,
  saveHeightUnitSystem,
  saveUnitSystem,
  storedUnitSystem,
  loadHeightUnitSystem,
  type UnitSystem,
} from "./units";
import { deviceDefaultUnit } from "../../lib/train/units";
import { useTrainingOptional } from "../train/TrainingContext";
import { trainingInUnit } from "../train/unitSwitchModel";
import { UnitSwitch } from "../train/UnitSwitch";
import { transitionOnboarding } from "../firstmeal/transitionOnboarding";
import { CalorieGoalField } from "./CalorieGoalField";
import { AgeWheel } from "./AgeWheel";
import { GenderSwitch } from "./GenderSwitch";
import { BodyRuler } from "./BodyRuler";
import { GoalCardsV3 } from "./GoalCardsV3";
import { ActivitySlider } from "./ActivitySlider";
import { TargetsProgress } from "./TargetsProgress";
import { TARGETS_STEP_FAMILIES } from "../../lib/nutrientFamilies";
import "../../styles/targets-v3.css";

export type NutritionSetupStep =
  | "profile"
  | "height"
  | "weight"
  | "goal"
  | "activity"
  | "exclusions"
  | "reminders"
  | "health";

export interface NutritionSetupProps {
  /** The setup is done: proceed to the next onboarding step (or back to welcome). */
  onFinish: (profileSaved: boolean) => void;
  /** Back from the very first setup step (returns to Welcome without advancing). */
  onBack?: () => void;
  /** Open straight on a step (the wearable step can be opened on its own). */
  initialStep?: NutritionSetupStep;
  /** First run: leave out "Foods to leave out" (asked later in Preferences),
   *  so the setup ends on the goal step. */
  skipExclusions?: boolean;
  /** First run: leave the Automatic/Manual calorie choice out of the goal
   *  step (it stays Automatic; My Goals can change it), and the running
   *  calorie estimate too, since "Your day, set." reveals it next. */
  hideCalorieMode?: boolean;
}

const GENDER_OPTIONS: { id: "" | "female" | "male"; label: string }[] = [
  { id: "female", label: msg("Female") },
  { id: "male", label: msg("Male") },
  { id: "", label: msg("Other") },
];

/** First run: where each question starts, so every control has
 *  a value to turn from. 30 years, 5′ 6″, 140 lb, moderately active. */
const FIRST_RUN_AGE = 30;
const FIRST_RUN_HEIGHT_IN = 66;
const FIRST_RUN_WEIGHT_LB = 140;
const FIRST_RUN_ACTIVITY: ActivityLevel = "moderate";
/** The wheel and the rulers cover the span the profile accepts. */
const AGE_WHEEL_MAX = 100;
const HEIGHT_IN_RANGE = [48, 94] as const; // 4′ 0″ – 7′ 10″
const HEIGHT_CM_RANGE = [120, 240] as const;
const WEIGHT_LB_RANGE = [70, 500] as const;
const WEIGHT_KG_RANGE = [30, 230] as const;

/** The native iOS shell with the health bridge registered, known without
 *  waiting for the bridge's async availability answer. This mirrors the
 *  platform gate src/lib/appleHealth.ts applies (the plugin is iOS-only), so
 *  the setup can start with the offer optimistically counted on native iOS:
 *  if the bridge then answers "available", the step count never changes at
 *  all, and if it answers "unavailable", the bar's ratio only grows (one
 *  step fewer), never shrinks. */
function nativeIosHealthBridge(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as {
    Capacitor?: { getPlatform?: () => string; Plugins?: Record<string, unknown> };
  }).Capacitor;
  if (!cap || typeof cap.getPlatform !== "function") return false;
  try {
    if (cap.getPlatform() !== "ios") return false;
  } catch {
    return false;
  }
  return Boolean(cap.Plugins?.MikeHealth);
}

const DIET_OPTIONS: { id: DietPattern; label: string }[] = [
  { id: "none", label: msg("No preference") },
  { id: "vegetarian", label: msg("Vegetarian") },
  { id: "vegan", label: msg("Vegan") },
];

const EXCLUSION_OPTIONS: { id: ExclusionTag; label: string }[] = [
  { id: "dairy", label: msg("Dairy") },
  { id: "eggs", label: msg("Eggs") },
  { id: "fish", label: msg("Fish") },
  { id: "peanuts", label: msg("Peanuts") },
  { id: "treeNuts", label: msg("Tree nuts") },
  { id: "gluten", label: msg("Gluten") },
];

/** The setup runs in six steps (see `sequence` below). The Apple Health step
 *  is a seventh, and only where Apple Health can really be offered (native
 *  iOS, not yet answered). */
const STEP_INDEX: Record<NutritionSetupStep, number> = {
  profile: 1,
  height: 2,
  weight: 3,
  goal: 4,
  activity: 5,
  exclusions: 6,
  reminders: 6,
  health: 0,
};

const WEIGHT_LB_BOUNDS = [round(WEIGHT_MIN_KG / KG_PER_LB, 0), round(WEIGHT_MAX_KG / KG_PER_LB, 0)];

/** Apple Health is synced but has nothing to go on yet: Mike still does not
 *  ask, because Apple Health will set the level as soon as it can. */
const HEALTH_WAITING_NOTE = msg("Nothing’s recorded in the last {days} days yet. As soon as it is, your level updates on its own.");
/** How long the Apple Health result stays on screen before the setup moves on. */
const HEALTH_CONFIRM_MS = 1400;
const HEALTH_UNAVAILABLE_NOTE = msg("Apple Health workouts aren’t available right now, so pick a level below.");
const HEALTH_DENIED_NOTE = msg(
  "Mike doesn’t have access to your Apple Health workouts. You can turn it on in Settings › Health › Data Access & Devices › Mike.",
);
const HEALTH_ACCESS_ERROR = msg(
  "Mike couldn’t ask Apple Health for access. Check Health access for Mike in Settings, then try again.",
);
const HEALTH_READ_ERROR = msg("Mike couldn’t read your Apple Health workouts. Try again.");

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function activityLabel(level: ActivityLevel | null): string {
  if (!level) return "";
  const label = ACTIVITY_OPTIONS.find((option) => option.id === level)?.label;
  return label ? t(label) : "";
}

/**
 * Calm, single-category onboarding setup:
 *   1. About you (Age & Gender)
 *   2. Height (with Imperial ft/in or Metric cm switcher)
 *   3. Weight
 *   4. Goal — lose, maintain or gain, and by how much
 *   5. Activity — from Apple Health workouts, or chosen by hand
 *   6. Foods to leave out
 *   7. Meal reminders — the times, and whether reminders are on at all
 *
 * Every field and step is optional and skippable. Values persist smoothly into
 * `bloom:v1` through `useNutritionProfile` and `setPreferences`.
 *
 * The activity level has two sources and they stay apart: the person's own
 * choice is always stored, and the level Apple Health derives is only used
 * while its override is on. The reminders step saves a validated schedule
 * before it asks for consent, and it never turns reminders on by itself.
 *
 * The goal is optional too: an absent goal is "maintain", which keeps the
 * published maintenance estimate exactly as it was.
 */
export function NutritionSetup({ onFinish, onBack, initialStep = "profile", skipExclusions = false, hideCalorieMode = false }: NutritionSetupProps) {
  const t = useT();
  // Settings and My Goals use the full editor and keep their own step order.
  const firstRun = skipExclusions && hideCalorieMode;
  const { state, dispatch } = useAppState();
  const {
    profile,
    update,
    appleHealthActivity,
    activityOverrideEnabled,
    coachEnabled,
  } = useNutritionProfile();
  const [step, setStep] = useState<NutritionSetupStep>(initialStep === "reminders" ? "exclusions" : initialStep);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const training = useTrainingOptional();
  // First run starts from the same region default as Train, because the weight
  // unit picked here is the one workouts use. A stored choice always wins.
  const [weightUnits, setWeightUnits] = useState<UnitSystem>(() =>
    firstRun && !storedUnitSystem()
      ? (training?.data.settings.unit ?? deviceDefaultUnit()) === "kg" ? "metric" : "imperial"
      : loadUnitSystem(),
  );
  /** The height's units. Only first run can set them apart from the weight's. */
  const [units, setUnits] = useState<UnitSystem>(() => (firstRun && storedUnitSystem() ? loadHeightUnitSystem() : weightUnits));
  /** Cards ease their new numbers in only after a switch, never on arrival. */
  const [unitsSwitched, setUnitsSwitched] = useState(false);

  // Local draft across the calm profile micro-steps
  const [age, setAge] = useState<string>(() => (profile.age == null ? (firstRun ? String(FIRST_RUN_AGE) : "") : String(profile.age)));
  const [sex, setSex] = useState<"" | "female" | "male">(() => profile.sex ?? "");
  const initialFtIn =
    profile.heightCm != null
      ? cmToFeetInches(profile.heightCm)
      : firstRun
        ? { feet: Math.floor(FIRST_RUN_HEIGHT_IN / 12), inches: FIRST_RUN_HEIGHT_IN % 12 }
        : null;
  const [heightFeet, setHeightFeet] = useState<string>(() => (initialFtIn ? String(initialFtIn.feet) : ""));
  const [heightInches, setHeightInches] = useState<string>(() => (initialFtIn ? String(initialFtIn.inches) : ""));
  const [heightCmText, setHeightCmText] = useState<string>(() =>
    profile.heightCm != null
      ? String(round(profile.heightCm, 1))
      : firstRun
        ? String(round(FIRST_RUN_HEIGHT_IN * 2.54, 1))
        : "",
  );
  const [weightLbText, setWeightLbText] = useState<string>(() =>
    profile.weightKg != null ? String(kgToLb(profile.weightKg)) : firstRun ? String(FIRST_RUN_WEIGHT_LB) : "",
  );
  const [weightKgText, setWeightKgText] = useState<string>(() =>
    profile.weightKg != null
      ? String(round(profile.weightKg, 1))
      : firstRun
        ? String(round(FIRST_RUN_WEIGHT_LB * 0.45359237, 1))
        : "",
  );
  const [activity, setActivity] = useState<string>(() => profile.activity ?? (firstRun ? FIRST_RUN_ACTIVITY : ""));
  const [spokenActivity, setSpokenActivity] = useState<ActivityLevel | null>(null);
  const [speechKey, setSpeechKey] = useState(0);
  const [showMethod, setShowMethod] = useDisclosureState<boolean>("nutrition-setup-method", false);

  // The goal: which way the target moves, and by how much. The change is
  // signed in kilograms; the ruler works on its size.
  const [goal, setGoal] = useState<WeightGoal>(() => profile.goal ?? "maintain");
  const [goalDelta, setGoalDelta] = useState<number>(() => {
    if (profile.goal === "track-only") return 0;
    const stored = profile.goalDeltaKg;
    if (stored != null && stored !== 0) return clampGoalDeltaKg(stored);
    return goalDeltaKg(profile.goal ?? "maintain", GOAL_DELTA_DEFAULT_KG);
  });
  const [goalPace, setGoalPace] = useState<number>(() => profile.goalPaceKgPerWeek ?? ((profile.goal ?? "maintain") === "gain" ? GOAL_PACE_DEFAULT_GAIN_KG : GOAL_PACE_DEFAULT_CUT_KG));

  // The calorie goal: automatic (the activity-adjusted estimate) or the
  // person's own whole number of kcal, kept as text until it is valid.
  const [calorieMode, setCalorieMode] = useState<CalorieMode>(
    () => (profile.calorieMode === "manual" && profile.manualCalories != null ? "manual" : "auto"),
  );
  const [manualCalories, setManualCalories] = useState<string>(
    () => (profile.calorieMode === "manual" && profile.manualCalories != null ? String(profile.manualCalories) : ""),
  );
  const [calorieError, setCalorieError] = useState<string | null>(null);
  /** The goal step was skipped: later saves leave the stored goal alone. */
  const [goalSkipped, setGoalSkipped] = useState(false);
  useEffect(() => {
    // Coming back to the goal step means the person is looking at it again.
    if (step === "goal") setGoalSkipped(false);
  }, [step]);

  // The activity step: where the level comes from.
  const [activitySource, setActivitySource] = useState<"sync" | "manual" | null>(
    () => profile.activitySource ?? (profile.activity ? "manual" : null),
  );
  const [activityBackStep, setActivityBackStep] = useState<"profile" | "weight" | "goal">("goal");
  const [activitySyncing, setActivitySyncing] = useState(false);
  const [activityNote, setActivityNote] = useState<string | null>(null);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [activityManual, setActivityManual] = useState(
    () => profile.activitySource === "manual" || (profile.activitySource == null && Boolean(profile.activity)),
  );
  /** Apple Health is synced but has no reading yet: no question is asked. */
  const [activityAwaitingHealth, setActivityAwaitingHealth] = useState(false);
  // A linked first run waits for Health even if there is no activity to read
  // yet. Background refreshes must never change the route under the user.
  const [skipsActivity, setSkipsActivity] = useState(() =>
    activityOverrideEnabled && (appleHealthActivity != null || (firstRun && isAppleHealthEnabled())),
  );
  const healthAdvance = useRef<number | null>(null);
  /** False until the person has moved between setup steps. The first step
   *  arrives with the whole setup (the walkthrough's own transition carries
   *  it in), so only later steps play their own entrance. */
  const hasMovedSteps = useRef(false);

  /** Whether the Apple Health offer is part of this setup. It is only true on
   *  native iOS where Apple Health is available, and not again once the person
   *  has connected or said "Not now". On the web it stays false: no step, no
   *  dead button. Decided once when the setup opens, so the count settles.
   *  On native iOS the offer starts OPTIMISTICALLY counted (the bridge is
   *  registered and the question is still open): the async availability answer
   *  can then only confirm the count (no change) or drop it to one step fewer,
   *  which moves the progress bar slightly FORWARD — never backward. */
  const [canOfferHealth] = useState(() =>
    !isAppleHealthEnabled() && !hasAnsweredAppleHealthOffer() && !(firstRun && skipsActivity),
  );
  const [offersHealth, setOffersHealth] = useState(() => canOfferHealth && nativeIosHealthBridge());

  const [fieldError, setFieldError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(() => Object.keys(profile).length > 0);
  const [advancing, setAdvancing] = useState(false);

  const backButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const finish = () => onFinish(profileSaved);

  // Count the longer path until the person links Health. Both first-run
  // branches converge at Goal. Back walks this same list in reverse.
  const activitySteps = skipsActivity ? [] : (["activity"] as const);
  const sequence: NutritionSetupStep[] = [
    "profile",
    "height",
    ...(firstRun ? [] : (["weight"] as const)),
    ...(offersHealth ? (["health"] as const) : []),
    ...(firstRun ? activitySteps : []),
    "goal",
    ...(firstRun ? [] : activitySteps),
    ...(skipExclusions ? [] : (["exclusions"] as const)),
  ];
  const totalSteps = sequence.length;
  const sequenceIndex = sequence.indexOf(step === "reminders" ? "exclusions" : step);
  const stepNum =
    sequenceIndex >= 0
      ? sequenceIndex + 1
      : step === "health"
        ? 0
        : skipsActivity && STEP_INDEX[step] > STEP_INDEX.activity
          ? STEP_INDEX[step] - 1
          : STEP_INDEX[step];

  /** The fill's visual ratio never moves backward except on an explicit Back
   *  navigation. A step count that settles asynchronously (the Apple Health
   *  availability answer) could otherwise shrink the ratio mid-step and drag
   *  the bar the wrong way; while moving forward (or standing still), the
   *  shown ratio is held at its high-water mark until the truth catches up.
   *  The label and the progressbar semantics always tell the real numbers. */
  const shownRatioRef = useRef(0);
  const rawRatio = stepNum > 0 && totalSteps > 0 ? stepNum / totalSteps : 0;
  if (direction === "back") {
    shownRatioRef.current = rawRatio;
  } else if (rawRatio > shownRatioRef.current) {
    shownRatioRef.current = rawRatio;
  }
  const progressRatio = shownRatioRef.current;

  useEffect(() => () => {
    if (healthAdvance.current != null) window.clearTimeout(healthAdvance.current);
  }, []);

  // Once the choice is on screen, keep it in this run's history even after
  // persisting the answer. A late bridge response cannot remove a live step.
  const checkHealth = canOfferHealth && (!firstRun || step === "profile" || step === "height");
  useEffect(() => {
    if (!checkHealth) return;
    let cancelled = false;
    void isAppleHealthAvailable().then((available) => {
      if (cancelled) return;
      setOffersHealth(available);
    });
    return () => {
      cancelled = true;
    };
  }, [checkHealth]);

  useLayoutEffect(() => {
    const button = backButton.current;
    const overlay = button?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    (stepHeading.current ?? button)?.focus({ preventScroll: true });
  }, [step]);

  const lastTrackedStep = useRef<OnboardingStepName | null>(null);
  const mappedStep: OnboardingStepName = step === "profile" ? "about" : step;
  useOverlayScreen(`onboarding_${mappedStep}`);

  useEffect(() => {
    if (lastTrackedStep.current === mappedStep) return;
    lastTrackedStep.current = mappedStep;
    trackOnboardingStep(mappedStep, { step_index: stepNum || undefined, unit_system: units, from_you: !firstRun });
    // Track once per step entry (StrictMode-deduped), not on unit toggle inside the step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappedStep]);

  const goTo = (next: NutritionSetupStep, dir: "forward" | "back") => {
    if (healthAdvance.current != null) {
      window.clearTimeout(healthAdvance.current);
      healthAdvance.current = null;
    }
    // Everything that changes what is on screen runs inside the transition's
    // update, so the picture of the step that is leaving is taken before any
    // of it (an error line, say) is cleared.
    transitionOnboarding(dir, () => {
      setFieldError(null);
      setStorageError(null);
      if (firstRun && step === "health") {
        setActivityError(null);
        setActivitySyncing(false);
        if (dir === "forward") setSkipsActivity(next === "goal");
      }
      setDirection(dir);
      hasMovedSteps.current = true;
      setStep(next);
    }, "setup");
  };

  /** Keep the choice for the body screens and, from first run, for workouts. */
  const persistUnits = (height: UnitSystem, weight: UnitSystem) => {
    saveUnitSystem(weight);
    if (!firstRun) return;
    saveHeightUnitSystem(height);
    training?.setData((data) => trainingInUnit(data, weight === "metric" ? "kg" : "lb"));
  };

  const switchWeightUnits = (next: UnitSystem) => {
    if (next === weightUnits) return;
    if (next === "metric") {
      const kg = lbToKg(weightLbText);
      if (kg != null && Number.isFinite(kg)) setWeightKgText(String(round(kg, 1)));
    } else {
      const kg = parseOptionalNumber(weightKgText);
      if (kg != null) setWeightLbText(String(kgToLb(kg)));
    }
    setWeightUnits(next);
  };

  const chooseUnits = (next: UnitSystem) => {
    if (next === units && next === weightUnits) return;
    trackEvent("onboarding_unit_system_selected", {
      unit_system: next,
      step: step === "profile" ? "about" : step,
    });
    if (next !== units) {
      if (next === "metric") {
        const cm = feetInchesToCm(heightFeet, heightInches);
        if (cm != null && Number.isFinite(cm)) setHeightCmText(String(round(cm, 1)));
      } else {
        const cm = parseOptionalNumber(heightCmText);
        if (cm != null) {
          const fi = cmToFeetInches(cm);
          setHeightFeet(String(fi.feet));
          setHeightInches(String(fi.inches));
        }
      }
      setUnits(next);
    }
    switchWeightUnits(next);
    setUnitsSwitched(true);
    persistUnits(next, next);
    setFieldError(null);
  };

  /** lbs or kg on its own: feet and inches with kilograms is a common mix. */
  const chooseWeightUnits = (next: UnitSystem) => {
    trackEvent("onboarding_unit_system_selected", { unit_system: next, step: "weight" });
    switchWeightUnits(next);
    setUnitsSwitched(true);
    persistUnits(units, next);
  };

  const resolvedHeightCm = (): number | undefined => {
    if (units === "imperial") return feetInchesToCm(heightFeet, heightInches);
    return parseOptionalNumber(heightCmText);
  };

  const resolvedWeightKg = (): number | undefined => {
    if (weightUnits === "imperial") return lbToKg(weightLbText);
    return parseOptionalNumber(weightKgText);
  };

  /** The profile as it stands in this session.
   *
   *  The activity is NOT part of it: the manual choice is stored on its own
   *  and only written when the person settles it on the activity step.
   *
   *  The goal IS part of it, and it stays optional: "maintain" is stored as
   *  no goal at all, which is exactly what the estimate expects.
   *
   *  `includeWeight: false` is the "Skip" on the weight step: the weight
   *  stays out of the saved profile. `includeGoal: false` leaves the stored
   *  goal exactly as it was. */
  /** The calorie goal this session settles. Automatic is stored as no
   *  calorie fields at all (an older profile); manual carries the typed whole
   *  number. A manual choice without a usable number never overwrites what is
   *  stored, and skipping the goal step leaves the stored goal untouched. */
  const calorieFields = (includeGoal: boolean): Pick<NutritionProfile, "calorieMode" | "manualCalories"> => {
    if (!includeGoal) return { calorieMode: profile.calorieMode, manualCalories: profile.manualCalories };
    if (calorieMode !== "manual" || goal === "track-only") return { calorieMode: undefined, manualCalories: undefined };
    const value = parseManualCalories(manualCalories);
    if (value == null) return { calorieMode: profile.calorieMode, manualCalories: profile.manualCalories };
    return { calorieMode: "manual", manualCalories: value };
  };

  const buildDraftProfile = (includeWeight = true, includeGoal = !goalSkipped): NutritionProfile => {
    const h = resolvedHeightCm();
    const w = includeWeight ? resolvedWeightKg() : undefined;
    const validHeight = h != null && Number.isFinite(h) ? h : undefined;
    const validWeight = w != null && Number.isFinite(w) ? w : undefined;
    const keepGoal = goal !== "maintain";
    const hasDeltaGoal = goal === "cut" || goal === "gain";
    return {
      ...profile,
      age: parseOptionalNumber(age),
      sex: sex === "female" || sex === "male" ? sex : undefined,
      heightCm: validHeight,
      weightKg: validWeight,
      activity: profile.activity,
      goal: includeGoal ? (keepGoal ? goal : undefined) : profile.goal,
      goalDeltaKg: includeGoal ? (hasDeltaGoal ? clampGoalDeltaKg(goalDelta) : undefined) : profile.goalDeltaKg,
      goalPaceKgPerWeek: includeGoal ? (hasDeltaGoal ? goalPace : undefined) : profile.goalPaceKgPerWeek,
      ...calorieFields(includeGoal),
    };
  };

  /** The manual activity level chosen in this session, or null. */
  const manualActivity = (): ActivityLevel | undefined =>
    ACTIVITY_OPTIONS.find((option) => option.id === activity)?.id;

  /** The level in charge right now: the Apple Health one while its override
   *  is on, the manual one otherwise. */
  const effectiveActivity = (): ActivityLevel | undefined => {
    if (activityOverrideEnabled && appleHealthActivity) return appleHealthActivity;
    return manualActivity() ?? profile.activity;
  };

  /** Apple Health answered the activity question on this step: show its
   *  level instead of asking. */
  const healthSetsActivity =
    activitySource === "sync" && !activityManual && activityOverrideEnabled && appleHealthActivity != null;

  /** The size of the goal change, in kilograms, as a positive number. */
  const goalMagnitudeKg = (): number => Math.abs(goalDelta);

  /** The signed goal change for the goal that is chosen right now. */
  const signedGoalDeltaKg = (): number => goalDeltaKg(goal, goalMagnitudeKg());

  /** Pick a goal. A cut or a gain starts on the default change, and the
   *  sign always follows the direction of the goal. */
  const chooseGoal = (next: WeightGoal) => {
    setGoal(next);
    if (next === "maintain" || next === "track-only") {
      setGoalDelta(0);
      return;
    }
    const magnitude = goalMagnitudeKg() || GOAL_DELTA_DEFAULT_KG;
    setGoalDelta(goalDeltaKg(next, magnitude));
    if (next !== goal) {
      setGoalPace(next === "gain" ? GOAL_PACE_DEFAULT_GAIN_KG : GOAL_PACE_DEFAULT_CUT_KG);
    }
  };

  /** The size of the change, as the ruler reports it. */
  const setGoalMagnitudeKg = (magnitudeKg: number) => {
    setGoalDelta(goalDeltaKg(goal, magnitudeKg));
  };

  const persistBody = (includeWeight = true) => {
    const nextDraft = buildDraftProfile(includeWeight);
    const hasAnyValue =
      nextDraft.age != null ||
      nextDraft.sex != null ||
      nextDraft.heightCm != null ||
      nextDraft.weightKg != null ||
      nextDraft.calorieMode != null ||
      profile.calorieMode != null || // a stored manual goal may be switched back to automatic
      nextDraft.activity != null;
    if (hasAnyValue) {
      const message = update(nextDraft);
      if (message) {
        setStorageError(message);
        return;
      }
      setProfileSaved(true);
    }
    trackEvent("onboarding_step_completed", {
      step: "weight",
      skipped: !includeWeight,
      unit_system: weightUnits,
      has_weight: nextDraft.weightKg != null,
      did_save_profile: hasAnyValue,
    });
    setActivityBackStep("goal");
    goTo(sequence[sequenceIndex + 1], "forward");
  };

  const manualCaloriesInvalid = goal !== "track-only" && calorieMode === "manual" && parseManualCalories(manualCalories) == null;

  const persistGoal = (includeGoal = true) => {
    if (includeGoal && manualCaloriesInvalid) {
      setCalorieError(manualCaloriesMessage());
      document.getElementById("ns-goal-calorie-manual")?.focus();
      return;
    }
    setGoalSkipped(!includeGoal);
    const nextDraft = buildDraftProfile(true, includeGoal);
    if (firstRun) {
      nextDraft.activitySource = skipsActivity ? "sync" : "manual";
      // A Health-derived level belongs to the local override, not the
      // manual field that is backed up with the nutrition profile.
      if (!skipsActivity) nextDraft.activity = manualActivity();
    }
    const hasAnyValue =
      nextDraft.age != null ||
      nextDraft.sex != null ||
      nextDraft.heightCm != null ||
      nextDraft.weightKg != null ||
      nextDraft.goal != null ||
      nextDraft.calorieMode != null ||
      profile.calorieMode != null || // a stored manual goal may be switched back to automatic
      nextDraft.activity != null;
    if (hasAnyValue) {
      const message = update(nextDraft);
      if (message) {
        setStorageError(message);
        return;
      }
      setProfileSaved(true);
    }
    trackEvent("onboarding_step_completed", {
      step: "goal",
      skipped: !includeGoal,
      did_save_profile: hasAnyValue,
    });
    if (firstRun) {
      transitionOnboarding("forward", () => onFinish(hasAnyValue || profileSaved));
    } else {
      goToActivityOrPast();
    }
  };

  /** Forward to the activity step — or straight past it when Apple Health
   *  already sets the level, because there is nothing to ask. */
  const goToActivityOrPast = () => {
    if (!skipsActivity) {
      goTo("activity", "forward");
      return;
    }
    trackEvent("onboarding_step_completed", {
      step: "activity",
      skipped: false,
      did_save_profile: profileSaved,
    });
    goPastActivity();
  };

  /** After the activity step: the exclusions step, or the end of the setup
   *  when this run leaves exclusions out. */
  const goPastActivity = () => {
    if (skipExclusions) {
      transitionOnboarding("forward", () => finish());
      return;
    }
    goTo("exclusions", "forward");
  };

  const persistAndGoExclusions = (includeActivity = true) => {
    const nextDraft = buildDraftProfile();
    const chosen = manualActivity();
    const withActivity: NutritionProfile = includeActivity
      ? { ...nextDraft, activity: chosen ?? nextDraft.activity, activitySource: activitySource ?? nextDraft.activitySource }
      : nextDraft;
    const hasAnyValue =
      withActivity.age != null ||
      withActivity.sex != null ||
      withActivity.heightCm != null ||
      withActivity.weightKg != null ||
      withActivity.goal != null ||
      withActivity.calorieMode != null ||
      profile.calorieMode != null || // a stored manual goal may be switched back to automatic
      withActivity.activity != null;
    if (hasAnyValue) {
      const message = update(withActivity);
      if (message) {
        setStorageError(message);
        return;
      }
      setProfileSaved(true);
    }
    trackEvent("onboarding_step_completed", {
      step: "activity",
      skipped: !includeActivity,
      did_save_profile: hasAnyValue,
    });
    goPastActivity();
  };
  /** The latest Continue, for the timed move-on after an Apple Health sync. */
  const advanceFromActivity = useRef(persistAndGoExclusions);
  advanceFromActivity.current = persistAndGoExclusions;

  const submitAbout = (event: React.FormEvent) => {
    event.preventDefault();
    if (age.trim() !== "") {
      const check = validateNutritionProfile({ age, heightCm: "", weightKg: "" });
      const err = check.errors.find((e) => e.field === "age");
      if (err) {
        setFieldError(err.message);
        return;
      }
    }
    trackEvent("onboarding_step_completed", {
      step: "about",
      skipped: false,
      has_age: age.trim() !== "",
      has_gender: sex !== "",
    });
    goTo("height", "forward");
  };

  const submitHeight = (event: React.FormEvent) => {
    event.preventDefault();
    if (units === "imperial") {
      const ftTrim = heightFeet.trim();
      const inTrim = heightInches.trim();
      if (ftTrim !== "" || inTrim !== "") {
        const inc = inTrim === "" ? 0 : Number(inTrim);
        if (!Number.isFinite(inc) || inc < 0 || inc >= 12) {
          setFieldError(t("Enter inches between 0 and 11.9."));
          return;
        }
        const cm = feetInchesToCm(heightFeet, heightInches);
        const check = validateNutritionProfile({ age: "", heightCm: cm == null ? "" : String(cm), weightKg: "" });
        if (!check.valid) {
          setFieldError(t("Enter a height between 4 ft 0 in and 7 ft 10 in."));
          return;
        }
      }
    } else if (heightCmText.trim() !== "") {
      const check = validateNutritionProfile({ age: "", heightCm: heightCmText, weightKg: "" });
      const err = check.errors.find((e) => e.field === "heightCm");
      if (err) {
        setFieldError(err.message);
        return;
      }
    }
    trackEvent("onboarding_step_completed", {
      step: "height",
      skipped: false,
      unit_system: units,
      has_height: resolvedHeightCm() != null,
    });
    goTo("weight", "forward");
  };

  const submitWeight = (event: React.FormEvent) => {
    event.preventDefault();
    if (weightUnits === "imperial") {
      if (weightLbText.trim() !== "") {
        const kg = lbToKg(weightLbText);
        const check = validateNutritionProfile({ age: "", heightCm: "", weightKg: kg == null ? "" : String(kg) });
        if (!check.valid) {
          setFieldError(t("Enter a weight between {min} and {max} lb.", { min: WEIGHT_LB_BOUNDS[0], max: WEIGHT_LB_BOUNDS[1] }));
          return;
        }
      }
    } else if (weightKgText.trim() !== "") {
      const check = validateNutritionProfile({ age: "", heightCm: "", weightKg: weightKgText });
      const err = check.errors.find((e) => e.field === "weightKg");
      if (err) {
        setFieldError(err.message);
        return;
      }
    }
    persistBody(true);
  };

  /** First run: the height and the weight are asked on one screen. The rulers
   *  only offer values the profile accepts, so this saves and moves on. */
  const submitBody = () => {
    // What is on screen is what is kept, even when nobody touched the switch.
    persistUnits(units, weightUnits);
    trackEvent("onboarding_step_completed", {
      step: "height",
      skipped: false,
      unit_system: units,
      has_height: resolvedHeightCm() != null,
    });
    persistBody(true);
  };

  /** Read the Apple Health workouts and let them set the activity level.
   *
   *  The access request and the read happen here, on the tap — never on
   *  load. Nothing is stored unless the summary supports a level, and a
   *  window with no workouts (or a device that cannot serve them) falls
   *  back to the person's own choice instead of pretending. */
  const syncWorkouts = async () => {
    setActivitySource("sync");
    setActivityNote(null);
    setActivityError(null);
    setActivityAwaitingHealth(false);
    setActivitySyncing(true);
    const result = await syncAppleHealthWorkoutActivity();
    setActivitySyncing(false);
    // The same system sheet also covers energy, sleep, weight and glucose.
    if ((result.outcome === "synced" || result.outcome === "no_data") && !isAppleHealthEnabled()) {
      setAppleHealthEnabled(true);
    }
    if (result.outcome === "synced" && result.activity) {
      setActivityManual(false);
      setActivityNote(
        result.persisted
          ? t("Apple Health sets your activity level: {level}.", { level: activityLabel(result.activity) })
          : t("Mike couldn’t save that, so nothing was changed."),
      );
      // Apple Health answered the question, so there is nothing left to ask
      // here: show the result for a moment, then move on by itself.
      if (result.persisted) {
        cue("success");
        if (healthAdvance.current != null) window.clearTimeout(healthAdvance.current);
        healthAdvance.current = window.setTimeout(() => {
          healthAdvance.current = null;
          advanceFromActivity.current(true);
        }, HEALTH_CONFIRM_MS);
      }
      return;
    }
    if (result.outcome === "no_data") {
      // Synced, with nothing to read yet. Apple Health still decides: no
      // picker, just a note that the level fills in on its own.
      setActivityManual(false);
      setActivityAwaitingHealth(true);
      return;
    }
    setActivityManual(true);
    if (result.outcome === "unavailable") setActivityNote(t(HEALTH_UNAVAILABLE_NOTE));
    else if (result.outcome === "denied") setActivityNote(t(HEALTH_DENIED_NOTE));
    else if (result.outcome === "access_error") setActivityError(t(HEALTH_ACCESS_ERROR));
    else setActivityError(t(HEALTH_READ_ERROR));
  };

  /** The person keeps their own choice: the override goes off and the manual
   *  level is theirs again. The stored manual level is never forgotten. */
  const chooseManualActivity = () => {
    setActivitySource("manual");
    setActivityManual(true);
    setActivityAwaitingHealth(false);
    setActivityNote(null);
    setActivityError(null);
    if (!setAppleHealthActivityOverrideEnabled(false)) {
      setActivityError(t("Mike couldn’t turn off the Apple Health activity. Nothing was changed."));
    }
  };

  const answerHealth = async (link: boolean) => {
    if (activitySyncing) return;
    setActivityError(null);
    if (link && !skipsActivity) {
      setActivitySyncing(true);
      const result = await syncAppleHealthWorkoutActivity();
      const connected = result.outcome === "synced" || result.outcome === "no_data";
      if (!connected || !result.persisted || !setAppleHealthEnabled(true)) {
        setActivitySyncing(false);
        // The sync helper records opt-in before asking. Don't leave a failed
        // attempt driving targets or refreshing in the background.
        if (!activityOverrideEnabled) setAppleHealthActivityOverrideEnabled(false);
        setActivityError(connected ? t("Mike couldn’t save the connection. Try again or set your activity manually.")
          : result.outcome === "denied" ? t(HEALTH_DENIED_NOTE)
          : result.outcome === "access_error" ? t(HEALTH_ACCESS_ERROR)
          : result.outcome === "unavailable" ? t("Apple Health is unavailable. You can set your activity manually.")
          : t(HEALTH_READ_ERROR));
        return;
      }
      cue("success");
    } else if (!link) {
      // Going Back from Goal can undo a link made on this screen. An
      // existing connection is never offered this question in the first place.
      if (activityOverrideEnabled && !setAppleHealthActivityOverrideEnabled(false)) {
        setActivityError(t("Mike couldn’t change the connection. Please try again."));
        return;
      }
      if (skipsActivity && !setAppleHealthEnabled(false)) {
        if (activityOverrideEnabled) setAppleHealthActivityOverrideEnabled(true);
        setActivityError(t("Mike couldn’t change the connection. Please try again."));
        return;
      }
    }
    recordAppleHealthOfferAnswer(link ? "connected" : "declined");
    trackEvent("onboarding_step_completed", { step: "health" });
    goTo(link ? "goal" : "activity", "forward");
  };

  const pickManualActivity = (option: ActivityLevel) => {
    const next = activity === option ? "" : option;
    setActivity(next);
    setSpokenActivity(next ? option : null);
    if (next) setSpeechKey((k) => k + 1);
    trackEvent("onboarding_activity_inspected", {
      selected: Boolean(next),
      surface: "onboarding",
    });
  };

  /** The first-run height, in inches or centimetres as the units say. */
  const heightValue = (): number => {
    if (units === "imperial") {
      const ft = Number(heightFeet);
      const inc = Number(heightInches);
      const total = (Number.isFinite(ft) ? ft : 0) * 12 + (Number.isFinite(inc) ? inc : 0);
      return Math.round(total) || FIRST_RUN_HEIGHT_IN;
    }
    return Math.round(parseOptionalNumber(heightCmText) ?? FIRST_RUN_HEIGHT_IN * 2.54);
  };
  const setHeightValue = (value: number) => {
    if (units === "imperial") {
      setHeightFeet(String(Math.floor(value / 12)));
      setHeightInches(String(value % 12));
      setHeightCmText(String(round(value * 2.54, 1)));
    } else {
      setHeightCmText(String(value));
      const fi = cmToFeetInches(value);
      setHeightFeet(String(fi.feet));
      setHeightInches(String(Math.round(fi.inches)));
    }
  };
  /** The first-run weight, in pounds or kilograms as the units say. */
  const weightValue = (): number => {
    if (weightUnits === "imperial") return Math.round(parseOptionalNumber(weightLbText) ?? FIRST_RUN_WEIGHT_LB);
    return round(parseOptionalNumber(weightKgText) ?? FIRST_RUN_WEIGHT_LB * KG_PER_LB, 1);
  };
  const setWeightValue = (value: number) => {
    if (weightUnits === "imperial") {
      setWeightLbText(String(value));
      setWeightKgText(String(round(value * KG_PER_LB, 1)));
    } else {
      setWeightKgText(String(value));
      setWeightLbText(String(kgToLb(value)));
    }
  };

  const advanceFromExclusions = (clearExclusions = false) => {
    if (advancing) return;
    setAdvancing(true);
    dispatch({
      type: "setPreferences",
      preferences: clearExclusions
        ? { ...state.preferences, exclusions: [] }
        : { ...state.preferences },
    });
    trackEvent("onboarding_step_completed", {
      step: "exclusions",
      skipped: clearExclusions,
    });
    setAdvancing(false);
    // The whole setup hands off to the walkthrough's next screen, so the
    // walkthrough's step host (not the setup's inner step) is what animates.
    transitionOnboarding("forward", () => finish());
  };

  const chooseDiet = (diet: DietPattern) => {
    dispatch({ type: "setPreferences", preferences: { ...state.preferences, diet } });
  };

  const setExclusions = (exclusions: ExclusionTag[]) => {
    dispatch({ type: "setPreferences", preferences: { ...state.preferences, exclusions } });
  };

  const handleBack = () => {
    if (step === "profile") {
      if (onBack) onBack();
      else finish();
      return;
    }
    if (firstRun && sequenceIndex > 0) goTo(sequence[sequenceIndex - 1], "back");
    else if (step === "height") goTo("profile", "back");
    else if (step === "weight") goTo("height", "back");
    else if (step === "health") goTo("weight", "back");
    else if (step === "goal") goTo(offersHealth ? "health" : "weight", "back");
    else if (step === "activity") goTo(activityBackStep, "back");
    else if (step === "exclusions") goTo(skipsActivity ? activityBackStep : "activity", "back");
    else if (step === "reminders") goTo("exclusions", "back");
    else goTo("exclusions", "back");
  };

  const previewProfile: NutritionProfile = {
    ...buildDraftProfile(),
    activity: effectiveActivity(),
  };
  const manualOn = goal !== "track-only" && calorieMode === "manual";
  const manualValue = manualOn ? parseManualCalories(manualCalories) : null;
  const preview =
    step === "weight" || step === "goal" || step === "activity"
      ? manualOn && manualValue == null
        ? null
        : estimateNutritionTargets(previewProfile, { coachEnabled })
      : null;

  /** The live target for the goal that is chosen right now. */
  const hasDeltaGoal = goal === "cut" || goal === "gain";
  const goalProfile: NutritionProfile = {
    ...previewProfile,
    goal: goal === "maintain" ? undefined : goal,
    goalDeltaKg: hasDeltaGoal ? signedGoalDeltaKg() : undefined,
    goalPaceKgPerWeek: hasDeltaGoal ? goalPace : undefined,
  };
  const goalTargets = manualOn && manualValue == null ? null : estimateNutritionTargets(goalProfile, { coachEnabled });
  /** What automatic would suggest, shown beside the choice while it exists. */
  const goalAutoTargets = estimateNutritionTargets({ ...goalProfile, calorieMode: undefined, manualCalories: undefined }, { coachEnabled });
  /** The weight the goal aims at, when the person told us their weight. */
  const currentWeightKg = resolvedWeightKg() ?? profile.weightKg ?? null;
  /** The exclusions step only offers "No exclusions" while there is nothing
   *  to leave out. Once a pattern or an allergen is chosen, the step is
   *  finished with a plain Continue. */
  const hasExclusions = state.preferences.diet !== "none" || state.preferences.exclusions.length > 0;

  return (
    <div
      className="ns-flow"
      data-testid="nutrition-setup"
      data-step={step}
      data-tv3={firstRun ? "true" : undefined}
      data-tv3-fam={firstRun ? TARGETS_STEP_FAMILIES[step] : undefined}
    >
      <div className="ns-top" data-onb-header>
        {firstRun ? (
          <OnboardingBackButton innerRef={backButton} testId="ns-back" disabled={activitySyncing} onClick={handleBack} />
        ) : (
          <button
            ref={backButton}
            type="button"
            className="fm-back"
            data-testid="ns-back"
            disabled={activitySyncing}
            onClick={handleBack}
          >
            {t("Back")}
          </button>
        )}
        {firstRun ? (
          <TargetsProgress step={Math.max(1, stepNum)} total={totalSteps} />
        ) : (
          <p className="ns-header-label">{stepNum === 0 ? t("Setup") : t("{step} of {total}", { step: stepNum, total: totalSteps })}</p>
        )}
      </div>

      {stepNum !== 0 && !firstRun ? (
        <OnboardingProgress
          chapter={3}
          fill={progressRatio}
          className="ns-progress"
          fillClassName="ns-progress-fill"
          ariaLabel={t("Setup progress")}
          ariaNow={stepNum}
          ariaMax={totalSteps}
        />
      ) : null}

      <div
        className="ns-step-content"
        data-direction={direction}
        data-enter="true"
        data-first={hasMovedSteps.current ? undefined : "true"}
        key={step}
      >
        {firstRun && step === "profile" ? (
          <form className="ns-form tv3-form" onSubmit={submitAbout} noValidate>
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("Make it yours")}</h1>
            <p className="fm-profile-intro">{t("Your age and gender help Mike set your daily nutrient targets.")}</p>
            <AgeWheel
              value={Number(age) || FIRST_RUN_AGE}
              min={AGE_MIN}
              max={AGE_WHEEL_MAX}
              onChange={(next) => {
                setAge(String(next));
                setFieldError(null);
              }}
            />

            <GenderSwitch value={sex} onChange={setSex} />

            <div className="ns-actions tv3-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-about-continue" data-onb-cta>
                {t("Continue")}
              </button>
            </div>
          </form>
        ) : firstRun && step === "height" ? (
          <form
            className="ns-form tv3-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitBody();
            }}
            noValidate
          >
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("Your height and weight")}</h1>

            <div className="ns-unit-segmented tv3-units" role="group" aria-label={t("Measurement system")}>
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" && weightUnits === units ? " is-selected" : ""}`}
                aria-pressed={units === "imperial" && weightUnits === units}
                data-testid="ns-unit-imperial"
                onClick={() => chooseUnits("imperial")}
              >
                {t("Imperial")}
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" && weightUnits === units ? " is-selected" : ""}`}
                aria-pressed={units === "metric" && weightUnits === units}
                data-testid="ns-unit-metric"
                onClick={() => chooseUnits("metric")}
              >
                {t("Metric")}
              </button>
            </div>

            <div className="tv3-body-card" data-testid="ns-height-card">
              <p className="tv3-body-label">{t("Height")}</p>
              <div className="tv3-body-swap" key={units} data-switched={unitsSwitched || undefined}>
              <p className="tv3-body-value" data-testid="ns-height-value">
                {units === "imperial"
                  ? `${Math.floor(heightValue() / 12)}′ ${heightValue() % 12}″`
                  : `${heightValue()} cm`}
              </p>
              <BodyRuler
                label={t("Height")}
                testId="ns-height-ruler"
                min={units === "imperial" ? HEIGHT_IN_RANGE[0] : HEIGHT_CM_RANGE[0]}
                max={units === "imperial" ? HEIGHT_IN_RANGE[1] : HEIGHT_CM_RANGE[1]}
                step={1}
                value={heightValue()}
                isMajor={units === "imperial" ? (v) => v % 12 === 0 : (v) => v % 10 === 0}
                valueText={
                  units === "imperial"
                    ? t("{feet} feet {inches} inches", { feet: Math.floor(heightValue() / 12), inches: heightValue() % 12 })
                    : t("{cm} centimetres", { cm: heightValue() })
                }
                onChange={setHeightValue}
              />
              </div>
            </div>

            <div className="tv3-body-card" data-testid="ns-weight-card">
              <div className="tv3-body-head">
                <p className="tv3-body-label">{t("Weight")}</p>
                <UnitSwitch
                  value={weightUnits === "metric" ? "kg" : "lb"}
                  onChange={(unit) => chooseWeightUnits(unit === "kg" ? "metric" : "imperial")}
                  label={t("Weight unit")}
                />
              </div>
              <div className="tv3-body-swap" key={weightUnits} data-switched={unitsSwitched || undefined}>
              <p className="tv3-body-value" data-testid="ns-weight-value">
                {weightUnits === "imperial" ? `${weightValue()} lb` : `${weightValue()} kg`}
              </p>
              <BodyRuler
                label={t("Weight")}
                testId="ns-weight-ruler"
                min={weightUnits === "imperial" ? WEIGHT_LB_RANGE[0] : WEIGHT_KG_RANGE[0]}
                max={weightUnits === "imperial" ? WEIGHT_LB_RANGE[1] : WEIGHT_KG_RANGE[1]}
                step={weightUnits === "imperial" ? 1 : 0.5}
                value={weightValue()}
                isMajor={weightUnits === "imperial" ? (v) => v % 10 === 0 : (v) => v % 5 === 0}
                valueText={weightUnits === "imperial" ? t("{lb} pounds", { lb: weightValue() }) : t("{kg} kilograms", { kg: weightValue() })}
                onChange={setWeightValue}
              />
              </div>
            </div>

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions tv3-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-height-continue" data-onb-cta>
                {t("Continue")}
              </button>
            </div>
          </form>
        ) : firstRun && step === "health" ? (
          <FirstRunHealth
            headingRef={stepHeading}
            linked={skipsActivity}
            busy={activitySyncing}
            error={activityError}
            onAnswer={answerHealth}
          />
        ) : firstRun && step === "goal" ? (
          <div className="ns-form tv3-form">
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("What’s your goal?")}</h1>

            <GoalCardsV3 value={goal} onChange={chooseGoal} />
            {skipsActivity ? (
              <p className="tv3-health-source">
                <Icon name="heart" size={20} filled />
                {appleHealthActivity
                  ? t("Apple Health · {level}", { level: activityLabel(appleHealthActivity) })
                  : t("Apple Health linked. Your targets will update when activity data is available.")}
              </p>
            ) : null}

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions tv3-actions">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-goal-continue"
                data-onb-cta
                onClick={() => persistGoal(true)}
              >
                {t("Continue")}
              </button>
            </div>
          </div>
        ) : firstRun && step === "activity" ? (
          <div className="ns-form tv3-form">
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("How active are you?")}</h1>

            <ActivitySlider
              value={ACTIVITY_OPTIONS.find((option) => option.id === activity)?.id ?? FIRST_RUN_ACTIVITY}
              onChange={(level) => {
                setActivitySource("manual");
                setActivity(level);
                trackEvent("onboarding_activity_inspected", {
                  selected: true,
                  surface: "onboarding",
                });
              }}
            />

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions tv3-actions">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-activity-continue"
                data-onb-cta
                onClick={() => {
                  trackEvent("onboarding_step_completed", { step: "activity", skipped: false });
                  goTo("goal", "forward");
                }}
              >
                {t("Continue")}
              </button>
            </div>
          </div>
        ) : step === "profile" ? (
          <form className="ns-form" onSubmit={submitAbout} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("Make it yours")}</h1>
                <p className="ns-body">{t.rich("<b>Your age and gender</b> set your daily vitamin and mineral targets.", { b: (s) => <strong className="ns-body-strong">{s}</strong> })}</p>
              </div>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-age">
                {t("Age (years)")}
              </label>
              <div className="ns-input-unit-wrap">
                <input
                  id="ns-age"
                  data-testid="ns-age-input"
                  className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                  type="number"
                  inputMode="numeric"
                  placeholder="28"
                  min={AGE_MIN}
                  max={AGE_MAX}
                  step={1}
                  value={age}
                  aria-invalid={fieldError ? true : undefined}
                  aria-describedby={fieldError ? "ns-step-error" : undefined}
                  onChange={(e) => {
                    setAge(e.target.value);
                    setFieldError(null);
                  }}
                />
                <span className="ns-input-unit" aria-hidden="true">yr</span>
              </div>
              {fieldError ? (
                <p className="ns-error" id="ns-step-error" role="alert">
                  {fieldError}
                </p>
              ) : null}
            </div>

            <div className="ns-field">
              <span className="ns-label" id="ns-gender-label">
                {t("Gender (for nutrition references)")}
              </span>
              <div className="ns-choice-stack" role="radiogroup" aria-labelledby="ns-gender-label">
                {GENDER_OPTIONS.map((option) => {
                  const selected = sex === option.id;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`ns-choice-card${selected ? " is-selected" : ""}`}
                      onClick={() => setSex(option.id)}
                    >
                      <span>{t(option.label)}</span>
                      <span className="ns-choice-check" aria-hidden="true">
                        <Icon name="check" size={16} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ns-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-about-continue">
                {t("Continue")}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-skip-for-now"
                onClick={() => {
                  trackEvent("onboarding_step_completed", {
                    step: "about",
                    skipped: true,
                    has_age: false,
                    has_gender: false,
                  });
                  setActivityBackStep("profile");
                  goToActivityOrPast();
                }}
              >
                {t("Skip profile details")}
              </button>
            </div>
          </form>
        ) : step === "height" ? (
          <form className="ns-form" onSubmit={submitHeight} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("How tall are you?")}</h1>
              </div>
            </div>

            <div className="ns-unit-segmented" role="group" aria-label={t("Measurement system")}>
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                data-testid="ns-unit-imperial"
                onClick={() => chooseUnits("imperial")}
              >
                {t("Imperial")}
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                data-testid="ns-unit-metric"
                onClick={() => chooseUnits("metric")}
              >
                {t("Metric")}
              </button>
            </div>

            {units === "imperial" ? (
              <div className="ns-ftin-row">
                <div className="ns-field">
                  <label className="ns-label" htmlFor="ns-height-ft">
                    {t("Feet")}
                  </label>
                  <div className="ns-input-unit-wrap">
                    <input
                      id="ns-height-ft"
                      className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                      type="number"
                      inputMode="numeric"
                      placeholder="5"
                      min={3}
                      max={8}
                      step={1}
                      value={heightFeet}
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={fieldError ? "ns-step-error" : undefined}
                      onChange={(e) => {
                        setHeightFeet(e.target.value);
                        setFieldError(null);
                      }}
                    />
                    <span className="ns-input-unit" aria-hidden="true">ft</span>
                  </div>
                </div>
                <div className="ns-field">
                  <label className="ns-label" htmlFor="ns-height-in">
                    {t("Inches")}
                  </label>
                  <div className="ns-input-unit-wrap">
                    <input
                      id="ns-height-in"
                      className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                      type="number"
                      inputMode="decimal"
                      placeholder="8"
                      min={0}
                      max={11.5}
                      step={0.5}
                      value={heightInches}
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={fieldError ? "ns-step-error" : undefined}
                      onChange={(e) => {
                        setHeightInches(e.target.value);
                        setFieldError(null);
                      }}
                    />
                    <span className="ns-input-unit" aria-hidden="true">in</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="ns-field">
                <label className="ns-label" htmlFor="ns-height-cm">
                  {t("Height (cm)")}
                </label>
                <div className="ns-input-unit-wrap">
                  <input
                    id="ns-height-cm"
                    className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                    type="number"
                    inputMode="decimal"
                    placeholder="172"
                    min={HEIGHT_MIN_CM}
                    max={HEIGHT_MAX_CM}
                    step={0.5}
                    value={heightCmText}
                    aria-invalid={fieldError ? true : undefined}
                    aria-describedby={fieldError ? "ns-step-error" : undefined}
                    onChange={(e) => {
                      setHeightCmText(e.target.value);
                      setFieldError(null);
                    }}
                  />
                  <span className="ns-input-unit" aria-hidden="true">cm</span>
                </div>
              </div>
            )}

            {fieldError ? (
              <p className="ns-error" id="ns-step-error" role="alert">
                {fieldError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-height-continue">
                {t("Continue")}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-height-skip"
                onClick={() => {
                  trackEvent("onboarding_step_completed", {
                    step: "height",
                    skipped: true,
                    unit_system: units,
                    has_height: false,
                  });
                  goTo("weight", "forward");
                }}
              >
                {t("Skip")}
              </button>
            </div>
          </form>
        ) : step === "weight" ? (
          <form className="ns-form" onSubmit={submitWeight} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("What’s your weight?")}</h1>
              </div>
            </div>

            <div className="ns-unit-segmented" role="group" aria-label={t("Weight unit")}>
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                onClick={() => chooseUnits("imperial")}
              >
                {t("Imperial")}
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                onClick={() => chooseUnits("metric")}
              >
                {t("Metric")}
              </button>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-weight">
                {units === "imperial" ? t("Weight (lb)") : t("Weight (kg)")}
              </label>
              <div className="ns-input-unit-wrap">
                <input
                  id="ns-weight"
                  className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                  type="number"
                  inputMode="decimal"
                  placeholder={units === "imperial" ? "155" : "70"}
                  step={0.5}
                  min={units === "imperial" ? WEIGHT_LB_BOUNDS[0] : WEIGHT_MIN_KG}
                  max={units === "imperial" ? WEIGHT_LB_BOUNDS[1] : WEIGHT_MAX_KG}
                  value={units === "imperial" ? weightLbText : weightKgText}
                  aria-invalid={fieldError ? true : undefined}
                  aria-describedby={fieldError ? "ns-step-error" : undefined}
                  onChange={(e) => {
                    if (units === "imperial") setWeightLbText(e.target.value);
                    else setWeightKgText(e.target.value);
                    setFieldError(null);
                  }}
                />
                <span className="ns-input-unit" aria-hidden="true">
                  {units === "imperial" ? "lb" : "kg"}
                </span>
              </div>
              {fieldError ? (
                <p className="ns-error" id="ns-step-error" role="alert">
                  {fieldError}
                </p>
              ) : null}
            </div>

            {preview && !hideCalorieMode ? (
              <section
                className="ns-suggestion"
                aria-label={manualOn ? t("Your daily calorie goal") : goal !== "maintain" ? t("Suggested daily target") : t("Estimated maintenance")}
                data-testid="nutrition-profile-preview"
              >
                <p className="ns-suggestion-label">
                  {manualOn ? t("Your daily calorie goal") : goal !== "maintain" ? t("Suggested daily target") : t("Estimated maintenance")}
                </p>
                <p className="ns-energy-value">{t("{energy} kcal per day", { energy: groupThousands(preview.energy) })}</p>
                <p className="ns-suggestion-macros">
                  {t("Protein {protein} g · Carbs {carbs} g · Fat {fat} g", { protein: formatNumber(preview.protein, "g"), carbs: formatNumber(preview.carbohydrates, "g"), fat: formatNumber(preview.totalFat, "g") })}
                </p>
              </section>
            ) : null}

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-weight-continue">
                {t("Continue")}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-weight-skip"
                onClick={() => persistBody(false)}
              >
                {t("Skip")}
              </button>
            </div>

            <div className="ns-estimate-method">
              <button
                type="button"
                className="text-link"
                aria-expanded={showMethod}
                aria-controls="ns-onboarding-method"
                onClick={() => setShowMethod(!showMethod)}
              >
                {t("How targets work")}
              </button>
              <p id="ns-onboarding-method" hidden={!showMethod}>
                {manualOn
                  ? t("You set your own daily calories, so Mike uses that number as it is and does not recalculate it. Protein, carbs and fat follow your goal.")
                  : t("Mifflin–St Jeor × activity, for maintenance. Calories split 20% protein, 50% carbs, 30% fat.")}
              </p>
            </div>
          </form>
        ) : step === "goal" ? (
          <div className="ns-form">
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("What’s your goal?")}</h1>
              </div>
            </div>

            <div className="ns-field">
              <span className="ns-label" id="ns-goal-label">
                {t("Weight goal")}
              </span>
              <div className="ns-choice-stack" role="radiogroup" aria-labelledby="ns-goal-label">
                {WEIGHT_GOALS.map((option) => {
                  const selected = goal === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`ns-choice-card ns-choice-card--stacked${selected ? " is-selected" : ""}`}
                      data-testid={`ns-goal-${option.id}`}
                      onClick={() => chooseGoal(option.id)}
                    >
                      <span className="ns-choice-copy">
                        <span className="ns-choice-title">{t(option.label)}</span>
                        <span className="ns-choice-hint">{t(option.hint)}</span>
                      </span>
                      <span className="ns-choice-check" aria-hidden="true">
                        <Icon name="check" size={16} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {goal === "maintain" ? null : goal === "track-only" ? (
              <div className="ns-track-only-note" data-testid="ns-goal-track-only-note">
                <p>
                  {t("Mike will show what you’ve eaten and your vitamin and mineral coverage, without a calorie target.")}
                </p>
              </div>
            ) : (
              <div className="ns-wheel-reveal" key={goal}>
                <WeightGoalWheel
                  goal={goal}
                  units={weightUnits}
                  magnitudeKg={goalMagnitudeKg()}
                  currentWeightKg={currentWeightKg}
                  onChange={setGoalMagnitudeKg}
                  calories={manualOn ? null : goalTargets?.energy ?? null}
                  caloriesLabel={goal === "cut" ? t("Cut target") : t("Gain target")}
                />
                <GoalPacePanel
                  goal={goal}
                  units={weightUnits}
                  magnitudeKg={goalMagnitudeKg()}
                  paceKgPerWeek={goalPace}
                  onPaceChange={setGoalPace}
                  calories={goalTargets?.energy ?? null}
                  manualCalories={manualOn && manualValue != null}
                  sex={sex === "female" || sex === "male" ? sex : undefined}
                />
              </div>
            )}

            {goal !== "track-only" && !hideCalorieMode ? (
              <CalorieGoalField
                idPrefix="ns-goal"
                mode={calorieMode}
                value={manualCalories}
                onModeChange={(next) => {
                  setCalorieMode(next);
                  setCalorieError(null);
                  setStorageError(null);
                  // Start the manual number from today's automatic estimate,
                  // so it is edited rather than typed from nothing.
                  if (next === "manual" && manualCalories.trim() === "" && goalAutoTargets) {
                    setManualCalories(String(goalAutoTargets.energy));
                  }
                }}
                onValueChange={(value) => {
                  setManualCalories(value);
                  setCalorieError(null);
                  setStorageError(null);
                }}
                error={calorieError}
                autoEnergy={goalAutoTargets?.energy ?? null}
                testIdPrefix="ns-goal-calorie"
              />
            ) : null}

            {(goal === "cut" || goal === "gain") && !goalTargets && !manualOn ? (
              <p className="ns-note">
                {t("Add your age, height, weight and activity level and Mike can put a number on it.")}
              </p>
            ) : null}

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-goal-continue"
                onClick={() => persistGoal(true)}
              >
                {t("Continue")}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-goal-skip"
                onClick={() => persistGoal(false)}
              >
                {t("Skip")}
              </button>
            </div>
          </div>
        ) : step === "activity" ? (
          <div className="ns-form">
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("How active are you?")}</h1>
                <p className="ns-body">
                  {t("Wear an Apple Watch or fitness tracker? Sync your workouts from Apple Health.")}
                </p>
              </div>
            </div>

            {healthSetsActivity && appleHealthActivity ? (
              <div className="ns-field">
                <div className="ns-health-card" role="status" data-testid="ns-activity-health" data-state="set">
                  <span className="ns-health-card-icon" aria-hidden="true">
                    <Icon name="heart" size={20} />
                  </span>
                  <div className="ns-health-card-copy">
                    <p className="ns-health-card-label">{t("Apple Health sets your activity level")}</p>
                    <p className="ns-health-card-value" data-testid="ns-activity-health-level">
                      {activityLabel(appleHealthActivity)}
                    </p>
                    <p className="ns-health-card-note">
                      {t("From your workouts and everyday movement. It keeps itself up to date.")}
                    </p>
                  </div>
                </div>
              </div>
            ) : activityAwaitingHealth && !activityManual ? (
              <div className="ns-field">
                <div className="ns-health-card" role="status" data-testid="ns-activity-health" data-state="waiting">
                  <span className="ns-health-card-icon" aria-hidden="true">
                    <Icon name="heart" size={20} />
                  </span>
                  <div className="ns-health-card-copy">
                    <p className="ns-health-card-label">{t("Apple Health will set your activity level")}</p>
                    <p className="ns-health-card-note">{t(HEALTH_WAITING_NOTE, { days: APPLE_HEALTH_WORKOUT_DAYS })}</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="ns-health-card-alt"
                  data-testid="ns-activity-set-myself"
                  onClick={() => setActivityManual(true)}
                >
                  {t("Set it myself for now")}
                </button>
              </div>
            ) : (
              <>
              <div className="ns-field">
                <div className="ns-choice-stack" role="radiogroup" aria-label={t("Activity source")}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={activitySource === "sync"}
                    className={`ns-choice-card${activitySource === "sync" ? " is-selected" : ""}`}
                    data-testid="ns-activity-sync"
                    disabled={activitySyncing}
                    onClick={() => void syncWorkouts()}
                  >
                    <span>{t("Yes, sync Apple Health workouts")}</span>
                    <span className="ns-choice-check" aria-hidden="true">
                      <Icon name="check" size={16} />
                    </span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={activitySource === "manual"}
                    className={`ns-choice-card${activitySource === "manual" ? " is-selected" : ""}`}
                    data-testid="ns-activity-manual"
                    disabled={activitySyncing}
                    onClick={chooseManualActivity}
                  >
                    <span>{t("No, set activity manually")}</span>
                    <span className="ns-choice-check" aria-hidden="true">
                      <Icon name="check" size={16} />
                    </span>
                  </button>
                </div>
              </div>

              {activitySource === "sync" && !activityManual && activityNote ? (
                <div className="ns-field">
                  <p className="ns-body" data-testid="ns-activity-sync-status">
                    {activitySyncing ? t("Reading your Apple Health workouts…") : activityNote}
                  </p>
                </div>
              ) : null}

              {activityManual ? (
                <div className="ns-field">
                  <span className="ns-label" id="ns-activity-level-label">
                    {t("Your activity level")}
                  </span>
                  <div className="ns-choice-grid" role="radiogroup" aria-labelledby="ns-activity-level-label">
                    {ACTIVITY_OPTIONS.map((option) => {
                      const selected = activity === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={`ns-choice-card ns-choice-card--compact${selected ? " is-selected" : ""}`}
                          data-testid={`ns-activity-option-${option.id}`}
                          onClick={() => pickManualActivity(option.id)}
                        >
                          <span>{t(option.label)}</span>
                          <span className="ns-choice-check" aria-hidden="true">
                            <Icon name="check" size={16} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <MikeActivitySpeech activity={spokenActivity} reactionKey={speechKey} />
                </div>
              ) : null}
              </>
            )}

            {activityManual && activityNote ? (
              <p className="ns-note" role="status">
                {activityNote}
              </p>
            ) : null}

            {activityError ? (
              <p className="ns-error" role="alert">
                {activityError}
              </p>
            ) : null}

            {preview && !hideCalorieMode ? (
              <section
                className="ns-suggestion"
                aria-label={manualOn ? t("Your daily calorie goal") : goal !== "maintain" ? t("Suggested daily target") : t("Estimated maintenance")}
                data-testid="nutrition-profile-preview"
              >
                <p className="ns-suggestion-label">
                  {manualOn ? t("Your daily calorie goal") : goal !== "maintain" ? t("Suggested daily target") : t("Estimated maintenance")}
                </p>
                <p className="ns-energy-value">{t("{energy} kcal per day", { energy: groupThousands(preview.energy) })}</p>
                <p className="ns-suggestion-macros">
                  {t("Protein {protein} g · Carbs {carbs} g · Fat {fat} g", { protein: formatNumber(preview.protein, "g"), carbs: formatNumber(preview.carbohydrates, "g"), fat: formatNumber(preview.totalFat, "g") })}
                </p>
              </section>
            ) : null}

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-activity-continue"
                disabled={activitySyncing}
                onClick={() => persistAndGoExclusions(true)}
              >
                {t("Continue")}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-activity-skip"
                disabled={activitySyncing}
                onClick={() => persistAndGoExclusions(false)}
              >
                {t("Skip")}
              </button>
            </div>
          </div>
        ) : step === "exclusions" ? (
          <>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>{t("Foods to leave out")}</h1>
              </div>
            </div>

            <section className="ns-pref-group fm-reveal" aria-labelledby="ns-diet-label">
              <label id="ns-diet-label" htmlFor="ns-diet-select" className="ns-group-title">
                {t("Eating pattern")}
              </label>
              <MikeSelect
                id="ns-diet-select"
                testId="ns-diet-select"
                ariaLabelledBy="ns-diet-label"
                value={state.preferences.diet}
                options={DIET_OPTIONS.map((o) => ({ value: o.id, label: t(o.label) }))}
                onChange={(next) => chooseDiet(next as DietPattern)}
              />
            </section>

            <section className="ns-pref-group fm-reveal fm-reveal-next" aria-labelledby="ns-exclusions-label">
              <label id="ns-exclusions-label" htmlFor="ns-exclusions-select" className="ns-group-title">
                {t("Allergens & exclusions")}
              </label>
              <MikeMultiSelect
                id="ns-exclusions-select"
                testId="ns-exclusions-select"
                ariaLabelledBy="ns-exclusions-label"
                placeholder={t("None selected")}
                values={state.preferences.exclusions}
                options={EXCLUSION_OPTIONS.map((o) => ({ value: o.id, label: t(o.label) }))}
                onChange={(next) => setExclusions(next as ExclusionTag[])}
              />
            </section>

            <div className="ns-actions">
              {hasExclusions ? (
                <button
                  type="button"
                  className="mike-button mike-button-full"
                  data-testid="ns-exclusions-continue"
                  disabled={advancing}
                  onClick={() => void advanceFromExclusions()}
                >
                  {advancing ? t("Checking…") : t("Continue")}
                </button>
              ) : (
                <button
                  type="button"
                  className="mike-button mike-button-full"
                  data-testid="ns-exclusions-none"
                  disabled={advancing}
                  onClick={() => void advanceFromExclusions(true)}
                >
                  {t("No exclusions")}
                </button>
              )}
            </div>
          </>
        ) : (
          <AppleHealthPanel
            date={todayKey()}
            variant="onboarding"
            headingRef={stepHeading}
            onContinue={sequenceIndex >= 0 ? () => goTo("goal", "forward") : finish}
          />
        )}
      </div>
    </div>
  );
}
