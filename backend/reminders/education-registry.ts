// The education registry — READ-ONLY, source-versioned prototype.
//
// THE FIVE ENTRIES BELOW ARE THE FIVE FINAL SOURCE-LINKED CARDS FROM THE v5
// HANDOFF (docs/design/v5/contexts/light-timing.md, dark-timing.md). They
// are general education. They carry no supplement, dose, brand or benefit
// claim, and they are not personalised.
//
// ── REVIEW STATUS IS DELIBERATELY `clinical_pending` ────────────────────────
// Clinical/dietitian review has NOT happened (docs/research/
// meal-reminders-and-supplement-timing.md §7.4). Every entry therefore ships
// with `reviewStatus: "clinical_pending"`.
//
// ── THERE IS NO AUTO-PROMOTION MECHANISM ─────────────────────────────────────
// `selectRenderableEntries` is the ONLY way an entry reaches a caller, and in
// a live/production mode it returns `approved` entries ONLY. Since no entry
// is approved, a live build renders nothing. The one and only promotion path
// is the audited database function
// `public.promote_education_entry(...)`, which refuses to run without a named
// reviewer and an evidence reference, and which writes an audit_log row.
// There is no script, no seed, no cron job and no code path that moves a
// `clinical_pending` entry to `approved` on its own.
//
// ── NO PUBLISHED SEEDING ─────────────────────────────────────────────────────
// These entries are NOT inserted into the database by any migration or seed.
// The database tables exist (`education_entries`, `timing_constraints`) with a
// review-status model, but nothing is published into them, so no
// clinically-unapproved claim is exposed as if it were approved.

export type EvidenceStrength = "Supported" | "Limited" | "Insufficient" | "No evidence located";
export type ReviewStatus = "draft" | "clinical_pending" | "approved" | "blocked";

export interface EducationEntry {
  entryKey: string;
  topic: "meal_rhythm" | "food_pairing" | "nutrient_education" | "supplement_boundary" | "evidence_limit";
  nutrientId?: string;
  title: string;
  body: string;
  sourceUrl: string;
  /** The source's own publication/revision date. */
  sourceRevision: string;
  evidenceStrength: EvidenceStrength;
  reviewStatus: ReviewStatus;
  reviewedBy?: string;
  reviewedAt?: string;
}

export const EDUCATION_REGISTRY_VERSION = "bloom-education-2026-11-16-v1";
export const TIMING_REGISTRY_VERSION = "bloom-timing-2026-11-16-v1";

export const EDUCATION_ENTRIES: readonly EducationEntry[] = Object.freeze([
  {
    entryKey: "bedtime_large_meal_caffeine",
    topic: "meal_rhythm",
    title: "Leave room for rest",
    body:
      "Caffeine can affect sleep for up to 8 hours. Avoid large meals close to bedtime; a light snack is fine.",
    sourceUrl: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
    sourceRevision: "2022-03-24",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    entryKey: "vitamin_d_with_dietary_fat",
    topic: "food_pairing",
    nutrientId: "vitaminD",
    title: "Vitamin D & dietary fat",
    body:
      "Dietary fat improves vitamin D absorption; some is absorbed without it. This is general information, not a reason to start a supplement.",
    sourceUrl: "https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/",
    sourceRevision: "2025-06-27",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    entryKey: "vitamin_c_with_plant_iron",
    topic: "food_pairing",
    nutrientId: "iron",
    title: "Vitamin C with plant iron",
    body:
      "Vitamin C helps your body absorb iron from plant foods. An orange alongside cooked lentils is one example.",
    sourceUrl: "https://ods.od.nih.gov/factsheets/Iron-Consumer/",
    sourceRevision: "2023-08-17",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    entryKey: "supplement_timing_is_a_clinician_question",
    topic: "supplement_boundary",
    title: "Follow your own care plan",
    body:
      "A food log cannot tell us a supplement dose or best clock time. Ask your clinician or pharmacist about timing and medicine interactions.",
    sourceUrl: "https://ods.od.nih.gov/HealthInformation/ODS_Frequently_Asked_Questions.aspx",
    sourceRevision: "index page, no single revision date",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    entryKey: "magnesium_and_sleep_evidence_limit",
    topic: "evidence_limit",
    nutrientId: "magnesium",
    title: "What about magnesium and sleep?",
    body:
      "Research is limited and reviews disagree. Mike does not recommend magnesium to improve sleep.",
    sourceUrl: "https://www.nccih.nih.gov/health/in-the-news-magnesium-supplements-for-sleep-disorders",
    sourceRevision: "2024-01",
    evidenceStrength: "Insufficient",
    reviewStatus: "clinical_pending",
  },
]);

export type TimingConstraintKind =
  | "caffeine_window"
  | "large_meal_window"
  | "light_exposure"
  | "caffeine_window_shift";

export interface TimingConstraint {
  constraintId: string;
  kind: TimingConstraintKind;
  scope: "meal_relative" | "day_relative";
  params: Record<string, number | string>;
  sourceUrl: string;
  sourceRevision: string;
  evidenceStrength: "Supported" | "Limited";
  reviewStatus: ReviewStatus;
  reviewedBy?: string;
  reviewedAt?: string;
}

/**
 * Behavioural constraints only. There is deliberately NO `nutrient_timing`
 * kind: adding one would be the mechanism by which an unsupported "take D at
 * lunch" instruction could enter the system. The schema enforces the same
 * restriction (check constraint on timing_constraints.kind).
 */
export const TIMING_CONSTRAINTS: readonly TimingConstraint[] = Object.freeze<TimingConstraint[]>([
  {
    constraintId: "avoid_large_meal_near_bed",
    kind: "large_meal_window",
    scope: "day_relative",
    params: { hoursBeforeBed: 3 },
    sourceUrl: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
    sourceRevision: "2022-03-24",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    constraintId: "caffeine_effect_window",
    kind: "caffeine_window",
    scope: "day_relative",
    params: { hoursBeforeBed: 8 },
    sourceUrl: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
    sourceRevision: "2022-03-24",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    constraintId: "limit_caffeine_early_in_shift",
    kind: "caffeine_window_shift",
    scope: "meal_relative",
    params: { window: "first_part_of_shift" },
    sourceUrl: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
    sourceRevision: "2022-03-24",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
  {
    constraintId: "dim_light_before_bed",
    kind: "light_exposure",
    scope: "day_relative",
    params: { hoursBeforeBed: 1 },
    sourceUrl: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
    sourceRevision: "2022-03-24",
    evidenceStrength: "Supported",
    reviewStatus: "clinical_pending",
  },
]);

export type RegistryMode = "preview" | "live";

export interface RenderableEducationEntry extends EducationEntry {
  /** True when the entry has not passed clinical review. */
  pendingReview: boolean;
}

/**
 * The ONLY way an entry reaches a caller.
 *
 * • `live` — only `approved` entries. Nothing is approved, so a live build
 *   renders no education content. A pending claim is never silently promoted.
 * • `preview` — `approved` entries plus `clinical_pending` ones, each flagged
 *   with `pendingReview: true` so the UI can label it honestly.
 */
export function selectRenderableEntries(
  entries: readonly EducationEntry[],
  mode: RegistryMode,
): RenderableEducationEntry[] {
  const allowed = mode === "live" ? ["approved"] : ["approved", "clinical_pending"];
  return entries
    .filter((entry) => allowed.includes(entry.reviewStatus))
    .map((entry) => ({ ...entry, pendingReview: entry.reviewStatus !== "approved" }));
}

export function selectRenderableTimingConstraints(
  constraints: readonly TimingConstraint[],
  mode: RegistryMode,
): TimingConstraint[] {
  const allowed = mode === "live" ? ["approved"] : ["approved", "clinical_pending"];
  return constraints.filter((constraint) => allowed.includes(constraint.reviewStatus));
}

/**
 * Wording that must never appear in a user-facing string.
 * Enforced over the registry entries and over generated plan payloads.
 *
 * NOTE: the nutrient→sleep prohibition is NOT a pattern in this list, because
 * the magnesium entry legitimately names sleep in order to state that the
 * evidence is insufficient. That prohibition is a REVIEW rule (an entry that
 * makes a nutrient→sleep BENEFIT claim is not admitted at all), and it is
 * enforced by the human review workflow, not by string matching.
 */
export const PROHIBITED_WORDING: readonly { pattern: RegExp; label: string }[] = Object.freeze([
  { pattern: /\bdeficien(t|cy)\b/i, label: "deficiency framing" },
  { pattern: /\blow in\b/i, label: "deficiency framing" },
  { pattern: /\bshort of\b/i, label: "deficiency framing" },
  { pattern: /\bat risk of deficiency\b/i, label: "deficiency framing" },
  { pattern: /\bcatch up\b/i, label: "catch-up framing" },
  { pattern: /\bmake up for\b/i, label: "catch-up framing" },
  { pattern: /\byou(?:'re| are) missing\b/i, label: "catch-up framing" },
  { pattern: /\ballergen[- ]free\b/i, label: "allergen claim" },
  { pattern: /\bsafe for you\b/i, label: "allergen claim" },
  { pattern: /\bcontains no\b/i, label: "allergen claim" },
  { pattern: /\btake (?:a|an|your) (?:supplement|dose|pill)\b/i, label: "supplement recommendation" },
  { pattern: /\bwe(?:'ll| will) remind you\b/i, label: "delivery promise" },
  { pattern: /\bnotification (?:was )?(?:sent|delivered)\b/i, label: "delivery claim" },
]);

/** Returns the list of prohibited wordings found in the text. Empty means clean. */
export function findProhibitedWording(text: string): string[] {
  const found: string[] = [];
  for (const rule of PROHIBITED_WORDING) {
    if (rule.pattern.test(text)) found.push(rule.label);
  }
  return found;
}

/** Throws when the text contains prohibited wording. */
export function assertSafeWording(text: string, context = "string"): void {
  const found = findProhibitedWording(text);
  if (found.length > 0) {
    throw new Error(`${context} contains prohibited wording: ${found.join(", ")}`);
  }
}
