import { isValidKey } from "./dates";
import type { MealSlot } from "./nutrition";

export type MikeThemeId =
  | "classic"
  | "ember"
  | "tide"
  | "harvest"
  | "sage"
  | "citrus"
  | "terracotta"
  | "slate";

export type MikeGlassesId = "round" | "square" | "shades" | "gold-rim";

export type MikeAccessoryId = "sprout" | "headband" | "chef-hat" | "golden-leaf";
export type MikeOutfitId = "none" | "apron" | "scarf" | "hoodie" | "jersey" | "overalls";

export interface MikeTheme {
  id: MikeThemeId;
  label: string;
  /** Gems needed to unlock it. 0 = free starter theme. */
  cost: number;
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

/** Every theme, free starters first. */
export const MIKE_THEMES: readonly MikeTheme[] = [
  {
    id: "classic",
    label: "Classic",
    cost: 0,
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
    label: "Ember",
    cost: 0,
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
    label: "Tide",
    cost: 0,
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
    label: "Harvest",
    cost: 0,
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
    label: "Sage",
    cost: 0,
    bodyLeft: "#14805A",
    bodyRight: "#7ED9A4",
    sproutDark: "#196144",
    sproutLight: "#4FB87F",
    accent: "#14805A",
    pillTintLight: "#ECF7F1",
    pillTintDark: "#12241C",
  },
  {
    id: "citrus",
    label: "Citrus Sun",
    cost: 60,
    bodyLeft: "#EB6F30",
    bodyRight: "#F7D154",
    sproutDark: "#2E804E",
    sproutLight: "#6CC46A",
    accent: "#C95B1C",
    pillTintLight: "#FBF4E6",
    pillTintDark: "#2B1815",
  },
  {
    id: "terracotta",
    label: "Terracotta",
    cost: 80,
    bodyLeft: "#C85A3B",
    bodyRight: "#EBB28A",
    sproutDark: "#2E804E",
    sproutLight: "#6CC46A",
    accent: "#A8452A",
    pillTintLight: "#FDF0ED",
    pillTintDark: "#2B1815",
  },
  {
    id: "slate",
    label: "Midnight Ink",
    cost: 100,
    bodyLeft: "#2B4659",
    bodyRight: "#5BB8B0",
    sproutDark: "#1A7D62",
    sproutLight: "#5ED4AA",
    accent: "#2B4659",
    pillTintLight: "#EAF6F7",
    pillTintDark: "#112529",
  },
];

/** The free themes — the ones onboarding offers before any gems exist. */
export const MIKE_STARTER_THEMES: readonly MikeTheme[] = MIKE_THEMES.filter((theme) => theme.cost === 0);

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

/** Mike's complete look: his colourway, his frames and what he wears. */
export interface MikeAppearance {
  themeId: MikeThemeId;
  outfitId: MikeOutfitId;
  glassesId: MikeGlassesId;
  accessoryId: MikeAccessoryId;
}

export const DEFAULT_MIKE_APPEARANCE: MikeAppearance = {
  themeId: "classic",
  outfitId: "none",
  glassesId: "round",
  accessoryId: "sprout",
};

const MIKE_GLASSES = [
  { id: "round", label: "Classic Round", cost: 0 },
  { id: "square", label: "Studio Square", cost: 45 },
  { id: "shades", label: "Sun Shades", cost: 70 },
  { id: "gold-rim", label: "Warm Brass", cost: 90 },
] as const;

const MIKE_ACCESSORIES = [
  { id: "sprout", label: "Classic Sprout", cost: 0 },
  { id: "headband", label: "Track Headband", cost: 50 },
  { id: "chef-hat", label: "Chef Toque", cost: 65 },
  { id: "golden-leaf", label: "Golden Sprout", cost: 120 },
] as const;

export const MIKE_OUTFITS = [
  { id: "none", label: "Classic Bare", cost: 0 },
  { id: "apron", label: "Chef Apron", cost: 55 },
  { id: "scarf", label: "Cozy Scarf", cost: 60 },
  { id: "hoodie", label: "Cozy Hoodie", cost: 75 },
  { id: "jersey", label: "Track Jersey", cost: 85 },
  { id: "overalls", label: "Farmer Overalls", cost: 110 },
] as const;

export { MIKE_GLASSES, MIKE_ACCESSORIES };

export const MIKE_CUSTOMIZATION_STORAGE_KEY = "mike:customization:v1";

export interface MikeCustomizationState {
  version: 1;
  appearance: MikeAppearance;
  gems: number;
  unlockedIds: string[];
  awardedReceipts: string[];
  onboardingCustomized: boolean;
  journeySeen: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function weeklyPlanGoalReceipt(weekStartKey: string): string | null {
  if (!isValidKey(weekStartKey) || new Date(`${weekStartKey}T12:00:00`).getDay() !== 1) return null;
  return `goal:weekly-plan:${weekStartKey}`;
}

function isReceipt(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (["goal:first-meal", "goal:streak-3", "goal:streak-7"].includes(value)) return true;
  const match = /^goal:(weekly-plan|full-day|protein-target):(\d{4}-\d{2}-\d{2})$/.exec(value);
  if (!match) return false;
  return match[1] === "weekly-plan" ? weeklyPlanGoalReceipt(match[2]) !== null : isValidKey(match[2]);
}

export function sanitizeState(value: unknown): MikeCustomizationState {
  const possible = record(value);
  const stored = possible.version === 1 ? possible : {};
  const appearance = record(stored.appearance);
  const cosmetics = [...MIKE_THEMES, ...MIKE_GLASSES, ...MIKE_ACCESSORIES, ...MIKE_OUTFITS];
  const unlockedIds = Array.isArray(stored.unlockedIds)
    ? [...new Set(stored.unlockedIds.filter((id): id is string => cosmetics.some((item) => item.id === id && item.cost > 0)))]
    : [];
  const allowed = <Id extends string>(items: readonly { id: Id; cost: number }[], id: unknown) =>
    items.find((item) => item.id === id && (item.cost === 0 || unlockedIds.includes(item.id)))?.id;

  return {
    version: 1,
    appearance: {
      themeId: allowed(MIKE_THEMES, appearance.themeId) ?? DEFAULT_MIKE_APPEARANCE.themeId,
      outfitId: allowed(MIKE_OUTFITS, appearance.outfitId) ?? DEFAULT_MIKE_APPEARANCE.outfitId,
      glassesId: allowed(MIKE_GLASSES, appearance.glassesId) ?? DEFAULT_MIKE_APPEARANCE.glassesId,
      accessoryId: allowed(MIKE_ACCESSORIES, appearance.accessoryId) ?? DEFAULT_MIKE_APPEARANCE.accessoryId,
    },
    gems: Number.isSafeInteger(stored.gems) && Number(stored.gems) >= 0 ? Number(stored.gems) : 0,
    unlockedIds,
    awardedReceipts: Array.isArray(stored.awardedReceipts) ? [...new Set(stored.awardedReceipts.filter(isReceipt))] : [],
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

export function setMikeCosmetic(state: MikeCustomizationState, id: string, unlock = false): MikeCustomizationState {
  const theme = MIKE_THEMES.find((item) => item.id === id);
  const glasses = MIKE_GLASSES.find((item) => item.id === id);
  const accessory = MIKE_ACCESSORIES.find((item) => item.id === id);
  const outfit = MIKE_OUTFITS.find((item) => item.id === id);
  const cosmetic = theme ?? glasses ?? accessory ?? outfit;
  if (!cosmetic) return state;
  const locked = cosmetic.cost > 0 && !state.unlockedIds.includes(id);
  if (unlock ? !locked || state.gems < cosmetic.cost : locked) return state;
  return {
    ...state,
    gems: state.gems - (locked ? cosmetic.cost : 0),
    unlockedIds: locked ? [...state.unlockedIds, id] : state.unlockedIds,
    appearance: {
      themeId: theme?.id ?? state.appearance.themeId,
      outfitId: outfit?.id ?? state.appearance.outfitId,
      glassesId: glasses?.id ?? state.appearance.glassesId,
      accessoryId: accessory?.id ?? state.appearance.accessoryId,
    },
    onboardingCustomized: theme ? true : state.onboardingCustomized,
  };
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

export interface EvaluateGoalsInput {
  diary: readonly { id: string; date?: string; dateKey?: string; meal: MealSlot; protein?: number }[];
  targets?: { protein?: number | null } | null;
  todayKey: string;
  currentDayStreak?: number;
  weekStartKey?: string;
  awardedReceipts?: readonly string[];
  totals?: { protein?: { sum: number | null; complete: boolean } };
  weeklyPlanGeneratedWeeks?: readonly string[];
}

export function getMikeGoals(input: EvaluateGoalsInput) {
  const real = input.diary.filter((entry) => !entry.id.startsWith("demo-"));
  const meals = new Set(real.filter((entry) => (entry.date ?? entry.dateKey) === input.todayKey).map((entry) => entry.meal));
  const proteinTarget = input.targets?.protein;
  const protein = input.totals?.protein;
  const proteinRequired = proteinTarget != null && Number.isFinite(proteinTarget) && proteinTarget > 0 ? proteinTarget * 0.9 : null;
  const proteinProgress = protein?.complete && Number.isFinite(protein.sum) ? protein.sum : null;
  const weekReceipt = input.weekStartKey ? weeklyPlanGoalReceipt(input.weekStartKey) : null;
  const rows = [
    { id: "first-meal", title: "Log your first meal", receipt: "goal:first-meal", gems: 25, current: Number(real.length > 0), required: 1, unit: "meals" },
    { id: "full-day", title: "Log Breakfast, Lunch & Dinner today", receipt: `goal:full-day:${input.todayKey}`, gems: 20, current: (["breakfast", "lunch", "dinner"] as const).filter((meal) => meals.has(meal)).length, required: 3, unit: "meals" },
    { id: "protein-target", title: "Hit 90% of today’s protein target", receipt: `goal:protein-target:${input.todayKey}`, gems: 20, current: proteinProgress, required: proteinRequired, unit: "g" },
    { id: "streak-3", title: "Build a 3-day logging streak", receipt: "goal:streak-3", gems: 40, current: input.currentDayStreak ?? 0, required: 3, unit: "days" },
    { id: "streak-7", title: "Build a 7-day logging streak", receipt: "goal:streak-7", gems: 100, current: input.currentDayStreak ?? 0, required: 7, unit: "days" },
    { id: "weekly-plan", title: "Generate a weekly meal plan", receipt: weekReceipt, gems: 20, current: Number(Boolean(input.weekStartKey && input.weeklyPlanGeneratedWeeks?.includes(input.weekStartKey))), required: 1, unit: "weeks" },
  ];
  const earned = new Set(input.awardedReceipts);
  return rows.map((goal) => ({
    ...goal,
    earned: goal.receipt !== null && earned.has(goal.receipt),
    complete: goal.current !== null && goal.required !== null && goal.current >= goal.required,
  }));
}

export function evaluateMikeGoals(input: EvaluateGoalsInput) {
  const awards = getMikeGoals(input).flatMap(({ title, receipt, gems, complete, earned }) =>
    complete && !earned && isReceipt(receipt) ? [{ title, receipt, gems }] : [],
  );
  return {
    awards,
    newReceipts: awards.map(({ receipt }) => receipt),
    gemsDelta: awards.reduce((sum, { gems }) => sum + gems, 0),
  };
}
