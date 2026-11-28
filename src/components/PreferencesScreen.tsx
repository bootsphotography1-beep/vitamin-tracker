import { useId, useState, type ComponentProps } from "react";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { Button } from "./ui/Button";
import { FieldIcon } from "./ui/FieldIcon";
import { MealIcon } from "./ui/MealIcon";
import { MikeSelect } from "./ui/MikeSelect";
import { MikeMultiSelect } from "./ui/MikeMultiSelect";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import { useFirstMeal } from "../state/useFirstMeal";
import { isAppleHealthEnabled } from "../lib/appleHealth";
import { ACTIVITY_OPTIONS } from "../lib/nutritionTargets";
import { NutritionProfileEditor } from "./nutrition-setup/NutritionProfileEditor";
import { AppleHealthPanel } from "./nutrition-setup/AppleHealthPanel";
import { formatHeight, formatWeight, loadUnitSystem } from "./nutrition-setup/units";
import { SlideStackView } from "./motion/SlideStackView";
import { MikeWardrobeScreen } from "./MikeWardrobeScreen";
import { useMikeCustomizationOptional } from "../state/MikeCustomizationContext";
import { findMikeTheme, weeklyPlanGoalReceipt } from "../lib/mikeCustomization";
import { useFoodResolver } from "../lib/foods";
import { todayKey } from "../lib/dates";
import { computeTotals } from "../lib/nutrition";
import { getTrackingStreaks } from "../lib/trackingStreaks";
import { getWeekStartKey } from "../lib/weeklyMealPlan";

type DietOption = { id: DietPattern; label: string };

const DIET_OPTIONS: DietOption[] = [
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

/** Preferences (design: 08 · You / preferences). Eating preferences stay
 *  editable here at any time, in addition to being set in onboarding.
 *  Saving is explicit; changes stay local. */
export function PreferencesScreen() {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const firstMeal = useFirstMeal();
  const customization = useMikeCustomizationOptional();
  const { profile, targets, update, activityOverrideEnabled, appleHealthActivity } = useNutritionProfile();
  const getFood = useFoodResolver(state.customFoods);
  const [showReference, setShowReference] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [healthEnabled, setHealthEnabled] = useState(() => isAppleHealthEnabled());
  const [diet, setDiet] = useState<DietPattern>(state.preferences.diet);
  const [exclusions, setExclusions] = useState<ExclusionTag[]>(state.preferences.exclusions);

  // The walkthrough row doubles as a durable resume status: a deferred,
  // non-empty draft is called out; an explicitly discarded draft (no draft)
  // falls back to the neutral copy.
  const firstMealDraft = firstMeal.draft;
  const firstMealDetail = firstMealDraft && firstMeal.firstMeal?.onboarding.deferred
    ? `Resume your draft · ${firstMealDraft.rows.length} food${firstMealDraft.rows.length === 1 ? "" : "s"}`
    : "Get to know Mike";

  const save = () => {
    dispatch({ type: "setPreferences", preferences: { diet, exclusions } });
    dispatch({ type: "toast", toast: { kind: "success", message: "Preferences saved" } });
  };

  const subKey = state.mikeWardrobeOpen ? "wardrobe" : showReference ? "reference" : showProfile ? "profile" : showHealth ? "health" : "root";
  const today = todayKey();
  const nextWeek = getWeekStartKey(1);
  const nextWeekReceipt = weeklyPlanGoalReceipt(nextWeek);
  const goalWeek = nextWeekReceipt && customization?.state.awardedReceipts.includes(nextWeekReceipt)
    ? nextWeek
    : getWeekStartKey(0);
  const closeSub = () => {
    if (state.mikeWardrobeOpen) dispatch({ type: "closeMikeWardrobe" });
    setShowReference(false);
    setShowProfile(false);
    setShowHealth(false);
  };

  return (
    <SlideStackView viewKey={subKey} isChild={subKey !== "root"} onBack={closeSub}>
      {state.mikeWardrobeOpen ? (
        <MikeWardrobeScreen onBack={closeSub} goalsInput={{
          diary: state.diary,
          todayKey: today,
          targets,
          weekStartKey: goalWeek,
          currentDayStreak: getTrackingStreaks(state.diary, new Date()).days,
          totals: computeTotals(state.diary.filter((entry) => entry.date === today && !entry.id.startsWith("demo-")), getFood).totals,
        }} />
      ) : showReference ? (
        <ReferenceSettings
          profile={profile}
          onSave={update}
          onClose={() => setShowReference(false)}
        />
      ) : showProfile ? (
        <NutritionProfileEditor
          onClose={() => setShowProfile(false)}
          onSaved={() =>
            dispatch({ type: "toast", toast: { kind: "success", message: "Nutrition profile saved" } })
          }
        />
      ) : showHealth ? (
        <AppleHealthPanel variant="settings" onBack={() => setShowHealth(false)} onEnabledChange={setHealthEnabled} />
      ) : (
        <>
          <h1 className="sr-only">Settings</h1>

          {customization ? (
            <section className="settings-group" aria-labelledby="you-mike">
              <h2 id="you-mike">Mike &amp; Goals</h2>
              <SettingsRow
                title="Customize Mike & Gems"
                detail={`${customization.state.gems} gems · ${findMikeTheme(customization.state.appearance.themeId).label} look`}
                icon="spark"
                testId="open-mike-wardrobe"
                actionLabel="Customize Mike & Gems"
                onClick={() => dispatch({ type: "navigate", view: "preferences", openWardrobe: true })}
              />
            </section>
          ) : null}

          <section className="settings-group" aria-labelledby="you-nutrition">
            <h2 id="you-nutrition">Nutrition</h2>
            <SettingsRow title="Nutrition profile" detail={profileSummary(profile)} icon="target" testId="open-nutrition-profile" actionLabel="Edit nutrition profile" onClick={() => setShowProfile(true)} />
            <SettingsRow
              title="Apple Health"
              detail={activityOverrideEnabled && appleHealthActivity ? "Activity synced from workouts" : healthEnabled ? "Active calories connected" : "Connect workouts or active calories"}
              icon="heart"
              testId="open-apple-health"
              actionLabel="Open Apple Health"
              onClick={() => setShowHealth(true)}
            />
            <SettingsRow title="Nutrient references" detail={activeTableLabel(profile)} icon="book" testId="open-reference-settings" actionLabel="Edit references" onClick={() => setShowReference(true)} />
          </section>

          <section className="settings-group" aria-labelledby="you-app">
            <h2 id="you-app">Your app</h2>
            <SettingsRow title="Meal reminders" detail="Choose your meal times and quiet hours" icon="sunrise" actionLabel="Set your rhythm" onClick={() => dispatch({ type: "navigate", view: "rhythm" })} />
            <SettingsRow
              title="Account and sync"
              detail={auth.status === "authenticated" ? (auth.user?.email || "Signed in on this device") : "Manage account access and your data"}
              icon="user"
              actionLabel="Open account"
              onClick={() => dispatch({ type: "navigate", view: "account" })}
            />
            {auth.status !== "authenticated" ? (
              <SettingsRow title="Sign in" detail="Access your account and create custom foods" icon="user" actionLabel="Sign in" onClick={() => dispatch({ type: "navigate", view: "signin", signinMode: "signin" })} />
            ) : null}
            <SettingsRow
              title="Help & FAQ"
              detail="Food scale guide, serving units, and answers"
              icon="help"
              testId="open-help-faq"
              actionLabel="Open Help and FAQ"
              onClick={() => dispatch({ type: "navigate", view: "help" })}
            />
            <SettingsRow id="first-meal-walkthrough" title="First-meal walkthrough" detail={firstMealDetail} icon="spark" testId="open-first-meal-walkthrough" actionLabel="Open walkthrough" onClick={() => firstMeal.replay()} />
          </section>

          <h2 className="settings-heading">Eating preferences</h2>
          <section className="card pref-card" aria-label="Eating pattern">
            <label htmlFor="pref-diet-select" id="pref-diet-label" className="pref-title">
              Eating pattern
            </label>
            <MikeSelect
              id="pref-diet-select"
              testId="pref-diet-select"
              ariaLabelledBy="pref-diet-label"
              value={diet}
              options={DIET_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
              onChange={(next) => setDiet(next as DietPattern)}
            />
          </section>

          <section className="card pref-card" aria-label="Food exclusions">
            <label htmlFor="pref-exclusions-select" id="pref-exclusions-label" className="pref-title">
              Foods to leave out
            </label>
            <p className="pref-sub">
              Only your selected exclusions are applied. This does not replace checking a food’s ingredients.
            </p>
            <MikeMultiSelect
              id="pref-exclusions-select"
              testId="pref-exclusions-select"
              ariaLabelledBy="pref-exclusions-label"
              placeholder="None selected"
              values={exclusions}
              options={EXCLUSION_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
              onChange={(next) => setExclusions(next as ExclusionTag[])}
            />
          </section>

          <Button onClick={save}>Save preferences</Button>
        </>
      )}
    </SlideStackView>
  );
}

function SettingsRow({ id, title, detail, icon, actionLabel, testId, onClick }: {
  id?: string;
  title: string;
  detail: string;
  icon: ComponentProps<typeof FieldIcon>["name"];
  actionLabel: string;
  testId?: string;
  onClick: () => void;
}) {
  const detailId = useId();
  return (
    <button id={id} type="button" className="settings-row" data-testid={testId} aria-label={`${title}, ${actionLabel}`} aria-describedby={detailId} onClick={onClick}>
      {icon === "sunrise" ? (
        <MealIcon meal="breakfast" size={24} />
      ) : (
        <span className="settings-row-icon" data-icon={icon}><FieldIcon name={icon} size={22} /></span>
      )}
      <span className="settings-row-copy"><strong>{title}</strong><span id={detailId}>{detail}</span></span>
      <FieldIcon name="arrow" />
    </button>
  );
}

/** A short, honest summary of the optional nutrition profile in the user's chosen unit system. */
function profileSummary(profile: import("../lib/nutrientReference").NutritionProfile): string {
  const units = loadUnitSystem();
  const parts: string[] = [];
  if (profile.age != null) parts.push(`Age ${profile.age}`);
  if (profile.heightCm != null) parts.push(formatHeight(profile.heightCm, units));
  if (profile.weightKg != null) parts.push(formatWeight(profile.weightKg, units));
  const activity = ACTIVITY_OPTIONS.find((o) => o.id === profile.activity)?.label;
  if (activity) parts.push(activity);
  return parts.length ? parts.join(" · ") : "No details yet";
}
