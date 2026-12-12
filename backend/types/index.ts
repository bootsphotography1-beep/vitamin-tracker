// Backend domain contracts mirroring src/data/* and src/lib/* (read-only frontend types).
// These are the canonical server-side types; frontend must not import them directly.

export type NutrientId =
  | "energy" | "protein" | "fiber" | "calcium" | "iron"
  | "magnesium" | "vitaminC" | "vitaminD" | "vitaminB12" | "folateDfe";

export type Unit = "kcal" | "g" | "mg" | "mcg" | "mcg DFE";

export interface NutrientDef {
  id: NutrientId;
  label: string;
  unit: Unit;
  dailyValue: number | null;
  category: "highlighted" | "vitamins" | "minerals";
}

export type MealSlot = "breakfast" | "lunch" | "dinner" | "snacks";
export type DietPattern = "none" | "vegetarian" | "vegan";
export type ExclusionTag =
  | "dairy" | "eggs" | "fish" | "peanuts" | "treeNuts" | "gluten" | "meat";
export type FoodSource = "usda" | "label";

export interface Serving { label: string; grams: number; }

export interface FoodSnapshot {
  id: string;            // external id e.g. 'usda-173904' or 'custom-<uuid>'
  name: string;
  qualifier?: string;
  source: FoodSource;
  fdcId?: number;
  catalogueVersion?: string;
  per100g: Partial<Record<NutrientId, number | null>>;
  servings: Serving[];
  tags?: ExclusionTag[];
}

export interface DiaryEntrySnapshot {
  clientEntryId: string;
  food: FoodSnapshot;    // immutable copy at log time
  grams: number;
  meal: MealSlot;
  localDate: string;     // YYYY-MM-DD
  timezone: string;      // IANA
  addedAt: string;       // ISO
}

export interface IdempotencyResult<T> {
  created: boolean;
  value: T;
}

export interface EditConflict {
  code: "VERSION_CONFLICT";
  currentVersion: number;
  suppliedVersion: number;
}

// Recommendation response contract (see docs/backend/recommendation-contract.md)
export interface RecommendationResponse {
  algorithmVersion: string;
  inputRevision: string;     // hash of day totals + preferences
  sourceVersion: string;      // catalogue version used
  referenceBasis: "FDA_DAILY_VALUES_ADULTS_4_PLUS"; // general reference only
  rationale: string;
  additions: Array<{
    focusNutrient: NutrientId;
    foodId: string;
    grams: number;
    servingLabel: string;
    contribution: number;
    contributionPct: number;
    daySum: number | null;
  }>;
  swaps: Array<{
    focusNutrients: NutrientId[];
    fromFoodId: string;
    toFoodId: string;
    grams: number;
    title: string;
    rationale: string;
  }>;
  coverage: {
    nutrientsKnown: NutrientId[];
    nutrientsUnknown: NutrientId[];
    entriesComplete: boolean;
  };
}

export interface SupplementEducationSource {
  // Kept SEPARATE from the food-dose recommender.
  source: "nih-ods" | "other";
  url: string;
  lastReviewed: string;
}

// ============================================================================
// Meal reminders (v5 scaffold) — ADDITIVE. Nothing above this line changed.
//
// These are the canonical server-side reminder contracts named in
// docs/backend/meal-reminder-system-plan.md §8.2. Consumers:
//   backend/reminders/*.ts  (planner, outbox, validation, education registry)
//   backend/types/index.ts  (this file)
// The frontend planner mirrors them; it does not import them directly.
// ============================================================================

export type ReminderRole = "breakfast" | "lunch" | "dinner" | "snacks";

export interface ReminderMeal {
  id: string;
  scheduleId: string;
  /** User-authored meal name. NEVER placed in a transport payload. */
  name: string;
  /** A label the user chose. Bloom never infers a role from the clock. */
  role?: ReminderRole;
  /** Local wall-clock time "HH:mm" (24h) in the schedule's timezone. */
  localTime: string;
  /**
   * 0 = the same local day as the plan day, 1 = the next local day.
   * Always explicit; never inferred from the clock order of the meals.
   */
  dayOffset: 0 | 1;
  sortOrder: number;
  enabled: boolean;
}

export interface ReminderSchedule {
  id: string;
  ownerId: string;
  /** IANA timezone id. The device timezone is never substituted for it. */
  timezone: string;
  /** Local wall-clock "HH:mm". Bedtime constrains notifications, never nutrients. */
  bedtimeLocalTime?: string;
  /** Quiet window in local wall-clock time; may cross midnight. */
  quietStart?: string;
  quietEnd?: string;
  /** Incremented on every edit. A mismatch invalidates outstanding plans. */
  revision: number;
  meals: ReminderMeal[];
  createdAt: string;
  updatedAt: string;
}

export interface ReminderPreference {
  /** Minutes before the meal time. Owner-approved default: 60. */
  leadMinutes: number;
  /** Opportunities per meal occurrence. Owner-approved default: 1. */
  perMealCap: number;
  /** Opportunities per local day. Owner-approved default: 3. */
  dailyCap: number;
  /** Snoozes per occurrence. Owner-approved default: 1. */
  maxSnoozes: number;
  /** Snooze length in minutes. Owner-approved default: 15. */
  snoozeMinutes: number;
  /** Minimum spacing between two deliveries, in minutes. */
  minSpacingMinutes: number;
  /** Transport ids the user allows. Empty means "no transport armed". */
  allowedTransports: string[];
}

export type TransportCapability =
  | "unavailable"
  | "permission_required"
  | "permission_denied"
  | "preview_only"
  | "configured";

export type PermissionState =
  | "unsupported"
  | "off"
  | "pending"
  | "granted"
  | "granted_provisional"
  | "denied"
  | "revoked"
  | "preview_only";

/**
 * The transport payload allowlist. EXACTLY these four fields leave the device.
 * No food name, no nutrient, no portion, no meal name, no time-of-day label,
 * no health term. The copy is constant for every meal and every user.
 */
export interface PrivateNotificationPayload {
  title: "Mike";
  body: "Time to log a meal. Open Mike when you're ready.";
  /** Opaque, stable identifier. Carries no information about the meal. */
  opportunityId: string;
  /** In-app route carrying only the opaque id. */
  deepLink: string;
}

export type MealOpportunityStage = "first_meal" | "mid_day" | "last_meal" | "final_meal";

export interface MealOpportunity {
  /** Opaque, stable per (owner, localDate, occurrence). */
  opportunityId: string;
  occurrence: {
    mealId: string;
    name: string;
    role?: ReminderRole;
    localDate: string;
    localTime: string;
    dayOffset: 0 | 1;
    plannedUtc: string;
  };
  stage: MealOpportunityStage;
  focus: {
    nutrientId: NutrientId;
    /** Known value for the chosen serving. `null` when the source does not report it. */
    contribution: number | null;
    unit: Unit;
    /** Percentage of the GENERAL FDA Daily Value. Never a personal target. */
    contributionPct: number | null;
    /** Known day sum, or `null` when the day's coverage is incomplete. */
    daySum: number | null;
    complete: boolean;
  };
  suggestion: {
    foodId: string;
    name: string;
    qualifier?: string;
    servingLabel: string;
    grams: number;
    fdcId?: number;
    catalogueVersion: string;
  };
  education: Array<{
    entryKey: string;
    title: string;
    body: string;
    sourceUrl: string;
    sourceRevision: string;
    reviewStatus: "draft" | "clinical_pending" | "approved" | "blocked";
  }>;
  provenance: {
    algorithmVersion: string;
    inputRevision: string;
    catalogueVersion: string;
    educationRegistryVersion: string;
    timingRegistryVersion: string;
    referenceBasis: "FDA_DAILY_VALUES_ADULTS_4_PLUS";
  };
}

export interface MealPlan {
  ownerId: string;
  localDate: string;
  planVersion: string;
  algorithmVersion: string;
  inputRevision: string;
  scheduleRevision: number;
  catalogueVersion: string;
  educationRegistryVersion: string;
  timingRegistryVersion: string;
  opportunities: MealOpportunity[];
  /** Opportunities that were planned but not delivered, with the reason. */
  suppressed: Array<{ opportunityId: string; reason: string }>;
  payloadHash: string;
  createdAt: string;
}