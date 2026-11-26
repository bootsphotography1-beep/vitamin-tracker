import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { todayKey } from "../../lib/dates";
import { trackEvent, trackOnboardingStep, type OnboardingStepName } from "../../lib/analytics";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  estimateNutritionTargets,
  validateNutritionProfile,
  type ActivityLevel,
} from "../../lib/nutritionTargets";
import { formatNumber, groupThousands } from "../../lib/format";
import { round } from "../../lib/nutrition";
import { deviceTimeZone } from "../../lib/localTime";
import { defaultSchedule, validateSchedule } from "../../lib/reminderSchedule";
import {
  APPLE_HEALTH_WORKOUT_DAYS,
  setAppleHealthActivityOverrideEnabled,
  syncAppleHealthWorkoutActivity,
} from "../../lib/appleHealth";
import { useAppState } from "../../state/AppStateContext";
import { useRemindersOptional } from "../../state/ReminderContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { MikeWordmark } from "../motion/MikeWordmark";
import { MikeMascot } from "../motion/MikeMascot";
import { FieldIcon } from "../ui/FieldIcon";
import { MikeSelect } from "../ui/MikeSelect";
import { MikeMultiSelect } from "../ui/MikeMultiSelect";
import { Time12hField } from "../Time12hField";
import { AppleHealthPanel } from "./AppleHealthPanel";
import { MikeActivitySpeech } from "./MikeActivitySpeech";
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
import "../../styles/mike-nutrition-setup.css";

export type NutritionSetupStep =
  | "profile"
  | "height"
  | "weight"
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
}

const AGE_OPTIONS = Array.from({ length: AGE_MAX - AGE_MIN + 1 }, (_, idx) => {
  const years = AGE_MIN + idx;
  return { value: String(years), label: `${years} years` };
});

const AGE_QUICK_JUMPS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "18", value: "18" },
  { label: "25", value: "25" },
  { label: "35", value: "35" },
  { label: "45", value: "45" },
  { label: "55", value: "55" },
  { label: "65", value: "65" },
  { label: "75+", value: "75" },
];

const GENDER_OPTIONS: { id: "" | "female" | "male"; label: string }[] = [
  { id: "female", label: "Female" },
  { id: "male", label: "Male" },
  { id: "", label: "Prefer not to say" },
];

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

/** The setup runs in six steps. The wearable step is not one of them: it can
 *  be opened on its own, from You. */
const TOTAL_STEPS = 6;

const STEP_INDEX: Record<NutritionSetupStep, number> = {
  profile: 1,
  height: 2,
  weight: 3,
  activity: 4,
  exclusions: 5,
  reminders: 6,
  health: 0,
};

const WEIGHT_LB_BOUNDS = [round(WEIGHT_MIN_KG / KG_PER_LB, 0), round(WEIGHT_MAX_KG / KG_PER_LB, 0)];

/** The three meals the reminder step offers. */
const REMINDER_MEALS: ReadonlyArray<{ id: "breakfast" | "lunch" | "dinner"; name: string; time: string }> = [
  { id: "breakfast", name: "Breakfast", time: "08:00" },
  { id: "lunch", name: "Lunch", time: "12:30" },
  { id: "dinner", name: "Dinner", time: "18:30" },
];

const NO_WORKOUTS_NOTE = `No Apple Health workouts in the last ${APPLE_HEALTH_WORKOUT_DAYS} days yet. Record a workout, or pick a level below.`;
const HEALTH_UNAVAILABLE_NOTE = "Apple Health workouts aren’t available on this device, so pick a level below.";
const HEALTH_DENIED_NOTE =
  "Mike doesn’t have access to your Apple Health workouts. You can turn it on in Settings › Health › Data Access & Devices › Mike.";
const HEALTH_ACCESS_ERROR =
  "Mike couldn’t ask Apple Health for access. Check Health access for Mike in Settings, then try again.";
const HEALTH_READ_ERROR = "Mike couldn’t read your Apple Health workouts. Try again.";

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
 *   4. Activity — from Apple Health workouts, or chosen by hand
 *   5. Foods to leave out
 *   6. Meal reminders — the times, and whether reminders are on at all
 *
 * Every field and step is optional and skippable. Values persist smoothly into
 * `bloom:v1` through `useNutritionProfile` and `setPreferences`.
 *
 * The activity level has two sources and they stay apart: the person's own
 * choice is always stored, and the level Apple Health derives is only used
 * while its override is on. The reminders step saves a validated schedule
 * before it asks for consent, and it never turns reminders on by itself.
 */
export function NutritionSetup({ onFinish, onBack, initialStep = "profile" }: NutritionSetupProps) {
  const { state, dispatch } = useAppState();
  const {
    profile,
    update,
    appleHealthActivity,
    activityOverrideEnabled,
  } = useNutritionProfile();
  const reminders = useRemindersOptional();
  const [step, setStep] = useState<NutritionSetupStep>(initialStep);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [units, setUnits] = useState<UnitSystem>(() => loadUnitSystem());

  // Local draft across the calm profile micro-steps
  const [age, setAge] = useState<string>(() => (profile.age == null ? "" : String(profile.age)));
  const [sex, setSex] = useState<"" | "female" | "male">(() => profile.sex ?? "");
  const initialFtIn = profile.heightCm != null ? cmToFeetInches(profile.heightCm) : null;
  const [heightFeet, setHeightFeet] = useState<string>(() => (initialFtIn ? String(initialFtIn.feet) : ""));
  const [heightInches, setHeightInches] = useState<string>(() => (initialFtIn ? String(initialFtIn.inches) : ""));
  const [heightCmText, setHeightCmText] = useState<string>(() => (profile.heightCm == null ? "" : String(round(profile.heightCm, 1))));
  const [weightLbText, setWeightLbText] = useState<string>(() => (profile.weightKg == null ? "" : String(kgToLb(profile.weightKg))));
  const [weightKgText, setWeightKgText] = useState<string>(() => (profile.weightKg == null ? "" : String(round(profile.weightKg, 1))));
  const [activity, setActivity] = useState<string>(() => profile.activity ?? "");
  const [spokenActivity, setSpokenActivity] = useState<ActivityLevel | null>(null);
  const [speechKey, setSpeechKey] = useState(0);
  const [showMethod, setShowMethod] = useState(false);

  // The activity step: where the level comes from.
  const [activitySource, setActivitySource] = useState<"sync" | "manual" | null>(null);
  const [activityBackStep, setActivityBackStep] = useState<"profile" | "weight">("weight");
  const [activitySyncing, setActivitySyncing] = useState(false);
  const [activityNote, setActivityNote] = useState<string | null>(null);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [activityManual, setActivityManual] = useState(false);

  // The reminders step: the meal times, and whether reminders are wanted.
  const [reminderChoice, setReminderChoice] = useState<"yes" | "no" | null>(null);
  const [reminderTimes, setReminderTimes] = useState<Record<"breakfast" | "lunch" | "dinner", string>>(() => {
    const saved = reminders?.schedule?.meals ?? [];
    const initial: Record<"breakfast" | "lunch" | "dinner", string> = {
      breakfast: "08:00",
      lunch: "12:30",
      dinner: "18:30",
    };
    for (const meal of REMINDER_MEALS) {
      const match = saved.find((m) => m.name.toLowerCase() === meal.name.toLowerCase());
      if (match?.time) initial[meal.id] = match.time;
    }
    return initial;
  });
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderDayOffsets, setReminderDayOffsets] = useState(() =>
    Object.fromEntries(REMINDER_MEALS.map((meal) => [meal.id,
      reminders?.schedule?.meals.find((saved) => saved.name.toLowerCase() === meal.name.toLowerCase())?.dayOffset ?? 0,
    ])),
  );

  const [fieldError, setFieldError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [advancing, setAdvancing] = useState(false);

  const backButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const finish = () => onFinish(profileSaved);

  const stepNum = STEP_INDEX[step];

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
    setFieldError(null);
    setStorageError(null);
    setDirection(dir);
    transitionOnboarding(dir, () => setStep(next), "setup");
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
   *  `includeWeight: false` is the "Skip" on the weight step: the weight
   *  stays out of the saved profile. */
  const buildDraftProfile = (includeWeight = true): NutritionProfile => {
    const h = resolvedHeightCm();
    const w = includeWeight ? resolvedWeightKg() : undefined;
    const validHeight = h != null && Number.isFinite(h) ? h : undefined;
    const validWeight = w != null && Number.isFinite(w) ? w : undefined;
    return {
      ...profile,
      age: parseOptionalNumber(age),
      sex: sex === "female" || sex === "male" ? sex : undefined,
      heightCm: validHeight,
      weightKg: validWeight,
      activity: profile.activity,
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

  const persistAndGoActivity = (includeWeight = true) => {
    const nextDraft = buildDraftProfile(includeWeight);
    const hasAnyValue =
      nextDraft.age != null ||
      nextDraft.sex != null ||
      nextDraft.heightCm != null ||
      nextDraft.weightKg != null ||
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
    setActivityBackStep("weight");
    goTo("activity", "forward");
  };

  const persistAndGoExclusions = (includeActivity = true) => {
    const nextDraft = buildDraftProfile();
    const chosen = manualActivity();
    const withActivity: NutritionProfile = includeActivity
      ? { ...nextDraft, activity: chosen ?? nextDraft.activity }
      : nextDraft;
    const hasAnyValue =
      withActivity.age != null ||
      withActivity.sex != null ||
      withActivity.heightCm != null ||
      withActivity.weightKg != null ||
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
      activity_source: activitySource,
      activity_level: chosen ?? null,
      did_save_profile: hasAnyValue,
    });
    goTo("exclusions", "forward");
  };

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
    persistAndGoActivity(true);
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
    setActivitySyncing(true);
    const result = await syncAppleHealthWorkoutActivity();
    setActivitySyncing(false);
    if (result.outcome === "synced" && result.activity) {
      setActivityManual(false);
      setActivityNote(
        result.persisted
          ? `Apple Health sets your activity level: ${activityLabel(result.activity)}.`
          : "Mike couldn’t save that on this device, so nothing was changed.",
      );
      return;
    }
    setActivityManual(true);
    if (result.outcome === "no_data") setActivityNote(NO_WORKOUTS_NOTE);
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
    setActivityNote(null);
    setActivityError(null);
    if (!setAppleHealthActivityOverrideEnabled(false)) {
      setActivityError("Mike couldn’t turn off the Apple Health activity on this device. Nothing was changed.");
    }
  };

  const pickManualActivity = (option: ActivityLevel) => {
    const next = activity === option ? "" : option;
    setActivity(next);
    setSpokenActivity(next ? option : null);
    if (next) setSpeechKey((k) => k + 1);
    trackEvent("onboarding_activity_inspected", {
      activity_level: option,
      selected: Boolean(next),
      surface: "onboarding",
    });
  };

  const advanceFromExclusions = (clearExclusions = false) => {
    if (advancing) return;
    setAdvancing(true);
    const nextExclusions = clearExclusions ? [] : state.preferences.exclusions;
    dispatch({
      type: "setPreferences",
      preferences: clearExclusions
        ? { ...state.preferences, exclusions: [] }
        : { ...state.preferences },
    });
    trackEvent("onboarding_step_completed", {
      step: "exclusions",
      skipped: clearExclusions,
      diet: state.preferences.diet,
      exclusion_count: nextExclusions.length,
    });
    setAdvancing(false);
    goTo("reminders", "forward");
  };

  const chooseDiet = (diet: DietPattern) => {
    dispatch({ type: "setPreferences", preferences: { ...state.preferences, diet } });
  };

  const setExclusions = (exclusions: ExclusionTag[]) => {
    dispatch({ type: "setPreferences", preferences: { ...state.preferences, exclusions } });
  };

  const saveAndTurnOnReminders = () => {
    if (!reminders) {
      // No reminder state here (a surface rendered on its own): the step
      // ends without pretending anything was saved.
      setReminderError("Reminders can’t be set up here. You can turn them on any time from You.");
      return;
    }
    const base = reminders.schedule ?? defaultSchedule(reminders.timeZone ?? deviceTimeZone() ?? "UTC");
    const meals = REMINDER_MEALS.map((meal) => ({
      id: base.meals.find((saved) => saved.name.toLowerCase() === meal.name.toLowerCase())?.id ?? `meal-${meal.id}`,
      name: meal.name,
      time: reminderTimes[meal.id],
      dayOffset: reminderDayOffsets[meal.id],
      enabled: true,
    }));
    const issue = validateSchedule({ ...base, meals })[0];
    if (issue) {
      setReminderError(issue.message);
      return;
    }
    const additionalMeals = base.meals.filter((saved) => !meals.some((meal) => meal.id === saved.id));
    const allMeals = [...meals, ...additionalMeals].sort((a, b) => a.dayOffset - b.dayOffset || a.time.localeCompare(b.time));
    const result = reminders.saveSchedule({ ...base, meals: allMeals });
    if (!result.ok) {
      setReminderError(result.issues[0]?.message ?? "Those meal times don’t fit together. Try again.");
      return;
    }
    reminders.grantConsent();
    setReminderError(null);
    trackEvent("onboarding_step_completed", {
      step: "reminders",
      skipped: false,
      reminders_enabled: true,
    });
    transitionOnboarding("forward", () => finish(), "setup");
  };

  /** "No thanks" turns the reminders off — an explicit answer, so an
   *  existing consent is taken back and the reminders stay off.
   *
   *  The schedule is left alone: the person's own rhythm is theirs, and
   *  only the planning they asked for is switched off. */
  const declineReminders = () => {
    setReminderError(null);
    reminders?.revokeConsent();
    trackEvent("onboarding_step_completed", {
      step: "reminders",
      skipped: true,
      reminders_enabled: false,
    });
    transitionOnboarding("forward", () => finish(), "setup");
  };

  /** Skipping the step says nothing about the reminders: whatever the
   *  person had already chosen for themselves is left exactly as it is. */
  const skipReminders = () => {
    setReminderError(null);
    trackEvent("onboarding_step_completed", {
      step: "reminders",
      skipped: true,
    });
    transitionOnboarding("forward", () => finish(), "setup");
  };

  const handleBack = () => {
    if (step === "profile") {
      if (onBack) onBack();
      else finish();
      return;
    }
    if (step === "height") goTo("profile", "back");
    else if (step === "weight") goTo("height", "back");
    else if (step === "activity") goTo(activityBackStep, "back");
    else if (step === "exclusions") goTo("activity", "back");
    else if (step === "reminders") goTo("exclusions", "back");
    else goTo("exclusions", "back");
  };

  const previewProfile: NutritionProfile = {
    ...buildDraftProfile(),
    activity: effectiveActivity(),
  };
  const preview =
    step === "weight" || step === "activity" ? estimateNutritionTargets(previewProfile) : null;

  return (
    <div className="ns-flow" data-testid="nutrition-setup" data-step={step}>
      <div className="ns-top">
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
        <MikeWordmark className="ns-wordmark" size={26} />
        <p className="ns-header-label">{step === "health" ? "Setup" : `${stepNum} of ${TOTAL_STEPS}`}</p>
      </div>

      {step !== "health" ? (
        <div
          className="ns-progress"
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={1}
          aria-valuemax={TOTAL_STEPS}
          aria-valuenow={stepNum}
        >
          <span
            className="ns-progress-fill"
            style={{ transform: `scaleX(${stepNum / TOTAL_STEPS})` }}
          />
        </div>
      ) : null}

      <div className="ns-step-content" data-direction={direction} data-enter="true" key={step}>
        {step === "profile" ? (
          <form className="ns-form" onSubmit={submitAbout} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Make it yours</h1>
                <p className="ns-body">Start with your age and gender for daily vitamin targets.</p>
              </div>
              <div className="fm-step-mascot" aria-hidden="true">
                <MikeMascot size={62} variant="stage" pose="smile" attentive />
              </div>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-age">
                Age (years)
              </label>
              <MikeSelect
                id="ns-age"
                ariaLabel="Age (years)"
                testId="ns-age-select"
                placeholder="Select age"
                value={age}
                options={AGE_OPTIONS}
                quickJumps={AGE_QUICK_JUMPS}
                clearLabel="Clear"
                onChange={(next) => {
                  setAge(next);
                  setFieldError(null);
                }}
              />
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
                        <FieldIcon name="check" size={16} />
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
                  goTo("activity", "forward");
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
                <p className="ns-body">Optional — helps estimate daily calories and protein.</p>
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

            {preview ? (
              <section className="ns-suggestion" aria-label="Estimated maintenance" data-testid="nutrition-profile-preview">
                <p className="ns-suggestion-label">Estimated maintenance</p>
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
                onClick={() => persistAndGoActivity(false)}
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
                onClick={() => setShowMethod((visible) => !visible)}
              >
                How targets work
              </button>
              <p id="ns-onboarding-method" hidden={!showMethod}>
                Mifflin–St Jeor × activity, for maintenance. Calories split 20% protein, 50% carbs, 30% fat.
              </p>
            </div>
          </form>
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
                <MikeMascot size={62} variant="stage" pose="smile" attentive />
              </div>
            </div>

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
                    <FieldIcon name="check" size={16} />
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
                    <FieldIcon name="check" size={16} />
                  </span>
                </button>
              </div>
            </div>

            {activitySource === "sync" && !activityManual ? (
              <div className="ns-field">
                <p className="ns-body" data-testid="ns-activity-sync-status">
                  {activitySyncing
                    ? "Reading your Apple Health workouts…"
                    : activityNote ?? "Apple Health set your activity level."}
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
                          <FieldIcon name="check" size={14} />
                        </span>
                      </button>
                    );
                  })}
                </div>
                <MikeActivitySpeech activity={spokenActivity} reactionKey={speechKey} />
              </div>
            ) : null}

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

            {preview ? (
              <section className="ns-suggestion" aria-label="Estimated maintenance" data-testid="nutrition-profile-preview">
                <p className="ns-suggestion-label">Estimated maintenance</p>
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
                <p className="ns-body">Tailor food suggestions to what you eat.</p>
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
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-exclusions-continue"
                disabled={advancing}
                onClick={() => void advanceFromExclusions()}
              >
                {advancing ? "Checking…" : "Continue"}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-exclusions-none"
                disabled={advancing}
                onClick={() => void advanceFromExclusions(true)}
              >
                No exclusions
              </button>
            </div>
          </>
        ) : step === "reminders" ? (
          <div className="ns-form">
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Would you like meal reminders?</h1>
              </div>
            </div>

            <div className="ns-field">
              <div className="ns-choice-stack" role="radiogroup" aria-label="Meal reminders">
                <button
                  type="button"
                  role="radio"
                  aria-checked={reminderChoice === "yes"}
                  className={`ns-choice-card${reminderChoice === "yes" ? " is-selected" : ""}`}
                  data-testid="ns-reminders-yes"
                  onClick={() => {
                    setReminderChoice("yes");
                    setReminderError(null);
                  }}
                >
                  <span>Yes, remind me</span>
                  <span className="ns-choice-check" aria-hidden="true">
                    <FieldIcon name="check" size={16} />
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={reminderChoice === "no"}
                  className={`ns-choice-card${reminderChoice === "no" ? " is-selected" : ""}`}
                  data-testid="ns-reminders-no"
                  onClick={() => {
                    setReminderChoice("no");
                    setReminderError(null);
                  }}
                >
                  <span>No thanks</span>
                  <span className="ns-choice-check" aria-hidden="true">
                    <FieldIcon name="check" size={16} />
                  </span>
                </button>
              </div>
            </div>

            {reminderChoice === "yes" ? (
              <div className="ns-field">
                <span className="ns-label" id="ns-reminder-times-label">
                  Your meal times
                </span>
                <div className="ns-reminder-times" role="group" aria-labelledby="ns-reminder-times-label">
                  {REMINDER_MEALS.map((meal) => (
                    <div className="ns-reminder-row" key={meal.id}>
                      <span className="ns-reminder-name">{meal.name}</span>
                      <Time12hField
                        label={meal.name}
                        value={reminderTimes[meal.id]}
                        onChange={(next) =>
                          setReminderTimes((times) => ({ ...times, [meal.id]: next }))
                        }
                      />
                      {meal.id !== "breakfast" || reminderDayOffsets.breakfast === 1 ? (
                        <label className="ns-reminder-next-day">
                          <input
                            type="checkbox"
                            aria-label={`${meal.name} next day`}
                            checked={reminderDayOffsets[meal.id] === 1}
                            onChange={(event) => {
                              const dayOffset = event.target.checked ? 1 : 0;
                              setReminderDayOffsets((offsets) => ({ ...offsets, [meal.id]: dayOffset }));
                            }}
                          />
                          Next day
                        </label>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {reminderChoice === "no" ? (
              <p className="ns-note">Reminders stay off. You can turn them on any time from You.</p>
            ) : null}

            {reminderError ? (
              <p className="ns-error" role="alert">
                {reminderError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-reminders-continue"
                disabled={reminderChoice === null}
                onClick={reminderChoice === "yes" ? saveAndTurnOnReminders : declineReminders}
              >
                {reminderChoice === "yes" ? "Turn on reminders" : "Continue"}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-reminders-skip"
                onClick={skipReminders}
              >
                Skip
              </button>
            </div>
          </div>
        ) : (
          <AppleHealthPanel date={todayKey()} onContinue={finish} />
        )}
      </div>
    </div>
  );
}
