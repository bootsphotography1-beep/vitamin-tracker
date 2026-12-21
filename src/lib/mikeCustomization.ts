import { t } from "../i18n";

export type MikeThemeId =
  | "classic"
  | "ember"
  | "tide"
  | "harvest"
  | "sage";

export interface MikeTheme {
  id: MikeThemeId;
  label: string;
  /** Left body tone. */
  bodyLeft: string;
  /** Right body tone. */
  bodyRight: string;
  /** Darker sprout leaf. */
  sproutDark: string;
  /** Lighter sprout leaf. */
  sproutLight: string;
  /** Accent used for the selected ring, the stem and the small details. */
  accent: string;
  /** Pill tint in light mode. */
  pillTintLight: string;
  /** Pill tint in dark mode. */
  pillTintDark: string;
}

/** Every theme. All of them are free; there is no economy behind them. */
export const MIKE_THEMES: readonly MikeTheme[] = [
  {
    id: "classic",
    get label() { return t("Classic"); },
    bodyLeft: "#31DEB6",
    bodyRight: "#AFF36A",
    sproutDark: "#38A95B",
    sproutLight: "#69C94B",
    accent: "#14805A",
    pillTintLight: "#EAF8F1",
    pillTintDark: "#122820",
  },
  {
    id: "ember",
    get label() { return t("Ember"); },
    bodyLeft: "#E85D4A",
    bodyRight: "#FF9A76",
    sproutDark: "#1E7F54",
    sproutLight: "#5AC47A",
    accent: "#D94632",
    pillTintLight: "#FDF0ED",
    pillTintDark: "#2B1815",
  },
  {
    id: "tide",
    get label() { return t("Tide"); },
    bodyLeft: "#0E7C86",
    bodyRight: "#4DD0E1",
    sproutDark: "#1A7D62",
    sproutLight: "#5ED4AA",
    accent: "#0E7C86",
    pillTintLight: "#EAF6F7",
    pillTintDark: "#112529",
  },
  {
    id: "harvest",
    get label() { return t("Harvest"); },
    bodyLeft: "#D98A1C",
    bodyRight: "#F7C45F",
    sproutDark: "#2E804E",
    sproutLight: "#6CC46A",
    accent: "#B86D0B",
    pillTintLight: "#FBF4E6",
    pillTintDark: "#282112",
  },
  {
    id: "sage",
    get label() { return t("Sage"); },
    bodyLeft: "#14805A",
    bodyRight: "#7ED9A4",
    sproutDark: "#196144",
    sproutLight: "#4FB87F",
    accent: "#14805A",
    pillTintLight: "#ECF7F1",
    pillTintDark: "#12241C",
  },
];

export const MIKE_THEME_IDS: readonly MikeThemeId[] = MIKE_THEMES.map((theme) => theme.id);

/** Look up one theme. Never throws: an unknown id falls back to Classic. */
export function findMikeTheme(id: string | null | undefined): MikeTheme {
  const found = MIKE_THEMES.find((theme) => theme.id === id);
  return found ?? MIKE_THEMES[0];
}

/** Narrow anything read from storage to a known theme id. */
export function sanitizeMikeThemeId(raw: unknown): MikeThemeId {
  return typeof raw === "string" && (MIKE_THEME_IDS as readonly string[]).includes(raw)
    ? (raw as MikeThemeId)
    : "classic";
}

/** Mike's look. Only the colourway is kept. */
export interface MikeAppearance {
  themeId: MikeThemeId;
}

export const DEFAULT_MIKE_APPEARANCE: MikeAppearance = {
  themeId: "classic",
};

export const MIKE_CUSTOMIZATION_STORAGE_KEY = "mike:customization:v1";

export interface MikeCustomizationState {
  version: 1;
  appearance: MikeAppearance;
  onboardingCustomized: boolean;
  journeySeen: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/**
 * Narrow anything read from storage to the current shape. Fields from the
 * retired gem economy and wardrobe (gems, unlockedIds, awardedReceipts,
 * outfitId, glassesId, accessoryId, and any theme that was only unlockable
 * with gems) are ignored here, so an old payload loads cleanly and the next
 * save drops them.
 */
export function sanitizeState(value: unknown): MikeCustomizationState {
  const possible = record(value);
  const stored = possible.version === 1 ? possible : {};
  const appearance = record(stored.appearance);
  return {
    version: 1,
    appearance: {
      themeId: sanitizeMikeThemeId(appearance.themeId),
    },
    onboardingCustomized: stored.onboardingCustomized === true,
    journeySeen: stored.journeySeen === true,
  };
}

export function loadState(): MikeCustomizationState {
  try {
    return sanitizeState(JSON.parse(localStorage.getItem(MIKE_CUSTOMIZATION_STORAGE_KEY) ?? "null"));
  } catch {
    return sanitizeState(null);
  }
}

export function saveState(state: MikeCustomizationState): void {
  try {
    localStorage.setItem(MIKE_CUSTOMIZATION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Keep the live state usable if this device cannot persist it.
  }
}

export function applyMikeThemeToDocument(themeId: MikeThemeId | null): void {
  if (typeof document === "undefined") return;
  if (themeId) document.documentElement.dataset.mikeTheme = sanitizeMikeThemeId(themeId);
  else delete document.documentElement.dataset.mikeTheme;
}

export function applyStoredMikeTheme(): MikeThemeId | null {
  if (typeof document === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(MIKE_CUSTOMIZATION_STORAGE_KEY) ?? "null");
    if (parsed?.version === 1 && parsed?.onboardingCustomized === true) {
      const themeId = sanitizeMikeThemeId(parsed.appearance?.themeId);
      applyMikeThemeToDocument(themeId);
      return themeId;
    }
  } catch { /* Storage may be unavailable or malformed. */ }
  applyMikeThemeToDocument(null);
  return null;
}
