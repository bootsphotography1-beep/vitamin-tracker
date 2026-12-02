import {
  findMikeTheme,
  sanitizeMikeThemeId,
  type MikeTheme,
  type MikeThemeId,
} from "../../lib/mikeCustomization";

/**
 * The provider-less fallback for Mike's customization state.
 *
 * The onboarding surfaces can be rendered on their own (an isolated unit
 * test, a preview, a screen that is mounted before the provider is). In
 * that case there is no context to read, so the state is read straight from
 * the same versioned local-storage key the provider uses — one key, one
 * shape, no second source of truth.
 *
 * Writes preserve every other key stored beside it, so any unknown field
 * already in the payload is never dropped by an onboarding write.
 */

const STORAGE_KEY = "mike:customization:v1";
const STORAGE_VERSION = 1;

export interface CustomizationSnapshot {
  /** Mike's theme id right now. */
  themeId: MikeThemeId;
  /** True once the person has picked Mike's look in onboarding. */
  onboardingCustomized: boolean;
  /** True once the journey moment has been seen. */
  journeySeen: boolean;
}

function readStored(): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed == null || typeof parsed !== "object") return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeStored(next: Record<string, unknown>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, version: STORAGE_VERSION }));
  } catch {
    // A failed write changes nothing and is never claimed as a success.
  }
}

/** Read the stored snapshot. Never throws. */
export function readCustomizationSnapshot(): CustomizationSnapshot {
  const stored = readStored();
  const appearance =
    stored.appearance != null && typeof stored.appearance === "object"
      ? (stored.appearance as { themeId?: unknown })
      : {};
  return {
    themeId: sanitizeMikeThemeId(appearance.themeId),
    onboardingCustomized: stored.onboardingCustomized === true,
    journeySeen: stored.journeySeen === true,
  };
}

/** Mike's theme, by id, with the classic look as the safe fallback. */
export function themeById(id: string | null | undefined): MikeTheme {
  return findMikeTheme(id);
}

/** Persist the onboarding theme choice and mark onboarding customized. */
export function writeOnboardingCustomization(themeId: MikeThemeId): CustomizationSnapshot {
  const stored = readStored();
  const appearance =
    stored.appearance != null && typeof stored.appearance === "object"
      ? { ...(stored.appearance as Record<string, unknown>) }
      : {};
  writeStored({
    ...stored,
    appearance: { ...appearance, themeId: sanitizeMikeThemeId(themeId) },
    onboardingCustomized: true,
  });
  return readCustomizationSnapshot();
}

/** Remember that the journey moment has been seen (it never repeats). */
export function writeJourneySeen(): CustomizationSnapshot {
  const stored = readStored();
  writeStored({ ...stored, journeySeen: true });
  return readCustomizationSnapshot();
}
