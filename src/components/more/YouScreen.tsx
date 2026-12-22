import { useEffect, useMemo, useState } from "react";
import { formatDate, useT } from "../../i18n";
import { useAppState } from "../../state/AppStateContext";
import { useAuth } from "../../state/AuthContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { ACTIVITY_OPTIONS, recommendedCaloriesByActivity, type ActivityLevel, type WeightGoal } from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import { loadManualWeightLog, mergeWeightSeries, saveManualWeightEntry, weighInReadingInRange, BODY_METRICS_EVENT, type MergedWeightPoint } from "../../lib/bodyMetrics";
import { isAppleHealthEnabled, readAppleHealthHeight, readAppleHealthWeightHistory } from "../../lib/appleHealth";
import { todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { Icon } from "../ui/Icon";
import { kgToLb, loadHeightUnitSystem, loadUnitSystem, saveHeightUnitSystem, saveUnitSystem, type UnitSystem } from "../nutrition-setup/units";
import { useTrainingOptional } from "../train/TrainingContext";
import { trainingInUnit } from "../train/unitSwitchModel";
import { unitLabel } from "../../lib/train/units";
import type { WeightUnit } from "../../lib/train/types";
import { MoAvatar, MoCard, MoPageHead, MoRow, MoSection } from "./MoreUi";
import { MoChoiceSheet, MoHeightSheet, MoMultiChoiceSheet, MoNumberSheet, MoTextSheet } from "./MoSheets";
import {
  DIET_LABELS,
  EXCLUSION_LABELS,
  GOAL_CHOICES,
  activityLabel,
  exclusionsLabel,
  firstLoggedDay,
  formatCount,
  formatPreciseWeight,
  formatYouHeight,
  goalLabel,
  memberSinceLabel,
  parseTypedNumber,
  sexLabel,
  shortPlanLabel,
  weightSourceDetail,
} from "./moreModel";
import { usePlan } from "./identity";

type Editing = "name" | "sex" | "age" | "height" | "weight" | "goal" | "activity" | "diet" | "avoid" | "weightUnit" | "workoutUnit" | "heightUnit" | null;

const DIET_ORDER: DietPattern[] = ["none", "vegetarian", "vegan"];
const AVOID_ORDER: ExclusionTag[] = ["dairy", "eggs", "fish", "peanuts", "treeNuts", "gluten", "meat"];

/** The latest weigh-in: manual entries and Apple Health samples, newest first. */
export function useLatestWeight(): MergedWeightPoint | null {
  const [manual, setManual] = useState(loadManualWeightLog);
  const [health, setHealth] = useState<Awaited<ReturnType<typeof readAppleHealthWeightHistory>>>([]);
  useEffect(() => {
    const onChange = () => setManual(loadManualWeightLog());
    window.addEventListener(BODY_METRICS_EVENT, onChange);
    return () => window.removeEventListener(BODY_METRICS_EVENT, onChange);
  }, []);
  useEffect(() => {
    if (!isAppleHealthEnabled()) return undefined;
    let active = true;
    readAppleHealthWeightHistory(30).then((samples) => {
      if (active) setHealth(samples);
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return useMemo(() => mergeWeightSeries(health, manual)[0] ?? null, [health, manual]);
}

/** You (Figma 300:6044 / 300:6426): body details, goal, food preferences and units. Every value is typed or
 *  chosen in a sheet; nothing is confirmed twice. */
export function YouScreen({ onBack, onOpenDailyTargets }: { onBack: () => void; onOpenDailyTargets: () => void }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const { profile, update, targets: profileTargets } = useNutritionProfile();
  const [editing, setEditing] = useState<Editing>(null);
  const [units, setUnits] = useState<UnitSystem>(loadUnitSystem);
  const [heightUnits, setHeightUnits] = useState<UnitSystem>(loadHeightUnitSystem);
  const training = useTrainingOptional();
  const latest = useLatestWeight();

  const { premium: isPremium, founding } = usePlan();
  const name = profile.firstName?.trim() || auth.user?.firstName?.trim() || "";
  const since = memberSinceLabel(firstLoggedDay(state.diary));
  const plan = shortPlanLabel({ premium: isPremium, founding });
  const subtitle = since ? t("{since} · {plan}", { since, plan }) : plan;

  // Apple Health "Mike reads · Height" (303:6826) fills in a height the person hasn't typed; a typed
  // height always wins and is never overwritten.
  const missingHeight = profile.heightCm == null;
  useEffect(() => {
    if (!missingHeight || !isAppleHealthEnabled()) return undefined;
    let active = true;
    readAppleHealthHeight().then((reading) => {
      if (!active || !reading) return;
      update({ ...profile, heightCm: Math.round(reading.cm * 10) / 10 });
    }).catch(() => undefined);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one read per missing height
  }, [missingHeight]);

  const trackOnly = profile.goal === "track-only";
  const kcal = trackOnly ? null : selectDiaryTargets(profile, profileTargets).energy;
  // Each activity level's estimated kcal, shown as the option detail in the
  // Activity sheet. Null when the body details cannot produce an estimate.
  const activityCalories = recommendedCaloriesByActivity(profile);
  const weightKg = latest?.kg ?? profile.weightKg ?? null;
  const weightDetail = latest?.source === "health" ? weightSourceDetail(latest) : null;

  const save = (next: NutritionProfile, message?: string): boolean => {
    const problem = update(next);
    if (problem) {
      dispatch({ type: "toast", toast: { kind: "info", message: problem } });
      return false;
    }
    haptic("selection");
    if (message) dispatch({ type: "toast", toast: { kind: "success", message } });
    setEditing(null);
    return true;
  };

  const close = () => setEditing(null);

  const saveWeight = (typed: string, unit: string) => {
    const reading = parseTypedNumber(typed);
    if (reading == null) return;
    const kg = unit === "lb" ? reading * 0.45359237 : reading;
    const entry = saveManualWeightEntry(todayKey(), kg);
    if (!entry) {
      dispatch({ type: "toast", toast: { kind: "info", message: t("Couldn’t save your weight. Try again.") } });
      return;
    }
    const nextUnits: UnitSystem = unit === "lb" ? "imperial" : "metric";
    if (nextUnits !== units) {
      saveUnitSystem(nextUnits);
      setUnits(nextUnits);
    }
    save({ ...profile, weightKg: Math.round(kg * 100) / 100 });
  };

  const healthNoteDate = latest?.source === "health"
    ? (() => {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(latest.date);
        return match ? formatDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])), { month: "short", day: "numeric" }) : null;
      })()
    : null;
  const healthNote = latest?.source === "health"
    ? (
      <>
        <Icon name="heart" size={16} />
        <span>
          {healthNoteDate
            ? t("Last weigh-in {weight} on {date}, from Apple Health.", { weight: formatPreciseWeight(latest.kg, units), date: healthNoteDate })
            : t("Last weigh-in {weight}, from Apple Health.", { weight: formatPreciseWeight(latest.kg, units) })}
        </span>
      </>
    )
    : isAppleHealthEnabled()
      ? (
        <>
          <Icon name="heart" size={16} />
          <span>{t("Your Apple Health weigh-ins show up here too.")}</span>
        </>
      )
      : null;

  return (
    <div className="mo-page" data-testid="you-screen">
      <MoPageHead title={t("You")} onBack={onBack} focusOnMount />

      <div className="mo-you-head">
        <MoAvatar name={name} size={56} premium={isPremium} />
        <div>
          <p className="mo-you-name" data-testid="you-name">{name || t("Add your name")}</p>
          <p className="mo-you-sub">{subtitle}</p>
        </div>
      </div>

      <MoSection label={t("Body")} note={t("Sets your daily targets")} testId="you-body">
        <MoCard>
          <MoRow keyValue title={t("Name")} value={name || t("Add")} testId="you-name-row" onClick={() => setEditing("name")} />
          <MoRow keyValue title={t("Sex")} value={sexLabel(profile.sex) ?? t("Add")} testId="you-sex-row" onClick={() => setEditing("sex")} />
          <MoRow keyValue title={t("Age")} value={profile.age != null ? String(profile.age) : t("Add")} testId="you-age-row" onClick={() => setEditing("age")} />
          <MoRow keyValue title={t("Height")} value={profile.heightCm != null ? formatYouHeight(profile.heightCm, heightUnits) : t("Add")} testId="you-height-row" onClick={() => setEditing("height")} />
          <MoRow
            title={t("Weight")}
            detail={weightDetail ?? undefined}
            value={weightKg != null ? formatPreciseWeight(weightKg, units) : t("Add")}
            testId="you-weight-row"
            onClick={() => setEditing("weight")}
          />
        </MoCard>
      </MoSection>

      <MoSection label={t("Goal")} testId="you-goal">
        <MoCard>
          <MoRow keyValue title={t("Goal")} value={goalLabel(profile.goal)} testId="you-goal-row" onClick={() => setEditing("goal")} />
          <MoRow keyValue title={t("Activity")} value={activityLabel(profile.activity) ?? t("Add")} testId="you-activity-row" onClick={() => setEditing("activity")} />
          <MoRow
            keyValue
            title={t("Calorie goal")}
            value={kcal != null ? `${formatCount(kcal)} kcal` : t("Track only")}
            arrow
            testId="you-calorie-goal-row"
            onClick={onOpenDailyTargets}
          />
        </MoCard>
      </MoSection>

      <MoSection label={t("Food")} testId="you-food">
        <MoCard>
          <MoRow keyValue title={t("Diet")} value={DIET_LABELS[state.preferences.diet] ?? t("No restrictions")} testId="you-diet-row" onClick={() => setEditing("diet")} />
          <MoRow keyValue title={t("Foods to avoid")} value={exclusionsLabel(state.preferences.exclusions)} testId="you-avoid-row" onClick={() => setEditing("avoid")} />
        </MoCard>
      </MoSection>

      <MoSection label={t("Units")} testId="you-units">
        <MoCard>
          <MoRow keyValue title={t("Body weight")} value={units === "imperial" ? "lb" : "kg"} testId="you-weight-unit-row" onClick={() => setEditing("weightUnit")} />
          {training ? (
            <MoRow keyValue title={t("Workout weights")} value={unitLabel(training.data.settings.unit)} testId="you-workout-unit-row" onClick={() => setEditing("workoutUnit")} />
          ) : null}
          <MoRow keyValue title={t("Height")} value={heightUnits === "imperial" ? t("ft and in") : "cm"} testId="you-height-unit-row" onClick={() => setEditing("heightUnit")} />
          <MoRow keyValue title={t("Energy")} value="kcal" testId="you-energy-unit-row" />
        </MoCard>
        {/* Two short paragraphs, as in Figma 300:6158; amounts never break from their unit. */}
        <p className="mo-footnote mo-footnote-inset">{t("Foods keep the unit you logged them in, like 5.5\u00a0oz or ½\u00a0cup.")}</p>
        <p className="mo-footnote mo-footnote-inset mo-footnote-next">{t("Always check food labels for allergies.")}</p>
      </MoSection>

      {editing === "name" ? (
        <MoTextSheet
          title={t("Name")}
          initial={name}
          placeholder={t("First name")}
          onClose={close}
          onSave={(value) => save({ ...profile, firstName: value || undefined })}
        />
      ) : null}
      {editing === "sex" ? (
        <MoChoiceSheet
          title={t("Sex")}
          testId="you-sex-sheet"
          options={[{ id: "female", label: t("Female") }, { id: "male", label: t("Male") }]}
          value={profile.sex ?? null}
          onClose={close}
          onChoose={(sex) => save({ ...profile, sex })}
        />
      ) : null}
      {editing === "age" ? (
        <MoNumberSheet
          title={t("Age")}
          testId="you-age-sheet"
          initial={profile.age != null ? String(profile.age) : ""}
          unit={t("years")}
          decimals={false}
          onClose={close}
          validate={(typed) => {
            const value = parseTypedNumber(typed);
            return value == null || !Number.isInteger(value) || value < 18 || value > 120 ? t("Enter an age between 18 and 120.") : null;
          }}
          onSave={(typed) => save({ ...profile, age: Number(typed) })}
        />
      ) : null}
      {editing === "height" ? (
        <MoHeightSheet
          initialCm={profile.heightCm ?? null}
          unit={heightUnits === "imperial" ? "ft" : "cm"}
          onClose={close}
          onSave={(cm, unit) => {
            const next: UnitSystem = unit === "ft" ? "imperial" : "metric";
            if (next !== heightUnits) {
              saveHeightUnitSystem(next);
              setHeightUnits(next);
            }
            save({ ...profile, heightCm: cm });
          }}
        />
      ) : null}
      {editing === "weight" ? (
        <MoNumberSheet
          title={t("Weight")}
          testId="you-weight-sheet"
          inputLabel={t("Weight")}
          initial={weightKg != null ? (units === "imperial" ? kgToLb(weightKg).toFixed(1) : weightKg.toFixed(1)) : ""}
          unit={units === "imperial" ? "lb" : "kg"}
          units={[{ value: "lb", label: "lb" }, { value: "kg", label: "kg" }]}
          onUnitChange={(next, typed) => {
            const value = parseTypedNumber(typed);
            if (value == null) return typed;
            return (next === "kg" ? value * 0.45359237 : value / 0.45359237).toFixed(1);
          }}
          note={healthNote}
          onClose={close}
          validate={(typed, unit) => {
            const value = parseTypedNumber(typed);
            if (value == null) return t("Type your weight.");
            return weighInReadingInRange(value, unit === "lb" ? "imperial" : "metric")
              ? null
              : unit === "lb" ? t("Enter a weight between 35 and 990 lb.") : t("Enter a weight between 15 and 450 kg.");
          }}
          onSave={saveWeight}
        />
      ) : null}
      {editing === "goal" ? (
        <MoChoiceSheet<WeightGoal>
          title={t("Goal")}
          testId="you-goal-sheet"
          options={GOAL_CHOICES}
          value={profile.goal ?? "maintain"}
          onClose={close}
          onChoose={(goal) => save({ ...profile, goal })}
        />
      ) : null}
      {editing === "activity" ? (
        <MoChoiceSheet<ActivityLevel>
          title={t("Activity")}
          testId="you-activity-sheet"
          options={ACTIVITY_OPTIONS.map((option) => ({
            id: option.id,
            label: t(option.label),
            detail: activityCalories ? t("{kcal} kcal", { kcal: formatCount(activityCalories[option.id]) }) : undefined,
          }))}
          value={profile.activity ?? null}
          onClose={close}
          onChoose={(activity) => save({ ...profile, activity, activitySource: "manual" })}
        />
      ) : null}
      {editing === "diet" ? (
        <MoChoiceSheet<DietPattern>
          title={t("Diet")}
          testId="you-diet-sheet"
          options={DIET_ORDER.map((id) => ({ id, label: DIET_LABELS[id] }))}
          value={state.preferences.diet}
          onClose={close}
          onChoose={(diet) => {
            dispatch({ type: "setPreferences", preferences: { diet, exclusions: state.preferences.exclusions } });
            haptic("selection");
            close();
          }}
        />
      ) : null}
      {editing === "avoid" ? (
        <MoMultiChoiceSheet<ExclusionTag>
          title={t("Foods to avoid")}
          testId="you-avoid-sheet"
          options={AVOID_ORDER.map((id) => ({ id, label: EXCLUSION_LABELS[id] }))}
          values={state.preferences.exclusions}
          note={t("Always check food labels for allergies.")}
          onClose={close}
          onSave={(exclusions) => {
            dispatch({ type: "setPreferences", preferences: { diet: state.preferences.diet, exclusions } });
            haptic("selection");
            close();
          }}
        />
      ) : null}
      {editing === "weightUnit" ? (
        <MoChoiceSheet<UnitSystem>
          title={t("Body weight")}
          testId="you-weight-unit-sheet"
          options={[{ id: "imperial", label: "lb" }, { id: "metric", label: "kg" }]}
          value={units}
          onClose={close}
          onChoose={(next) => {
            saveUnitSystem(next);
            setUnits(next);
            haptic("selection");
            close();
          }}
        />
      ) : null}
      {editing === "workoutUnit" && training ? (
        <MoChoiceSheet<WeightUnit>
          title={t("Workout weights")}
          testId="you-workout-unit-sheet"
          options={[{ id: "lb", label: unitLabel("lb") }, { id: "kg", label: unitLabel("kg") }]}
          value={training.data.settings.unit}
          onClose={close}
          onChoose={(next) => {
            training.setData((data) => trainingInUnit(data, next));
            haptic("selection");
            close();
          }}
        />
      ) : null}
      {editing === "heightUnit" ? (
        <MoChoiceSheet<UnitSystem>
          title={t("Height")}
          testId="you-height-unit-sheet"
          options={[{ id: "imperial", label: t("ft and in") }, { id: "metric", label: "cm" }]}
          value={heightUnits}
          onClose={close}
          onChoose={(next) => {
            saveHeightUnitSystem(next);
            setHeightUnits(next);
            haptic("selection");
            close();
          }}
        />
      ) : null}
    </div>
  );
}
