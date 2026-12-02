export type MeasuringGuideId = "food-scale" | "measuring-tools";

export type MeasuringGuideAnchor = "help-food-scale" | "help-measuring-tools";

export interface MeasuringGuideStep {
  readonly title: string;
  readonly body: string;
}

export interface MeasuringGuideVideo {
  readonly title: string;
  readonly url: string;
  readonly duration: string;
  readonly source: "YouTube";
}

export interface MeasuringGuide {
  readonly id: MeasuringGuideId;
  readonly anchorId: MeasuringGuideAnchor;
  readonly tabLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly steps: readonly MeasuringGuideStep[];
  readonly video: MeasuringGuideVideo;
}

export const FOOD_SCALE_GUIDE: MeasuringGuide = {
  id: "food-scale",
  anchorId: "help-food-scale",
  tabLabel: "Food scale",
  title: "How to use a food scale",
  subtitle: "Weigh right in your bowl — fast and accurate.",
  steps: [
    {
      title: "Put your bowl on, tap Tare",
      body: "Reset to 0 so you only weigh the food you add.",
    },
    {
      title: "Weigh in g, oz, or ml",
      body: "Mike converts g, oz, lb, ml, tsp, tbsp, and cups automatically.",
    },
    {
      title: "Negative tare for jars",
      body: "Tare the jar, scoop, set it back — the minus weight is your serving.",
    },
    {
      title: "Match raw vs. cooked",
      body: "Pick the raw or cooked listing that matches how you weighed it.",
    },
  ],
  video: {
    title: "How to use a food scale",
    url: "https://www.youtube.com/watch?v=rOK2Y-zvy7U",
    duration: "2 min",
    source: "YouTube",
  },
};

export const MEASURING_TOOLS_GUIDE: MeasuringGuide = {
  id: "measuring-tools",
  anchorId: "help-measuring-tools",
  tabLabel: "Cups & spoons",
  title: "How to use measuring cups and spoons",
  subtitle: "Quick rules when a scale isn’t handy.",
  steps: [
    {
      title: "Spoon and level dry foods",
      body: "Spoon flour or oats into a dry cup and sweep level with a flat edge.",
    },
    {
      title: "Read liquids at eye level",
      body: "Set a clear liquid cup on a flat counter and check the mark at eye level.",
    },
    {
      title: "Pack only when needed",
      body: "Keep most dry foods loose; pack brown sugar or herbs only when called for.",
    },
    {
      title: "Use a scale for dense foods",
      body: "For oils, nut butters, and grains, a scale is more accurate than cups.",
    },
  ],
  video: {
    title: "Dry & liquid cups and spoons",
    url: "https://www.youtube.com/watch?v=rFQAUwMsnNk",
    duration: "2 min",
    source: "YouTube",
  },
};

export const FOOD_SCALE_STEPS = FOOD_SCALE_GUIDE.steps;

export const MEASURING_TOOLS_STEPS = MEASURING_TOOLS_GUIDE.steps;

export const MEASURING_GUIDES: readonly [MeasuringGuide, MeasuringGuide] = [
  FOOD_SCALE_GUIDE,
  MEASURING_TOOLS_GUIDE,
];

export function getMeasuringGuide(id: MeasuringGuideId): MeasuringGuide {
  return id === "measuring-tools" ? MEASURING_TOOLS_GUIDE : FOOD_SCALE_GUIDE;
}

const VOLUME_UNIVERSAL_IDS = new Set([
  "__unit:ml__",
  "__unit:fl_oz__",
  "__unit:tsp__",
  "__unit:tbsp__",
  "__unit:cup__",
]);

const WEIGHT_UNIVERSAL_IDS = new Set([
  "__grams__",
  "__unit:oz__",
  "__unit:lb__",
]);

// Check fluid-ounce variants before any weight-ounce assumptions so "fl oz"
// always maps to Measuring Cups & Spoons.
const VOLUME_UNIT_PATTERNS: readonly RegExp[] = [
  /(?:\b|\d)(?:fl\.?\s*oz|fl_oz|fluid\s*(?:ounces?|oz))(?:\b|$)/i,
  /(?:\b|\d)cups?(?:\b|$)/i,
  /(?:\b|\d)(?:tbsp|tbs|tablespoons?)(?:\b|$)/i,
  /(?:\b|\d)(?:tsp|teaspoons?)(?:\b|$)/i,
  /(?:\b|\d)(?:ml|milliliters?|millilitres?)(?:\b|$)/i,
  /(?:^|[\s\d(/])(?:l|liters?|litres?)(?=$|[\s.,)/])/i,
];

/** Pick the most relevant measuring guide for a Serving Size unit or label. */
export function guideForUnit(unit: string | null | undefined): MeasuringGuide {
  if (!unit) return FOOD_SCALE_GUIDE;
  const trimmed = unit.trim();
  if (!trimmed) return FOOD_SCALE_GUIDE;

  if (VOLUME_UNIVERSAL_IDS.has(trimmed)) return MEASURING_TOOLS_GUIDE;
  if (WEIGHT_UNIVERSAL_IDS.has(trimmed)) return FOOD_SCALE_GUIDE;

  for (const pattern of VOLUME_UNIT_PATTERNS) {
    if (pattern.test(trimmed)) return MEASURING_TOOLS_GUIDE;
  }

  return FOOD_SCALE_GUIDE;
}

const PENDING_HELP_ANCHOR_KEY = "mike:pending-help-anchor";
let pendingHelpAnchorMemory: MeasuringGuideAnchor | null = null;

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function isMeasuringGuideAnchor(
  value: string | null | undefined,
): value is MeasuringGuideAnchor {
  return value === "help-food-scale" || value === "help-measuring-tools";
}

export function setPendingHelpAnchor(anchor: MeasuringGuideAnchor): void {
  const validAnchor = isMeasuringGuideAnchor(anchor) ? anchor : null;
  pendingHelpAnchorMemory = validAnchor;
  const storage = safeSessionStorage();
  if (!storage || !validAnchor) return;
  try {
    storage.setItem(PENDING_HELP_ANCHOR_KEY, validAnchor);
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

export function consumePendingHelpAnchor(): MeasuringGuideAnchor | null {
  const inMemory = pendingHelpAnchorMemory;
  pendingHelpAnchorMemory = null;

  let stored: string | null = null;
  const storage = safeSessionStorage();
  if (storage) {
    try {
      stored = storage.getItem(PENDING_HELP_ANCHOR_KEY);
      storage.removeItem(PENDING_HELP_ANCHOR_KEY);
    } catch {
      stored = null;
    }
  }

  if (inMemory) return inMemory;
  return isMeasuringGuideAnchor(stored) ? stored : null;
}
