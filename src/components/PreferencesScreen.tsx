import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { useAppState } from "../state/AppStateContext";
import { useAuth } from "../state/AuthContext";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { Button } from "./ui/Button";
import { FieldIcon } from "./ui/FieldIcon";
import { MikeSelect } from "./ui/MikeSelect";
import { MikeMultiSelect } from "./ui/MikeMultiSelect";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import { useFirstMeal } from "../state/useFirstMeal";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_ENABLED_KEY,
  APPLE_HEALTH_MEAL_WRITE_EVENT,
  APPLE_HEALTH_MEAL_WRITE_KEY,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
} from "../lib/appleHealth";
import { ACTIVITY_OPTIONS } from "../lib/nutritionTargets";
import { NutritionProfileEditor } from "./nutrition-setup/NutritionProfileEditor";
import { AppleHealthPanel } from "./nutrition-setup/AppleHealthPanel";
import { formatHeight, formatWeight, loadUnitSystem } from "./nutrition-setup/units";
import { SlideStackView } from "./motion/SlideStackView";
import { SFX_ENABLED_EVENT, cue, isSfxEnabled, setSfxEnabled } from "../lib/sfx";
import { haptic } from "../lib/haptics";
import { consumePendingPreferencesSubpage } from "../lib/gettingStartedModel";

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

/** More: clean grouped list for goals, Apple Health, food preferences, and account. */
export function PreferencesScreen() {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const firstMeal = useFirstMeal();
  const { profile, update, activityOverrideEnabled, appleHealthActivity } = useNutritionProfile();
  const [showReference, setShowReference] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const consumedSubpageRef = useRef(false);

  useEffect(() => {
    if (consumedSubpageRef.current) return;
    consumedSubpageRef.current = true;
    if (consumePendingPreferencesSubpage() === "profile") {
      setShowProfile(true);
    }
  }, []);
  const [healthEnabled, setHealthEnabled] = useState(() => isAppleHealthEnabled());
  const [mealWriteEnabled, setMealWriteEnabled] = useState(() => isAppleHealthMealWriteEnabled());
  const [diet, setDiet] = useState<DietPattern>(state.preferences.diet);
  const [exclusions, setExclusions] = useState<ExclusionTag[]>(state.preferences.exclusions);

  useEffect(() => {
    const refreshHealth = () => {
      setHealthEnabled(isAppleHealthEnabled());
      setMealWriteEnabled(isAppleHealthMealWriteEnabled());
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === APPLE_HEALTH_ENABLED_KEY ||
        event.key === APPLE_HEALTH_MEAL_WRITE_KEY
      ) {
        refreshHealth();
      }
    };
    window.addEventListener(APPLE_HEALTH_ENABLED_EVENT, refreshHealth);
    window.addEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshHealth);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(APPLE_HEALTH_ENABLED_EVENT, refreshHealth);
      window.removeEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshHealth);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const appleHealthDetail = (() => {
    const workoutsOn = Boolean(activityOverrideEnabled && appleHealthActivity);
    if (workoutsOn && mealWriteEnabled) return "Workouts & meals synced";
    if (workoutsOn) return "Workouts synced";
    if (healthEnabled && mealWriteEnabled) return "Energy & meals synced";
    if (healthEnabled) return "Active calories connected";
    if (mealWriteEnabled) return "Meals saved to Apple Health";
    return "Connect Apple Health";
  })();

  const firstMealDraft = firstMeal.draft;
  const firstMealDetail = firstMealDraft && firstMeal.firstMeal?.onboarding.deferred
    ? `Resume draft · ${firstMealDraft.rows.length} food${firstMealDraft.rows.length === 1 ? "" : "s"}`
    : "Replay the intro tour";

  const save = () => {
    dispatch({ type: "setPreferences", preferences: { diet, exclusions } });
    dispatch({ type: "toast", toast: { kind: "success", message: "Preferences saved" } });
  };

  const subKey = showReference ? "reference" : showProfile ? "profile" : showHealth ? "health" : "root";
  const closeSub = () => {
    setShowReference(false);
    setShowProfile(false);
    setShowHealth(false);
  };

  return (
    <SlideStackView viewKey={subKey} isChild={subKey !== "root"} onBack={closeSub}>
      {showReference ? (
        <ReferenceSettings
          profile={profile}
          onSave={update}
          onClose={() => setShowReference(false)}
        />
      ) : showProfile ? (
        <NutritionProfileEditor
          onClose={() => setShowProfile(false)}
          onSaved={() =>
            dispatch({ type: "toast", toast: { kind: "success", message: "Goals saved" } })
          }
        />
      ) : showHealth ? (
        <AppleHealthPanel variant="settings" onBack={() => setShowHealth(false)} onEnabledChange={setHealthEnabled} />
      ) : (
        <>
          <h1 className="sr-only mike-page-title" tabIndex={-1}>More</h1>

          <section className="mike-more-list-card" aria-label="Goals and health">
            <SettingsRow title="My Goals" detail={profileSummary(profile)} icon="target" testId="open-nutrition-profile" actionLabel="Edit goals" onClick={() => setShowProfile(true)} />
            <SettingsRow
              title="Apple Health"
              detail={appleHealthDetail}
              icon="heart"
              testId="open-apple-health"
              actionLabel="Open Apple Health"
              onClick={() => setShowHealth(true)}
            />
            <SettingsRow title="Daily Targets" detail={activeTableLabel(profile)} icon="book" testId="open-reference-settings" actionLabel="Edit daily targets" onClick={() => setShowReference(true)} />
          </section>

          <section className="mike-more-list-card" aria-label="Account and help">
            <SettingsRow
              title="Account"
              detail={auth.status === "authenticated" ? (auth.user?.email || "Signed in on this device") : "Manage account and data"}
              icon="user"
              actionLabel="Open account"
              onClick={() => dispatch({ type: "navigate", view: "account" })}
            />
            {auth.status !== "authenticated" ? (
              <SettingsRow title="Sign in" detail="Sync your account and save custom foods" icon="user" actionLabel="Sign in" onClick={() => dispatch({ type: "navigate", view: "signin", signinMode: "signin" })} />
            ) : null}
            <SettingsRow
              title="Help"
              detail="Food scale guide and answers"
              icon="help"
              testId="open-help-faq"
              actionLabel="Open Help"
              onClick={() => dispatch({ type: "navigate", view: "help" })}
            />
            <SettingsRow id="first-meal-walkthrough" title="Intro Tour" detail={firstMealDetail} icon="spark" testId="open-first-meal-walkthrough" actionLabel="Open intro tour" onClick={() => firstMeal.replay()} />
            <SoundEffectsRow />
          </section>

          <p className="mike-more-section-label">Food preferences</p>
          <section className="card pref-card" aria-label="Diet">
            <label htmlFor="pref-diet-select" id="pref-diet-label" className="pref-title">
              Diet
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

          <section className="card pref-card" aria-label="Foods to avoid">
            <label htmlFor="pref-exclusions-select" id="pref-exclusions-label" className="pref-title">
              Foods to avoid
            </label>
            <p className="pref-sub">
              Always check food labels for allergies.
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

          <Button onClick={save}>Save</Button>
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
      <span className="settings-row-icon" data-icon={icon}><FieldIcon name={icon} size={20} /></span>
      <span className="settings-row-copy"><strong>{title}</strong><span id={detailId}>{detail}</span></span>
      <FieldIcon name="arrow" />
    </button>
  );
}

/** Mike's sound effects, on or off. The haptics stay either way: they are
 *  their own feedback, and Reduce Motion already governs them. */
function SoundEffectsRow() {
  const [on, setOn] = useState(isSfxEnabled);
  const detailId = useId();

  useEffect(() => {
    const sync = () => setOn(isSfxEnabled());
    window.addEventListener(SFX_ENABLED_EVENT, sync);
    return () => window.removeEventListener(SFX_ENABLED_EVENT, sync);
  }, []);

  const toggle = () => {
    const next = !on;
    if (!setSfxEnabled(next)) return;
    setOn(next);
    if (next) cue("select");
    else haptic("selection");
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="settings-row"
      data-testid="sound-effects-toggle"
      aria-describedby={detailId}
      onClick={toggle}
    >
      <span className="settings-row-icon" data-icon="sound"><FieldIcon name="sound" size={20} /></span>
      <span className="settings-row-copy">
        <strong>Sound effects</strong>
        <span id={detailId}>{on ? "On · taps, chimes and the welcome" : "Off · haptics only"}</span>
      </span>
      <span className="settings-row-state" data-on={on ? "true" : undefined} aria-hidden="true">{on ? "On" : "Off"}</span>
    </button>
  );
}

/** A short, honest summary of the optional goals profile in the user's chosen unit system. */
function profileSummary(profile: import("../lib/nutrientReference").NutritionProfile): string {
  const units = loadUnitSystem();
  const parts: string[] = [];
  if (profile.age != null) parts.push(`Age ${profile.age}`);
  if (profile.heightCm != null) parts.push(formatHeight(profile.heightCm, units));
  if (profile.weightKg != null) parts.push(formatWeight(profile.weightKg, units));
  const activity = ACTIVITY_OPTIONS.find((o) => o.id === profile.activity)?.label;
  if (activity) parts.push(activity);
  return parts.length ? parts.join(" · ") : "Set your goals";
}
