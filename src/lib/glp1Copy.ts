import type { Glp1Frequency, Glp1Profile } from "./glp1Profile";
import { msg, t } from "../i18n";

/** Every line a tailored GLP-1 reminder, the Today widget or the GLP-1 Settings screen can show.
 *
 *  PLACEHOLDER: every string in this file is a stand-in until Fin sends his edits.
 *  Do not treat the wording as final. Change the strings here, not in the callers.
 *
 *  Copy rules (tests/glp1-copy.test.ts enforces them):
 *   - no drug brand names, no dosing, no dose or injection timing, no weight-loss
 *     or medical claims; reminder copy never names the medication at all;
 *   - never "deficient": say "below reference intake";
 *   - sentence case, never all caps;
 *   - spoken as Mike: gentle, never pushy. */

const TITLE = "Mike";

export interface ReminderCopy {
  title: string;
  subtitle: string;
  body: string;
}

type MealSlot = "breakfast" | "lunch" | "dinner";
/** A lunch check-in gets the water line when a water log exists for that day. */
export type TailoredMealLine = MealSlot | "lunch-water-logged";

interface Line {
  subtitle: string;
  body: string;
}

const MEAL_LINES: Record<TailoredMealLine, Line> = {
  breakfast: {
    subtitle: msg("A little protein to start, plus one micronutrient-rich food."),
    body: msg("Open Mike to log breakfast, whenever suits you."),
  },
  lunch: {
    subtitle: msg("Sip some water with lunch, whenever it feels right."),
    body: msg("Open Mike to log lunch, whenever suits you."),
  },
  "lunch-water-logged": {
    subtitle: msg("Your water is logged today. A glass with lunch feels nice."),
    body: msg("Open Mike to log lunch, whenever suits you."),
  },
  dinner: {
    subtitle: msg("Smaller portions can still count. Add one micronutrient-rich food."),
    body: msg("Open Mike to log dinner, whenever suits you."),
  },
};

/** The private lock-screen line for a Weekly check-in. */
export const WEEKLY_PRIVATE_COPY = {
  get subtitle() { return t("Your weekly check-in is ready."); },
  get body() { return t("Open Mike when you're ready."); },
};

/** The Today widget's headline in place of meal windows, for a Weekly user. */
export const WIDGET_WEEKLY_HEADLINE = msg("Weekly check-in");

const WEEKLY_LINE: Line = {
  subtitle: msg("A gentle weekly check-in."),
  body: msg("Open Mike to look back at your week, whenever suits you."),
};

/** The tailored meal check-in (progress mode only; the private lock-screen copy is never tailored). */
export function glp1MealCopy(slot: MealSlot, waterLogged: boolean): ReminderCopy {
  const copy = MEAL_LINES[slot === "lunch" && waterLogged ? "lunch-water-logged" : slot];
  return { title: TITLE, subtitle: t(copy.subtitle), body: t(copy.body) };
}

/** The Weekly rhythm check-in (progress mode only). */
export function glp1WeeklyCopy(): ReminderCopy {
  return { title: TITLE, subtitle: t(WEEKLY_LINE.subtitle), body: t(WEEKLY_LINE.body) };
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */

export const GLP1_SETTINGS_COPY = {
  get rowTitle() { return t("GLP-1"); },
  get rowAction() { return t("Edit your GLP-1 answer"); },
  get title() { return t("GLP-1"); },
  get question() { return t("Are you on any GLP-1 medications?"); },
  get frequencyQuestion() { return t("How often do you take it?"); },
  get frequencyLabel() { return t("How often"); },
  get clear() { return t("Clear answer"); },
  get detailsTitle() { return t("Show details on lock screen"); },
  get detailsOn() { return t("The full reminder shows"); },
  get detailsOff() { return t("Mike shows a short line only"); },
  get answerLabel() { return t("On a GLP-1 medication"); },
};

export const FREQUENCY_TITLES: Record<Glp1Frequency, string> = {
  get weekly() { return t("Weekly"); },
  get daily() { return t("Daily"); },
  get unsure() { return t("Not sure"); },
};

/** The line under the Settings title: who the answer helps, and that it stays on this device. */
export function glp1SettingsIntro(): string {
  return t("This helps Mike tailor your reminders. It stays here.");
}

/** The value shown on the More list row. */
export function glp1SettingsDetail(profile: Glp1Profile): string {
  if (profile.onGlp1 === null) return t("Not set");
  if (profile.onGlp1 === false) return t("No");
  return profile.frequency
    ? t("Yes, {frequency}", { frequency: FREQUENCY_TITLES[profile.frequency].toLowerCase() })
    : t("Yes");
}

/** Every reminder line the scheduler can produce, for the copy-rule tests. */
export function glp1ReminderCatalogue(): ReminderCopy[] {
  return [
    glp1MealCopy("breakfast", false),
    glp1MealCopy("lunch", false),
    glp1MealCopy("lunch", true),
    glp1MealCopy("dinner", false),
    glp1WeeklyCopy(),
    { title: TITLE, ...WEEKLY_PRIVATE_COPY },
  ];
}
