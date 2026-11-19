import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PROFILE_STORAGE_KEY,
  cleanProfile,
  clearProfile,
  loadProfile,
  saveProfile,
  type NutritionProfile,
} from "../../lib/nutrientReference";
import {
  estimateNutritionTargets,
  validateNutritionProfile,
  type NutritionTargets,
} from "../../lib/nutritionTargets";

/** The local, opt-in nutrition profile.
 *
 *  It is stored on this device only, under its own key, and never synced.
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
 *  error is returned instead of a success. */
export type NutritionProfileDraft = Omit<NutritionProfile, "age" | "heightCm" | "weightKg"> & {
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
  /** Persist a new profile. Returns an error message, or null on success. */
  update: (next: NutritionProfileDraft) => string | null;
  /** Go back to the general FDA Daily Values and forget the profile. */
  reset: () => string | null;
}

export function useNutritionProfile(): NutritionProfileApi {
  const [profile, setProfile] = useState<NutritionProfile>({});
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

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

  /** Persist a new profile. Returns the error message, or null on success.
   *
   *  Only the cleaned data is written: unknown keys and values outside
   *  their bounds never reach storage. Values that are impossible are
   *  rejected before the write, so the form can explain the bounds, and a
   *  failed write leaves every instance untouched. */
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

    const message = saveProfile(next as NutritionProfile);
    if (message) {
      // The write failed: nothing changed and nothing is claimed.
      setError(message);
      return message;
    }

    const clean = cleanProfile(next);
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
    setProfile({});
    setError(null);
    notifySameTab({});
    return null;
  }, []);

  const targets = useMemo(() => estimateNutritionTargets(profile), [profile]);

  return { profile, loaded, error, targets, update, reset };
}
