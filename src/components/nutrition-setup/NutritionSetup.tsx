import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { OnboardingBackButton, OnboardingBuddyChip } from "../onboarding/OnboardingIdentity";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDisclosureState } from "../../lib/disclosureState";
import { todayKey } from "../../lib/dates";
import { trackEvent, trackOnboardingStep, type OnboardingStepName } from "../../lib/analytics";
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
  MANUAL_CALORIES_MESSAGE,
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
import { mealIdeasEnabled } from "../../lib/mikeFeatures";
import { cue } from "../../lib/sfx";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { OnboardingBuddyFace } from "../onboarding/OnboardingIdentity";
import { Icon } from "../ui/Icon";
import { MikeSelect } from "../ui/MikeSelect";
import { MikeMultiSelect } from "../ui/MikeMultiSelect";
import { AppleHealthPanel, hasAnsweredAppleHealthOffer } from "./AppleHealthPanel";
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
  saveUnitSystem,
  type UnitSystem,
} from "./units";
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
   *  so the setup ends on the goal or activity step. */
  skipExclusions?: boolean;
  /** First run: leave the Automatic/Manual calorie choice out of the goal
   *  step (it stays Automatic; My Goals can change it), and the running
   *  calorie estimate too, since "Your day, set." reveals it next. */
  hideCalorieMode?: boolean;
}

const GENDER_OPTIONS: { id: "" | "female" | "male"; label: string }[] = [
  { id: "female", label: "Female" },
  { id: "male", label: "Male" },
  { id: "", label: "Other" },
];

/** First run: where each of the four questions starts, so every control has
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
/** After Apple Health sets the level on the first-run activity step, how long
 *  the result shows before the setup moves on by itself. */
const FIRST_RUN_HEALTH_ADVANCE_MS = 650;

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
  { id: "none", label: "No preference" },
  { id: "vegetarian", label: "Vegetarian" },
  { id: "vegan", label: "Vegan" },
];

const EXCLUSION_OPTIONS: { id: ExclusionTag; label: string }[] = [
  { id: "dairy", label: "Dairy" },
  { id: "eggs", label: "Eggs" },
  { id: "fish", label: "Fish" },
  { id: "peanuts", label: "Peanuts" },
  { id: "treeNuts", label: "Tree nuts" },
  { id: "gluten", label: "Gluten" },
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
const HEALTH_WAITING_NOTE = `Nothing’s recorded in the last ${APPLE_HEALTH_WORKOUT_DAYS} days yet. As soon as it is, your level updates on its own.`;
/** How long the Apple Health result stays on screen before the setup moves on. */
const HEALTH_CONFIRM_MS = 1400;
const HEALTH_UNAVAILABLE_NOTE = "Apple Health workouts aren’t available on this device, so pick a level below.";
const HEALTH_DENIED_NOTE =
  "Mike doesn’t have access to your Apple Health workouts. You can turn it on in Settings › Health › Data Access & Devices › Mike.";
const HEALTH_ACCESS_ERROR =
  "Mike couldn’t ask Apple Health for access. Check Health access for Mike in Settings, then try again.";
const HEALTH_READ_ERROR = "Mike couldn’t read your Apple Health workouts. Try again.";
/** First run: access granted, nothing recorded yet. Not an error: Apple Health is connected, the slider decides for now. */
const HEALTH_CONNECTED_NO_DATA_NOTE = `Apple Health is connected. Nothing’s recorded in the last ${APPLE_HEALTH_WORKOUT_DAYS} days yet, so pick your level for now.`;

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function activityLabel(level: ActivityLevel | null): string {
  if (!level) return "";
  return ACTIVITY_OPTIONS.find((option) => option.id === level)?.label ?? "";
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
  /** The first run (onboarding v3) shows four questions, each with one
   *  control: the two first-run signals together mean "first run"; Settings
   *  and My Goals set neither and keep their own steps. */
  const firstRun = skipExclusions && hideCalorieMode;
  const { state, dispatch } = useAppState();
  const {
    profile,
    update,
    appleHealthActivity,
    activityOverrideEnabled,
  } = useNutritionProfile();
  const [step, setStep] = useState<NutritionSetupStep>(initialStep === "reminders" ? "exclusions" : initialStep);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [units, setUnits] = useState<UnitSystem>(() => loadUnitSystem());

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
  /** Apple Health already sets the activity level, so this setup never asks
   *  for it: the activity step is left out and the count is one shorter.
   *  Decided once, when the setup opens, so the count never jumps. */
  const [skipsActivity] = useState(() => activityOverrideEnabled && appleHealthActivity != null);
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
  const [offersHealth, setOffersHealth] = useState(
    () => !firstRun && nativeIosHealthBridge() && !isAppleHealthEnabled() && !hasAnsweredAppleHealthOffer(),
  );

  const [fieldError, setFieldError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(() => Object.keys(profile).length > 0);
  const [advancing, setAdvancing] = useState(false);

  const backButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const finish = () => onFinish(profileSaved);

  // The steps this setup actually walks, in order. The Apple Health offer sits
  // after the body basics and before the goal, so what Apple Health can say
  // about energy is known before the targets are shown.
  const sequence: NutritionSetupStep[] = [
    "profile",
    "height",
    // First run asks height and weight on one screen, so there is no weight step.
    ...(firstRun ? [] : (["weight"] as const)),
    ...(offersHealth ? (["health"] as const) : []),
    "goal",
    ...(skipsActivity ? [] : (["activity"] as const)),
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

  useEffect(() => {
    let cancelled = false;
    void isAppleHealthAvailable().then((available) => {
      if (cancelled) return;
      setOffersHealth(!firstRun && available && !isAppleHealthEnabled() && !hasAnsweredAppleHealthOffer());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useLayoutEffect(() => {
    const button = backButton.current;
    const overlay = button?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    (stepHeading.current ?? button)?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    const mapped: OnboardingStepName = step === "profile" ? "about" : step;
    trackOnboardingStep(mapped, { step_index: stepNum || undefined, unit_system: units });
    // Track once per step entry, not on unit toggle inside the step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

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
      setDirection(dir);
      hasMovedSteps.current = true;
      setStep(next);
    }, "setup");
  };

  const chooseUnits = (next: UnitSystem) => {
    if (next === units) return;
    trackEvent("onboarding_unit_system_selected", {
      unit_system: next,
      step: step === "profile" ? "about" : step,
    });
    if (next === "metric") {
      const cm = feetInchesToCm(heightFeet, heightInches);
      if (cm != null && Number.isFinite(cm)) setHeightCmText(String(round(cm, 1)));
      const kg = lbToKg(weightLbText);
      if (kg != null && Number.isFinite(kg)) setWeightKgText(String(round(kg, 1)));
    } else {
      const cm = parseOptionalNumber(heightCmText);
      if (cm != null) {
        const fi = cmToFeetInches(cm);
        setHeightFeet(String(fi.feet));
        setHeightInches(String(fi.inches));
      }
      const kg = parseOptionalNumber(weightKgText);
      if (kg != null) setWeightLbText(String(kgToLb(kg)));
    }
    setUnits(next);
    saveUnitSystem(next);
    setFieldError(null);
  };

  const resolvedHeightCm = (): number | undefined => {
    if (units === "imperial") return feetInchesToCm(heightFeet, heightInches);
    return parseOptionalNumber(heightCmText);
  };

  const resolvedWeightKg = (): number | undefined => {
    if (units === "imperial") return lbToKg(weightLbText);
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

  const persistAndGoGoal = (includeWeight = true) => {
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
      unit_system: units,
      has_weight: nextDraft.weightKg != null,
      did_save_profile: hasAnyValue,
    });
    setActivityBackStep("goal");
    goTo(offersHealth ? "health" : "goal", "forward");
  };

  const manualCaloriesInvalid = goal !== "track-only" && calorieMode === "manual" && parseManualCalories(manualCalories) == null;

  const persistAndGoActivity = (includeGoal = true) => {
    if (includeGoal && manualCaloriesInvalid) {
      setCalorieError(MANUAL_CALORIES_MESSAGE);
      document.getElementById("ns-goal-calorie-manual")?.focus();
      return;
    }
    setGoalSkipped(!includeGoal);
    const nextDraft = buildDraftProfile(true, includeGoal);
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
    goToActivityOrPast();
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
          setFieldError("Enter inches between 0 and 11.9.");
          return;
        }
        const cm = feetInchesToCm(heightFeet, heightInches);
        const check = validateNutritionProfile({ age: "", heightCm: cm == null ? "" : String(cm), weightKg: "" });
        if (!check.valid) {
          setFieldError("Enter a height between 4 ft 0 in and 7 ft 10 in.");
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
    if (units === "imperial") {
      if (weightLbText.trim() !== "") {
        const kg = lbToKg(weightLbText);
        const check = validateNutritionProfile({ age: "", heightCm: "", weightKg: kg == null ? "" : String(kg) });
        if (!check.valid) {
          setFieldError(`Enter a weight between ${WEIGHT_LB_BOUNDS[0]} and ${WEIGHT_LB_BOUNDS[1]} lb.`);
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
    persistAndGoGoal(true);
  };

  /** First run: the height and the weight are asked on one screen. The rulers
   *  only offer values the profile accepts, so this saves and moves on. */
  const submitBody = () => {
    trackEvent("onboarding_step_completed", {
      step: "height",
      skipped: false,
      unit_system: units,
      has_height: resolvedHeightCm() != null,
    });
    persistAndGoGoal(true);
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
    // The Health sheet just answered covers energy, sleep, weight and glucose too, so the app counts Health
    // as connected, as every Connect Apple Health button does. Before this (feedback 150) the first run asked
    // here and only the activity level used it: Today, Charts and More kept saying "Connect Apple Health".
    if ((result.outcome === "synced" || result.outcome === "no_data") && !isAppleHealthEnabled()) {
      setAppleHealthEnabled(true);
    }
    if (result.outcome === "synced" && result.activity) {
      setActivityManual(false);
      setActivityNote(
        result.persisted
          ? `Apple Health sets your activity level: ${activityLabel(result.activity)}.`
          : "Mike couldn’t save that on this device, so nothing was changed.",
      );
      // Apple Health answered the question, so there is nothing left to ask
      // here: show the result for a moment, then move on by itself.
      if (result.persisted) {
        // First run: the derived level is also the manual fallback, so the
        // saved profile is complete whatever Apple Health says later.
        if (firstRun) setActivity(result.activity);
        cue("success");
        if (healthAdvance.current != null) window.clearTimeout(healthAdvance.current);
        healthAdvance.current = window.setTimeout(() => {
          healthAdvance.current = null;
          advanceFromActivity.current(true);
        }, firstRun ? FIRST_RUN_HEALTH_ADVANCE_MS : HEALTH_CONFIRM_MS);
      } else if (firstRun) {
        setActivityManual(true);
      }
      return;
    }
    if (result.outcome === "no_data" && !firstRun) {
      // Synced, with nothing to read yet. Apple Health still decides: no
      // picker, just a note that the level fills in on its own.
      setActivityManual(false);
      setActivityAwaitingHealth(true);
      return;
    }
    setActivityManual(true);
    // An empty window is not a failed read (feedback 150: it showed "couldn’t read… Try again" and read as "Health doesn’t link").
    if (result.outcome === "no_data") setActivityNote(HEALTH_CONNECTED_NO_DATA_NOTE);
    else if (result.outcome === "unavailable") setActivityNote(HEALTH_UNAVAILABLE_NOTE);
    else if (result.outcome === "denied") setActivityNote(HEALTH_DENIED_NOTE);
    else if (result.outcome === "access_error") setActivityError(HEALTH_ACCESS_ERROR);
    else setActivityError(HEALTH_READ_ERROR);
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
      setActivityError("Mike couldn’t turn off the Apple Health activity on this device. Nothing was changed.");
    }
  };

  /** First run, native iOS only: the activity step asks Apple Health for the
   *  workouts the moment it arrives. Granted with a level: it reads, saves and
   *  moves on by itself. Anything else (denied, nothing recorded, an error, the
   *  web): the slider. Asked once per setup. */
  const askedHealth = useRef(false);
  const [healthReading, setHealthReading] = useState(false);
  useLayoutEffect(() => {
    if (!firstRun || step !== "activity" || askedHealth.current || skipsActivity) return;
    askedHealth.current = true;
    if (!nativeIosHealthBridge()) {
      setActivityManual(true);
      return;
    }
    setHealthReading(true);
    void syncWorkouts().finally(() => setHealthReading(false));
    // Once, when the activity step first arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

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
    if (units === "imperial") return Math.round(parseOptionalNumber(weightLbText) ?? FIRST_RUN_WEIGHT_LB);
    return round(parseOptionalNumber(weightKgText) ?? FIRST_RUN_WEIGHT_LB * KG_PER_LB, 1);
  };
  const setWeightValue = (value: number) => {
    if (units === "imperial") {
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
    if (step === "height") goTo("profile", "back");
    else if (step === "weight") goTo("height", "back");
    else if (step === "health") goTo("weight", "back");
    else if (step === "goal") goTo(firstRun ? "height" : offersHealth ? "health" : "weight", "back");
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
        : estimateNutritionTargets(previewProfile)
      : null;

  /** The live target for the goal that is chosen right now. */
  const hasDeltaGoal = goal === "cut" || goal === "gain";
  const goalProfile: NutritionProfile = {
    ...previewProfile,
    goal: goal === "maintain" ? undefined : goal,
    goalDeltaKg: hasDeltaGoal ? signedGoalDeltaKg() : undefined,
    goalPaceKgPerWeek: hasDeltaGoal ? goalPace : undefined,
  };
  const goalTargets = manualOn && manualValue == null ? null : estimateNutritionTargets(goalProfile);
  /** What automatic would suggest, shown beside the choice while it exists. */
  const goalAutoTargets = estimateNutritionTargets({ ...goalProfile, calorieMode: undefined, manualCalories: undefined });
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
      data-tv3-fam={firstRun && stepNum > 0 ? TARGETS_STEP_FAMILIES[Math.min(stepNum, TARGETS_STEP_FAMILIES.length) - 1] : undefined}
    >
      <div className="ns-top" data-onb-header>
        {firstRun ? (
          <>
            <OnboardingBackButton innerRef={backButton} testId="ns-back" disabled={activitySyncing} onClick={handleBack} />
            <OnboardingBuddyChip />
          </>
        ) : (
          <button
            ref={backButton}
            type="button"
            className="fm-back"
            data-testid="ns-back"
            disabled={activitySyncing}
            onClick={handleBack}
          >
            Back
          </button>
        )}
        {firstRun ? (
          <TargetsProgress step={Math.max(1, stepNum)} total={totalSteps} />
        ) : (
          <p className="ns-header-label">{stepNum === 0 ? "Setup" : `${stepNum} of ${totalSteps}`}</p>
        )}
      </div>

      {stepNum !== 0 && !firstRun ? (
        <OnboardingProgress
          chapter={3}
          fill={progressRatio}
          className="ns-progress"
          fillClassName="ns-progress-fill"
          ariaLabel="Setup progress"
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
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Make it yours</h1>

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
                Continue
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
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Your height and weight</h1>

            <div className="ns-unit-segmented tv3-units" role="group" aria-label="Measurement system">
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                data-testid="ns-unit-imperial"
                onClick={() => chooseUnits("imperial")}
              >
                Imperial
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                data-testid="ns-unit-metric"
                onClick={() => chooseUnits("metric")}
              >
                Metric
              </button>
            </div>

            <div className="tv3-body-card" data-testid="ns-height-card">
              <p className="tv3-body-label">Height</p>
              <p className="tv3-body-value" data-testid="ns-height-value">
                {units === "imperial"
                  ? `${Math.floor(heightValue() / 12)}′ ${heightValue() % 12}″`
                  : `${heightValue()} cm`}
              </p>
              <BodyRuler
                key={`height-${units}`}
                label="Height"
                testId="ns-height-ruler"
                min={units === "imperial" ? HEIGHT_IN_RANGE[0] : HEIGHT_CM_RANGE[0]}
                max={units === "imperial" ? HEIGHT_IN_RANGE[1] : HEIGHT_CM_RANGE[1]}
                step={1}
                value={heightValue()}
                isMajor={units === "imperial" ? (v) => v % 12 === 0 : (v) => v % 10 === 0}
                valueText={
                  units === "imperial"
                    ? `${Math.floor(heightValue() / 12)} feet ${heightValue() % 12} inches`
                    : `${heightValue()} centimetres`
                }
                onChange={setHeightValue}
              />
            </div>

            <div className="tv3-body-card" data-testid="ns-weight-card">
              <p className="tv3-body-label">Weight</p>
              <p className="tv3-body-value" data-testid="ns-weight-value">
                {units === "imperial" ? `${weightValue()} lb` : `${weightValue()} kg`}
              </p>
              <BodyRuler
                key={`weight-${units}`}
                label="Weight"
                testId="ns-weight-ruler"
                min={units === "imperial" ? WEIGHT_LB_RANGE[0] : WEIGHT_KG_RANGE[0]}
                max={units === "imperial" ? WEIGHT_LB_RANGE[1] : WEIGHT_KG_RANGE[1]}
                step={units === "imperial" ? 1 : 0.5}
                value={weightValue()}
                isMajor={units === "imperial" ? (v) => v % 10 === 0 : (v) => v % 5 === 0}
                valueText={units === "imperial" ? `${weightValue()} pounds` : `${weightValue()} kilograms`}
                onChange={setWeightValue}
              />
            </div>

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions tv3-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-height-continue" data-onb-cta>
                Continue
              </button>
            </div>
          </form>
        ) : firstRun && step === "goal" ? (
          <div className="ns-form tv3-form">
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>What’s your goal?</h1>

            <GoalCardsV3 value={goal} onChange={chooseGoal} />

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
                onClick={() => persistAndGoActivity(true)}
              >
                Continue
              </button>
            </div>
          </div>
        ) : firstRun && step === "activity" ? (
          <div className="ns-form tv3-form">
            <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>How active are you?</h1>

            {activitySyncing || healthReading ? (
              <p className="tv3-reading" role="status" data-testid="ns-activity-reading">
                <span className="tv3-reading-dot" aria-hidden="true" />
                Reading your workouts…
              </p>
            ) : healthSetsActivity && appleHealthActivity ? (
              <p className="tv3-reading" role="status" data-testid="ns-activity-health" data-state="set">
                <span className="tv3-reading-level" data-testid="ns-activity-health-level">
                  {activityLabel(appleHealthActivity)}
                </span>
              </p>
            ) : (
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
            )}

            {activityManual && activityNote && !activitySyncing && !healthReading ? (
              <p className="ns-note" role="status" data-testid="ns-activity-health-note">
                {activityNote}
              </p>
            ) : null}
            {activityError ? (
              <p className="ns-error" role="alert">
                {activityError}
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
                data-testid="ns-activity-continue"
                data-onb-cta
                disabled={activitySyncing || healthReading}
                onClick={() => persistAndGoExclusions(true)}
              >
                Continue
              </button>
            </div>
          </div>
        ) : step === "profile" ? (
          <form className="ns-form" onSubmit={submitAbout} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Make it yours</h1>
                <p className="ns-body"><strong className="ns-body-strong">Your age and gender</strong> set your daily vitamin and mineral targets.</p>
              </div>
              <div className="fm-step-mascot" aria-hidden="true">
                <OnboardingBuddyFace size={62} />
              </div>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-age">
                Age (years)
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
                Gender (for nutrition references)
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
                      <span>{option.label}</span>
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
                Continue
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
                Skip profile details
              </button>
            </div>
          </form>
        ) : step === "height" ? (
          <form className="ns-form" onSubmit={submitHeight} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>How tall are you?</h1>
                <p className="ns-body">Choose Imperial or Metric — switch anytime.</p>
              </div>
            </div>

            <div className="ns-unit-segmented" role="group" aria-label="Measurement system">
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                data-testid="ns-unit-imperial"
                onClick={() => chooseUnits("imperial")}
              >
                Imperial
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                data-testid="ns-unit-metric"
                onClick={() => chooseUnits("metric")}
              >
                Metric
              </button>
            </div>

            {units === "imperial" ? (
              <div className="ns-ftin-row">
                <div className="ns-field">
                  <label className="ns-label" htmlFor="ns-height-ft">
                    Feet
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
                    Inches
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
                  Height (cm)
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
                Continue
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
                Skip
              </button>
            </div>
          </form>
        ) : step === "weight" ? (
          <form className="ns-form" onSubmit={submitWeight} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>What’s your weight?</h1>
              </div>
            </div>

            <div className="ns-unit-segmented" role="group" aria-label="Weight unit">
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                onClick={() => chooseUnits("imperial")}
              >
                Imperial
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                onClick={() => chooseUnits("metric")}
              >
                Metric
              </button>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-weight">
                {units === "imperial" ? "Weight (lb)" : "Weight (kg)"}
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
                aria-label={manualOn ? "Your daily calorie goal" : goal !== "maintain" ? "Suggested daily target" : "Estimated maintenance"}
                data-testid="nutrition-profile-preview"
              >
                <p className="ns-suggestion-label">
                  {manualOn ? "Your daily calorie goal" : goal !== "maintain" ? "Suggested daily target" : "Estimated maintenance"}
                </p>
                <p className="ns-energy-value">{groupThousands(preview.energy)} kcal per day</p>
                <p className="ns-suggestion-macros">
                  Protein {formatNumber(preview.protein, "g")} g · Carbs {formatNumber(preview.carbohydrates, "g")} g · Fat {formatNumber(preview.totalFat, "g")} g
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
                Continue
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-weight-skip"
                onClick={() => persistAndGoGoal(false)}
              >
                Skip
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
                How targets work
              </button>
              <p id="ns-onboarding-method" hidden={!showMethod}>
                {manualOn
                  ? "You set your own daily calories, so Mike uses that number as it is and does not recalculate it. Protein, carbs and fat follow your goal."
                  : "Mifflin–St Jeor × activity, for maintenance. Calories split 20% protein, 50% carbs, 30% fat."}
              </p>
            </div>
          </form>
        ) : step === "goal" ? (
          <div className="ns-form">
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>What’s your goal?</h1>
                <p className="ns-body">Mike adjusts your daily energy to match.</p>
              </div>
            </div>

            <div className="ns-field">
              <span className="ns-label" id="ns-goal-label">
                Weight goal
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
                        <span className="ns-choice-title">{option.label}</span>
                        <span className="ns-choice-hint">{option.hint}</span>
                      </span>
                      <span className="ns-choice-check" aria-hidden="true">
                        <Icon name="check" size={16} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {goal === "maintain" ? (
              <p className="ns-note" data-testid="ns-goal-maintain-note">
                Mike keeps your daily energy where it is.
              </p>
            ) : goal === "track-only" ? (
              <div className="ns-track-only-note" data-testid="ns-goal-track-only-note">
                <p>
                  Mike will show what you’ve eaten and your vitamin and mineral coverage, without a calorie target.
                </p>
              </div>
            ) : (
              <div className="ns-wheel-reveal" key={goal}>
                <WeightGoalWheel
                  goal={goal}
                  units={units}
                  magnitudeKg={goalMagnitudeKg()}
                  currentWeightKg={currentWeightKg}
                  onChange={setGoalMagnitudeKg}
                  calories={manualOn ? null : goalTargets?.energy ?? null}
                  caloriesLabel={goal === "cut" ? "Cut target" : "Gain target"}
                />
                <GoalPacePanel
                  goal={goal}
                  units={units}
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
                Add your age, height, weight and activity level and Mike can put a number on it.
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
                onClick={() => persistAndGoActivity(true)}
              >
                Continue
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-goal-skip"
                onClick={() => persistAndGoActivity(false)}
              >
                Skip
              </button>
            </div>
          </div>
        ) : step === "activity" ? (
          <div className="ns-form">
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>How active are you?</h1>
                <p className="ns-body">
                  Wear an Apple Watch or fitness tracker? Sync your workouts from Apple Health.
                </p>
              </div>
              <div className="fm-step-mascot" aria-hidden="true">
                <OnboardingBuddyFace size={62} />
              </div>
            </div>

            {healthSetsActivity && appleHealthActivity ? (
              <div className="ns-field">
                <div className="ns-health-card" role="status" data-testid="ns-activity-health" data-state="set">
                  <span className="ns-health-card-icon" aria-hidden="true">
                    <Icon name="heart" size={20} />
                  </span>
                  <div className="ns-health-card-copy">
                    <p className="ns-health-card-label">Apple Health sets your activity level</p>
                    <p className="ns-health-card-value" data-testid="ns-activity-health-level">
                      {activityLabel(appleHealthActivity)}
                    </p>
                    <p className="ns-health-card-note">
                      From your workouts and everyday movement. It keeps itself up to date.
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
                    <p className="ns-health-card-label">Apple Health will set your activity level</p>
                    <p className="ns-health-card-note">{HEALTH_WAITING_NOTE}</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="ns-health-card-alt"
                  data-testid="ns-activity-set-myself"
                  onClick={() => setActivityManual(true)}
                >
                  Set it myself for now
                </button>
              </div>
            ) : (
              <>
              <div className="ns-field">
                <div className="ns-choice-stack" role="radiogroup" aria-label="Activity source">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={activitySource === "sync"}
                    className={`ns-choice-card${activitySource === "sync" ? " is-selected" : ""}`}
                    data-testid="ns-activity-sync"
                    disabled={activitySyncing}
                    onClick={() => void syncWorkouts()}
                  >
                    <span>Yes, sync Apple Health workouts</span>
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
                    <span>No, set activity manually</span>
                    <span className="ns-choice-check" aria-hidden="true">
                      <Icon name="check" size={16} />
                    </span>
                  </button>
                </div>
              </div>

              {activitySource === "sync" && !activityManual && activityNote ? (
                <div className="ns-field">
                  <p className="ns-body" data-testid="ns-activity-sync-status">
                    {activitySyncing ? "Reading your Apple Health workouts…" : activityNote}
                  </p>
                </div>
              ) : null}

              {activityManual ? (
                <div className="ns-field">
                  <span className="ns-label" id="ns-activity-level-label">
                    Your activity level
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
                          <span>{option.label}</span>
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
                aria-label={manualOn ? "Your daily calorie goal" : goal !== "maintain" ? "Suggested daily target" : "Estimated maintenance"}
                data-testid="nutrition-profile-preview"
              >
                <p className="ns-suggestion-label">
                  {manualOn ? "Your daily calorie goal" : goal !== "maintain" ? "Suggested daily target" : "Estimated maintenance"}
                </p>
                <p className="ns-energy-value">{groupThousands(preview.energy)} kcal per day</p>
                <p className="ns-suggestion-macros">
                  Protein {formatNumber(preview.protein, "g")} g · Carbs {formatNumber(preview.carbohydrates, "g")} g · Fat {formatNumber(preview.totalFat, "g")} g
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
                Continue
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-activity-skip"
                disabled={activitySyncing}
                onClick={() => persistAndGoExclusions(false)}
              >
                Skip
              </button>
            </div>
          </div>
        ) : step === "exclusions" ? (
          <>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Foods to leave out</h1>
                <p className="ns-body">{mealIdeasEnabled() ? "Tailor food suggestions to what you eat." : "You can hide these foods in search."}</p>
              </div>
            </div>

            <section className="ns-pref-group fm-reveal" aria-labelledby="ns-diet-label">
              <label id="ns-diet-label" htmlFor="ns-diet-select" className="ns-group-title">
                Eating pattern
              </label>
              <MikeSelect
                id="ns-diet-select"
                testId="ns-diet-select"
                ariaLabelledBy="ns-diet-label"
                value={state.preferences.diet}
                options={DIET_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
                onChange={(next) => chooseDiet(next as DietPattern)}
              />
            </section>

            <section className="ns-pref-group fm-reveal fm-reveal-next" aria-labelledby="ns-exclusions-label">
              <label id="ns-exclusions-label" htmlFor="ns-exclusions-select" className="ns-group-title">
                Allergens &amp; exclusions
              </label>
              <MikeMultiSelect
                id="ns-exclusions-select"
                testId="ns-exclusions-select"
                ariaLabelledBy="ns-exclusions-label"
                placeholder="None selected"
                values={state.preferences.exclusions}
                options={EXCLUSION_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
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
                  {advancing ? "Checking…" : "Continue"}
                </button>
              ) : (
                <button
                  type="button"
                  className="mike-button mike-button-full"
                  data-testid="ns-exclusions-none"
                  disabled={advancing}
                  onClick={() => void advanceFromExclusions(true)}
                >
                  No exclusions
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
