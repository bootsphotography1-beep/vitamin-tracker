import { t } from "../i18n";

/** A meal name as DISPLAYED: the default names and the "Other meal" group are app copy, so they show
 *  translated; a name the person typed themselves stays exactly as they wrote it. Stored values and
 *  logic comparisons keep the English name (see diaryMeals.ts): only display sites call this. */
export function displayMealName(name: string): string {
  switch (name) {
    case "Breakfast": return t("Breakfast");
    case "Lunch": return t("Lunch");
    case "Dinner": return t("Dinner");
    case "Snacks": return t("Snacks");
    case "Other meal": return t("Other meal");
    default: return name;
  }
}
