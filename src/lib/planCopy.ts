import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { MealOpportunity, PlanCandidate, SuppressionReason, ToneStage } from "./mealPlan";
import { getLocale, t } from "../i18n";

/** The wording of the planner.
 *
 *  Every string here describes what a PORTION CONTRIBUTS. Nothing here
 *  describes what the user needs, lacks, is short of or has to catch up on:
 *  a daily reference is not a personal requirement, and a food log is not a
 *  status report. */

export function nutrientLabelLower(id: NutrientId): string {
  const label = t(NUTRIENT_MAP[id].label);
  // German nouns keep their capital mid-sentence.
  if (getLocale() === "de") return label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** "1 medium · 131 g" on the plan, "1 medium orange · 131 g" on the detail.
 *
 *  A catalogue serving labelled simply "Serving" is not informative, so the
 *  food's own name is used instead. */
export function servingText(candidate: PlanCandidate, includeName = false): string {
  const label = candidate.servingLabel.replace(/\s*\(\s*[\d.]+\s*g\s*\)\s*$/, "").trim();
  const generic = label.toLowerCase() === "serving";
  const grams = formatGrams(candidate.grams);
  if (generic) return `${candidate.name} · ${grams} g`;
  if (includeName) return `${label} ${candidate.name.toLowerCase()} · ${grams} g`;
  return `${label} · ${grams} g`;
}

function formatGrams(grams: number): string {
  return Number.isInteger(grams) ? String(grams) : String(Math.round(grams * 10) / 10);
}

/** "Adds about 69.7 mg vitamin C." */
export function contributionSentence(candidate: PlanCandidate): string {
  const nutrient = nutrientLabelLower(candidate.focusNutrient);
  const unit = NUTRIENT_MAP[candidate.focusNutrient].unit;
  return t("Adds about {amount} {unit} {nutrient}.", {
    amount: formatAmount(candidate.contribution),
    unit,
    nutrient,
  });
}

/** A known value, formatted for people: 311 mg, 69.7 mg, 179 mcg DFE.
 *  Values of 100 and above are shown whole; smaller ones keep one decimal. */
export function formatAmount(value: number): string {
  if (value >= 100) return String(Math.round(value));
  const rounded = Math.round(value * 10) / 10;
  if (Number.isInteger(rounded)) return String(rounded);
  return String(rounded);
}

/** "77% of the general FDA Daily Value." */
export function referenceSentence(candidate: PlanCandidate): string {
  return t("{pct}% of the general FDA Daily Value.", { pct: Math.round(candidate.contributionPct) });
}

/** "Vitamin C  +69.7 mg" */
export function contributionChip(candidate: PlanCandidate): string {
  const unit = NUTRIENT_MAP[candidate.focusNutrient].unit;
  return `${t(NUTRIENT_MAP[candidate.focusNutrient].label)}  +${formatAmount(candidate.contribution)} ${unit}`;
}

/** The consumer-facing name of a catalogue food.
 *
 *  Catalogue names carry a preparation or composition qualifier after a
 *  comma ("lentils, cooked", "Milk, low-fat 1%"). A consumer sentence reads
 *  badly with that raw name ("At dinner, try lentils, cooked"), so:
 *
 *   - a preparation qualifier moves in front of the food ("cooked lentils");
 *   - any other qualifier is left out of the sentence ("milk").
 *
 *  The exact catalogue name is never lost: the serving text, the source
 *  line and the catalogue itself still carry it verbatim. */
export function consumerFoodName(name: string): string {
  const [base, ...rest] = name.split(",");
  const qualifier = rest.join(",").trim().toLowerCase();
  const food = base.trim().toLowerCase();
  if (!qualifier) return food;
  if (PREPARATION_QUALIFIERS.has(qualifier)) return `${qualifier} ${food}`;
  return food;
}

/** Qualifiers that describe how the food was prepared. */
const PREPARATION_QUALIFIERS = new Set([
  "boiled",
  "canned",
  "cooked",
  "dried",
  "frozen",
  "grilled",
  "instant",
  "raw",
  "roasted",
  "steamed",
]);

/** "an orange" → "An orange", "a lentil" → "A lentil". */
export function article(name: string): string {
  const first = name.trim().charAt(0).toLowerCase();
  if ("aeiou".includes(first)) return "an";
  return "a";
}

/** "An orange", "Plain yogurt" → the right opening. A multi-word name
 *  carries its own article ("cooked lentils" needs none). */
function withArticle(name: string): string {
  return name.includes(" ") ? name : `${article(name)} ${name}`;
}

/** The headline of an opportunity card. It follows the configured meal
 *  order: the first meal of the day invites, the middle ones suggest an
 *  addition, the last one is concrete. */
export function opportunityHeading(opportunity: MealOpportunity): string {
  const candidate = opportunity.candidate;
  if (!candidate) return opportunity.occurrence.mealName;
  const meal = opportunity.occurrence.mealName.toLowerCase();
  const food = consumerFoodName(candidate.name);
  switch (opportunity.occurrence.stage) {
    case "first_meal":
      return t("Start with a {nutrient} food idea", { nutrient: nutrientLabelLower(opportunity.focus.nutrientId) });
    case "mid_day":
      return t("Add {food} alongside {meal}", { food: withArticle(food), meal });
    case "last_meal":
    case "final_meal":
    default:
      return t("At {meal}, try {food}", { meal, food });
  }
}

/** The headline of the detail screen for one idea. */
export function ideaHeading(opportunity: MealOpportunity): string {
  const candidate = opportunity.candidate;
  if (!candidate) return opportunity.occurrence.mealName;
  const meal = opportunity.occurrence.mealName.toLowerCase();
  const food = consumerFoodName(candidate.name);
  switch (opportunity.occurrence.stage) {
    case "first_meal":
      return capitalise(t("Try {food} with {meal}", { food, meal }));
    case "mid_day":
      return capitalise(t("{food} alongside {meal}", { food: withArticle(food), meal }));
    case "last_meal":
    case "final_meal":
    default:
      return capitalise(t("{food} at {meal}", { food: withArticle(food), meal }));
  }
}

/** "An orange", "A lentil", "Plain yogurt" → the right indefinite article. */
export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The small label above an idea. */
export function stageLabel(stage: ToneStage): string {
  switch (stage) {
    case "first_meal":
      return t("A SIMPLE START");
    case "mid_day":
      return t("A SIMPLE ADDITION");
    case "last_meal":
      return t("A CONCRETE IDEA");
    case "final_meal":
    default:
      return t("A CALM FINISH");
  }
}

/** The card's supporting line. It describes the food, never a requirement. */
export function supportSentence(opportunity: MealOpportunity): string {
  const candidate = opportunity.candidate;
  if (!candidate) return "";
  switch (opportunity.occurrence.stage) {
    case "first_meal":
      return t("A familiar food to build the meal around.");
    case "mid_day":
      return t("A small addition to what you already eat.");
    case "last_meal":
    case "final_meal":
    default:
      return t("A simple idea for this meal.");
  }
}

/** Why a meal was not offered. The wording says what happened, never what
 *  the user is missing. */
export function reasonLabel(reason: SuppressionReason): string {
  switch (reason) {
    case "consent_missing":
      return t("Reminder planning is off");
    case "consent_revoked":
      return t("Reminder planning was turned off");
    case "consent_stale":
      return t("Reminder planning needs your confirmation again");
    case "paused":
      return t("Today's plan is paused");
    case "meal_disabled":
      return t("This meal is switched off");
    case "meal_skipped":
      return t("You skipped this one");
    case "meal_marked_done":
      return t("This meal is already done");
    case "meal_already_logged":
      return t("This meal is already logged");
    case "past_due":
      return t("This time has passed");
    case "quiet_hours":
      return t("Quiet hours are on");
    case "bedtime_passed":
      return t("This is past your bedtime");
    case "no_candidate":
      return t("No food fits this suggestion");
    case "daily_cap_reached":
      return t("Today's gentle limit is reached");
    case "per_meal_cap_reached":
      return t("There is already one idea for this meal");
    case "invalid_time":
      return t("This time does not exist on this date");
    case "snooze_expired":
      return t("The snooze has run out");
    case "snooze_invalid":
      return t("The snooze no longer applies");
    default:
      return t("Not available right now");
  }
}

/** The supporting sentence under a reason. */
export function reasonDetail(reason: SuppressionReason): string {
  switch (reason) {
    case "meal_already_logged":
      return t("Its planned idea is skipped. You can still explore food ideas in Mike.");
    case "quiet_hours":
      return t("No new reminder now. Past reminders expire instead of arriving in a burst later.");
    case "past_due":
      return t("It is dropped rather than sent late. Nothing is replayed later in the day.");
    case "bedtime_passed":
      return t("Ideas are not planned after your bedtime. Change your bedtime or the meal time to bring it back.");
    case "no_candidate":
      return t("Your saved exclusions and this small catalogue may leave no suitable choice. No supplement is substituted.");
    case "daily_cap_reached":
      return t("At most three ideas a day, so the day stays gentle.");
    case "per_meal_cap_reached":
      return t("At most one idea per meal.");
    case "meal_disabled":
      return t("Switch the meal back on in Your meal rhythm to see ideas for it.");
    case "meal_skipped":
      return t("You can still log the meal in your diary.");
    case "invalid_time":
      return t("That local time does not exist on this date, so no idea is planned for it.");
    default:
      return "";
  }
}
