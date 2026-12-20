import { useEffect, useMemo, useState } from "react";
import { useAppState } from "../../state/AppStateContext";
import { useAuth } from "../../state/AuthContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { ACTIVITY_OPTIONS, type ActivityLevel, type WeightGoal } from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import { loadManualWeightLog, mergeWeightSeries, saveManualWeightEntry, weighInReadingInRange, BODY_METRICS_EVENT, type MergedWeightPoint } from "../../lib/bodyMetrics";
import { isAppleHealthEnabled, readAppleHealthHeight, readAppleHealthWeightHistory } from "../../lib/appleHealth";
import { todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { Icon } from "../ui/Icon";
import { kgToLb, loadHeightUnitSystem, loadUnitSystem, saveHeightUnitSystem, saveUnitSystem, type UnitSystem } from "../nutrition-setup/units";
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

type Editing = "name" | "sex" | "age" | "height" | "weight" | "goal" | "activity" | "diet" | "avoid" | "weightUnit" | "heightUnit" | null;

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
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const { profile, update, targets: profileTargets } = useNutritionProfile();
  const [editing, setEditing] = useState<Editing>(null);
  const [units, setUnits] = useState<UnitSystem>(loadUnitSystem);
  const [heightUnits, setHeightUnits] = useState<UnitSystem>(loadHeightUnitSystem);
  const latest = useLatestWeight();

  const { premium: isPremium, founding } = usePlan();
  const name = profile.firstName?.trim() || auth.user?.firstName?.trim() || "";
  const since = memberSinceLabel(firstLoggedDay(state.diary));
  const plan = shortPlanLabel({ premium: isPremium, founding });
  const subtitle = since ? `${since} · ${plan}` : plan;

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
      dispatch({ type: "toast", toast: { kind: "info", message: "Couldn’t save your weight. Try again." } });
      return;
    }
    const nextUnits: UnitSystem = unit === "lb" ? "imperial" : "metric";
    if (nextUnits !== units) {
      saveUnitSystem(nextUnits);
      setUnits(nextUnits);
    }
    save({ ...profile, weightKg: Math.round(kg * 100) / 100 });
  };

  const healthNote = latest?.source === "health"
    ? (
      <>
        <Icon name="heart" size={16} />
        <span>Last weigh-in {formatPreciseWeight(latest.kg, units)} on {weightSourceDetail(latest)?.replace("From Apple Health · ", "")}, from Apple Health.</span>
      </>
    )
    : isAppleHealthEnabled()
      ? (
        <>
          <Icon name="heart" size={16} />
          <span>Your Apple Health weigh-ins show up here too.</span>
        </>
      )
      : null;

  return (
    <div className="mo-page" data-testid="you-screen">
      <MoPageHead title="You" onBack={onBack} focusOnMount />

      <div className="mo-you-head">
        <MoAvatar name={name} size={56} premium={isPremium} />
        <div>
          <p className="mo-you-name" data-testid="you-name">{name || "Add your name"}</p>
          <p className="mo-you-sub">{subtitle}</p>
        </div>
      </div>

      <MoSection label="Body" note="Sets your daily targets" testId="you-body">
        <MoCard>
          <MoRow keyValue title="Name" value={name || "Add"} testId="you-name-row" onClick={() => setEditing("name")} />
          <MoRow keyValue title="Sex" value={sexLabel(profile.sex) ?? "Add"} testId="you-sex-row" onClick={() => setEditing("sex")} />
          <MoRow keyValue title="Age" value={profile.age != null ? String(profile.age) : "Add"} testId="you-age-row" onClick={() => setEditing("age")} />
          <MoRow keyValue title="Height" value={profile.heightCm != null ? formatYouHeight(profile.heightCm, heightUnits) : "Add"} testId="you-height-row" onClick={() => setEditing("height")} />
          <MoRow
            title="Weight"
            detail={weightDetail ?? undefined}
            value={weightKg != null ? formatPreciseWeight(weightKg, units) : "Add"}
            testId="you-weight-row"
            onClick={() => setEditing("weight")}
          />
        </MoCard>
      </MoSection>

      <MoSection label="Goal" testId="you-goal">
        <MoCard>
          <MoRow keyValue title="Goal" value={goalLabel(profile.goal)} testId="you-goal-row" onClick={() => setEditing("goal")} />
          <MoRow keyValue title="Activity" value={activityLabel(profile.activity) ?? "Add"} testId="you-activity-row" onClick={() => setEditing("activity")} />
          <MoRow
            keyValue
            title="Calorie goal"
            value={kcal != null ? `${formatCount(kcal)} kcal` : "Track only"}
            arrow
            testId="you-calorie-goal-row"
            onClick={onOpenDailyTargets}
          />
        </MoCard>
      </MoSection>

      <MoSection label="Food" testId="you-food">
        <MoCard>
          <MoRow keyValue title="Diet" value={DIET_LABELS[state.preferences.diet] ?? "No restrictions"} testId="you-diet-row" onClick={() => setEditing("diet")} />
          <MoRow keyValue title="Foods to avoid" value={exclusionsLabel(state.preferences.exclusions)} testId="you-avoid-row" onClick={() => setEditing("avoid")} />
        </MoCard>
      </MoSection>

      <MoSection label="Units" testId="you-units">
        <MoCard>
          <MoRow keyValue title="Body weight" value={units === "imperial" ? "lb" : "kg"} testId="you-weight-unit-row" onClick={() => setEditing("weightUnit")} />
          <MoRow keyValue title="Height" value={heightUnits === "imperial" ? "ft and in" : "cm"} testId="you-height-unit-row" onClick={() => setEditing("heightUnit")} />
          <MoRow keyValue title="Energy" value="kcal" testId="you-energy-unit-row" />
        </MoCard>
        {/* Two short paragraphs, as in Figma 300:6158; amounts never break from their unit. */}
        <p className="mo-footnote mo-footnote-inset">Foods keep the unit you logged them in, like 5.5{"\u00a0"}oz or ½{"\u00a0"}cup.</p>
        <p className="mo-footnote mo-footnote-inset mo-footnote-next">Always check food labels for allergies.</p>
      </MoSection>

      {editing === "name" ? (
        <MoTextSheet
          title="Name"
          initial={name}
          placeholder="First name"
          onClose={close}
          onSave={(value) => save({ ...profile, firstName: value || undefined })}
        />
      ) : null}
      {editing === "sex" ? (
        <MoChoiceSheet
          title="Sex"
          testId="you-sex-sheet"
          options={[{ id: "female", label: "Female" }, { id: "male", label: "Male" }]}
          value={profile.sex ?? null}
          onClose={close}
          onChoose={(sex) => save({ ...profile, sex })}
        />
      ) : null}
      {editing === "age" ? (
        <MoNumberSheet
          title="Age"
          testId="you-age-sheet"
          initial={profile.age != null ? String(profile.age) : ""}
          unit="years"
          decimals={false}
          onClose={close}
          validate={(typed) => {
            const value = parseTypedNumber(typed);
            return value == null || !Number.isInteger(value) || value < 18 || value > 120 ? "Enter an age between 18 and 120." : null;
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
          title="Weight"
          testId="you-weight-sheet"
          inputLabel="Weight"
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
            if (value == null) return "Type your weight.";
            return weighInReadingInRange(value, unit === "lb" ? "imperial" : "metric")
              ? null
              : unit === "lb" ? "Enter a weight between 35 and 990 lb." : "Enter a weight between 15 and 450 kg.";
          }}
          onSave={saveWeight}
        />
      ) : null}
      {editing === "goal" ? (
        <MoChoiceSheet<WeightGoal>
          title="Goal"
          testId="you-goal-sheet"
          options={GOAL_CHOICES}
          value={profile.goal ?? "maintain"}
          onClose={close}
          onChoose={(goal) => save({ ...profile, goal })}
        />
      ) : null}
      {editing === "activity" ? (
        <MoChoiceSheet<ActivityLevel>
          title="Activity"
          testId="you-activity-sheet"
          options={ACTIVITY_OPTIONS.map((option) => ({ id: option.id, label: option.label }))}
          value={profile.activity ?? null}
          onClose={close}
          onChoose={(activity) => save({ ...profile, activity, activitySource: "manual" })}
        />
      ) : null}
      {editing === "diet" ? (
        <MoChoiceSheet<DietPattern>
          title="Diet"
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
          title="Foods to avoid"
          testId="you-avoid-sheet"
          options={AVOID_ORDER.map((id) => ({ id, label: EXCLUSION_LABELS[id] }))}
          values={state.preferences.exclusions}
          note="Always check food labels for allergies."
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
          title="Body weight"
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
      {editing === "heightUnit" ? (
        <MoChoiceSheet<UnitSystem>
          title="Height"
          testId="you-height-unit-sheet"
          options={[{ id: "imperial", label: "ft and in" }, { id: "metric", label: "cm" }]}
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
