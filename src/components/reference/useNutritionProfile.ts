import { useTrainingOptional } from "../train/TrainingContext";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PROFILE_STORAGE_KEY,
  cleanProfile,
  clearProfile,
  loadProfile,
  saveProfile,
  type NutritionProfile,
} from "../../lib/nutrientReference";
import { announceDocumentsChanged } from "../../lib/sync/documents";
import {
  manualCaloriesMessage,
  estimateNutritionTargets,
  parseManualCalories,
  validateNutritionProfile,
  type ActivityLevel,
  type NutritionTargets,
} from "../../lib/nutritionTargets";
import {
  APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT,
  APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY,
  APPLE_HEALTH_WORKOUT_SUMMARY_EVENT,
  APPLE_HEALTH_WORKOUT_SUMMARY_KEY,
  deriveActivityFromWorkouts,
  isAppleHealthActivityOverrideEnabled,
  readStoredAppleHealthWorkoutSummary,
} from "../../lib/appleHealth";

/** The local, opt-in nutrition profile.
 *
 *  It is stored on this device under its own key. A signed-in account also backs it up (account document
 *  `nutrition_profile`, src/lib/sync/documents.ts); a guest's profile never leaves the device.
 *  A corrupted payload degrades to "unset" (see sanitizeProfile).
 *
 *  Two observers keep every live instance honest:
 *   - SAME TAB: the `storage` event never fires in the tab that made the
 *     change, so the instances in this tab share one listener set. A
 *     successful save notifies all of them.
 *   - OTHER TABS: the `storage` event re-reads the stored profile, so a
 *     change made elsewhere is picked up here too.
 *
 *  A failed write changes nothing: the stored profile, this instance's
 *  profile and every other instance stay exactly as they were, and the
 *  error is returned instead of a success.
 *
 *  THE ACTIVITY LEVEL HAS TWO SOURCES, and they are kept apart on purpose:
 *   - the MANUAL activity the person chose (stored in the profile), and
 *   - the level DERIVED from their Apple Health workouts.
 *  The manual choice is always persisted, whatever the derived level says.
 *  The derived level only takes over while the override is on AND the
 *  summary supports a level; otherwise the manual choice stays in charge. */
export type NutritionProfileDraft = Omit<NutritionProfile, "age" | "heightCm" | "weightKg" | "manualCalories"> & {
  manualCalories?: number | string | null;
  age?: number | string | null;
  heightCm?: number | string | null;
  weightKg?: number | string | null;
};

type ProfileListener = (profile: NutritionProfile) => void;

/** The live hook instances in this tab. */
const sameTabListeners = new Set<ProfileListener>();

function notifySameTab(profile: NutritionProfile): void {
  for (const listener of Array.from(sameTabListeners)) listener(profile);
}


export interface NutritionProfileApi {
  /** The stored profile. Absent fields stay absent. */
  profile: NutritionProfile;
  /** True once the stored profile has been read. */
  loaded: boolean;
  /** The last read or write error, or null. */
  error: string | null;
  /** The maintenance suggestion for the current profile, or null when the
   *  profile cannot produce an honest suggestion. */
  targets: NutritionTargets | null;
  /** Coach is on, so the goal's own split carries the Coach protein floor. */
  coachEnabled: boolean;
  /** The activity level the estimate actually uses: the derived one while
   *  the Apple Health override is on and usable, the manual one otherwise. */
  effectiveActivity: ActivityLevel | null;
  /** The activity level the stored Apple Health summary supports, or null. */
  appleHealthActivity: ActivityLevel | null;
  /** Whether the person opted in to the workout activity override. */
  activityOverrideEnabled: boolean;
  /** Persist a new profile. Returns an error message, or null on success. */
  update: (next: NutritionProfileDraft) => string | null;
  /** Go back to the general FDA Daily Values and forget the profile. */
  reset: () => string | null;
}

export function useNutritionProfile(): NutritionProfileApi {
  const [profile, setProfile] = useState<NutritionProfile>(() => loadProfile().profile);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [appleHealthSummary, setAppleHealthSummary] = useState(readStoredAppleHealthWorkoutSummary);
  const [activityOverrideEnabled, setActivityOverrideEnabled] = useState(isAppleHealthActivityOverrideEnabled);

  useEffect(() => {
    const result = loadProfile();
    setProfile(result.profile);
    setError(result.error);
    setLoaded(true);
  }, []);

  useEffect(() => {
    const onSameTab = (next: NutritionProfile) => {
      setProfile(next);
    };
    sameTabListeners.add(onSameTab);

    const onStorage = (event: StorageEvent) => {
      // key === null means the whole storage was cleared.
      if (event.key !== null && event.key !== PROFILE_STORAGE_KEY) return;
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      const result = loadProfile();
      setProfile(result.profile);
      if (result.error) setError(result.error);
    };
    window.addEventListener("storage", onStorage);

    return () => {
      sameTabListeners.delete(onSameTab);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  /** The Apple Health side: the stored summary and the override.
   *
   *  The summary and the override are read on mount and re-read whenever
   *  they change — in this tab (the change event) or in another one (the
   *  `storage` event). */
  useEffect(() => {
    const onChange = () => {
      setAppleHealthSummary(readStoredAppleHealthWorkoutSummary());
      setActivityOverrideEnabled(isAppleHealthActivityOverrideEnabled());
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== APPLE_HEALTH_WORKOUT_SUMMARY_KEY &&
        event.key !== APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY
      ) {
        return;
      }
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      onChange();
    };

    window.addEventListener(APPLE_HEALTH_WORKOUT_SUMMARY_EVENT, onChange);
    window.addEventListener(APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT, onChange);
    window.addEventListener("storage", onStorage);

    onChange();

    return () => {
      window.removeEventListener(APPLE_HEALTH_WORKOUT_SUMMARY_EVENT, onChange);
      window.removeEventListener(APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  /** Persist a new profile. Returns the error message, or null on success.
   *
   *  Only the cleaned data is written: unknown keys and values outside
   *  their bounds never reach storage. Values that are impossible are
   *  rejected before the write, so the form can explain the bounds, and a
   *  failed write leaves every instance untouched.
   *
   *  The activity written here is the MANUAL one. It is stored whatever
   *  the Apple Health override says, so turning the override off always
   *  brings the person's own choice back. */
  const update = useCallback((next: NutritionProfileDraft): string | null => {
    const validation = validateNutritionProfile({
      age: next?.age,
      heightCm: next?.heightCm,
      weightKg: next?.weightKg,
    });
    if (!validation.valid) {
      const message = validation.errors[0].message;
      setError(message);
      return message;
    }

    // A manual calorie goal must be a usable whole number: cleaning would
    // otherwise quietly turn it back into automatic.
    if (next?.calorieMode === "manual" && next.goal !== "track-only" && parseManualCalories(next.manualCalories) == null) {
      setError(manualCaloriesMessage());
      return manualCaloriesMessage();
    }

    const message = saveProfile(next as NutritionProfile);
    if (message) {
      // The write failed: nothing changed and nothing is claimed.
      setError(message);
      return message;
    }

    const clean = cleanProfile(next);
    announceDocumentsChanged(); // a signed-in account claims this edit now, not at the next watcher tick
    setProfile(clean);
    setError(null);
    notifySameTab(clean);
    return null;
  }, []);

  const reset = useCallback((): string | null => {
    const message = clearProfile();
    if (message) {
      setError(message);
      return message;
    }
    announceDocumentsChanged();
    setProfile({});
    setError(null);
    notifySameTab({});
    return null;
  }, []);

  const appleHealthActivity = useMemo(() => deriveActivityFromWorkouts(appleHealthSummary), [appleHealthSummary]);

  /** The level in charge right now: the derived one while the override is on
   *  and the summary supports one, the manual one otherwise. */
  const effectiveActivity = useMemo<ActivityLevel | null>(() => {
    if (activityOverrideEnabled && appleHealthActivity) return appleHealthActivity;
    return profile.activity ?? null;
  }, [activityOverrideEnabled, appleHealthActivity, profile.activity]);

  /** The suggestion follows the level in charge, never the stored one. */
  const coachEnabled = useTrainingOptional()?.coaching ?? false;
  const targets = useMemo(() => {
    const effective = effectiveActivity ?? profile.activity;
    if (effective === profile.activity) return estimateNutritionTargets(profile, { coachEnabled });
    return estimateNutritionTargets({ ...profile, activity: effective }, { coachEnabled });
  }, [profile, effectiveActivity, coachEnabled]);

  return {
    profile,
    loaded,
    error,
    targets,
    coachEnabled,
    effectiveActivity,
    appleHealthActivity,
    activityOverrideEnabled,
    update,
    reset,
  };
}
