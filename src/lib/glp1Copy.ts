import type { BuddyId } from "../state/buddyStore";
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
 *   - spoken as the chosen buddy, in that buddy's voice (Cap upbeat, Sprig
 *     gentle, Ringo focused, from the buddy blurbs). With no buddy chosen the
 *     title is Mike and the Sprig voice is used. */

export const GLP1_BUDDY_NAMES: Record<BuddyId, string> = { cap: "Cap", sprig: "Sprig", ringo: "Ringo" };

const FALLBACK_TITLE = "Mike";
const FALLBACK_VOICE: BuddyId = "sprig";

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

const MEAL_LINES: Record<BuddyId, Record<TailoredMealLine, Line>> = {
  cap: {
    breakfast: {
      subtitle: msg("Start with protein and one micronutrient-rich food."),
      body: msg("Open Mike to log breakfast when you're ready."),
    },
    lunch: {
      subtitle: msg("Water counts too. Have a glass with lunch."),
      body: msg("Open Mike to log lunch when you're ready."),
    },
    "lunch-water-logged": {
      subtitle: msg("You're tracking water today. Keep those glasses coming."),
      body: msg("Open Mike to log lunch when you're ready."),
    },
    dinner: {
      subtitle: msg("Smaller portions today? Make them count: add a micronutrient-rich food."),
      body: msg("Open Mike to log dinner when you're ready."),
    },
  },
  sprig: {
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
  },
  ringo: {
    breakfast: {
      subtitle: msg("Protein first, then one micronutrient-rich food."),
      body: msg("Open Mike to log breakfast."),
    },
    lunch: {
      subtitle: msg("Water with lunch. Quick and simple."),
      body: msg("Open Mike to log lunch."),
    },
    "lunch-water-logged": {
      subtitle: msg("Water is logged today. Keep the count going at lunch."),
      body: msg("Open Mike to log lunch."),
    },
    dinner: {
      subtitle: msg("Smaller portion: add one micronutrient-rich food to round it out."),
      body: msg("Open Mike to log dinner."),
    },
  },
};

/** The private lock-screen line for a Weekly check-in. The private copy never names a buddy. */
export const WEEKLY_PRIVATE_COPY = {
  get subtitle() { return t("Your weekly check-in is ready."); },
  get body() { return t("Open Mike when you're ready."); },
};

/** The Today widget's headline in place of meal windows, for a Weekly user. */
export const WIDGET_WEEKLY_HEADLINE = msg("Weekly check-in");

const WEEKLY_LINES: Record<BuddyId, Line> = {
  cap: {
    subtitle: msg("Weekly check-in: look back on your week together."),
    body: msg("Open Mike to see which nutrients ran below reference intake."),
  },
  sprig: {
    subtitle: msg("A gentle weekly check-in."),
    body: msg("Open Mike to look back at your week, whenever suits you."),
  },
  ringo: {
    subtitle: msg("Weekly check-in."),
    body: msg("Open Mike to review which nutrients ran below reference intake."),
  },
};

function voiceFor(buddy: BuddyId | null): { voice: BuddyId; title: string } {
  return buddy ? { voice: buddy, title: GLP1_BUDDY_NAMES[buddy] } : { voice: FALLBACK_VOICE, title: FALLBACK_TITLE };
}

/** The tailored meal check-in (progress mode only; the private lock-screen copy is never tailored). */
export function glp1MealCopy(buddy: BuddyId | null, slot: MealSlot, waterLogged: boolean): ReminderCopy {
  const { voice, title } = voiceFor(buddy);
  const line = slot === "lunch" && waterLogged ? "lunch-water-logged" : slot;
  const copy = MEAL_LINES[voice][line];
  return { title, subtitle: t(copy.subtitle), body: t(copy.body) };
}

/** The Weekly rhythm check-in (progress mode only). */
export function glp1WeeklyCopy(buddy: BuddyId | null): ReminderCopy {
  const { voice, title } = voiceFor(buddy);
  const copy = WEEKLY_LINES[voice];
  return { title, subtitle: t(copy.subtitle), body: t(copy.body) };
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
  get detailsDetail() { return t("Off: Mike shows a short line only. On: your buddy's wording shows."); },
};

export const FREQUENCY_TITLES: Record<Glp1Frequency, string> = {
  get weekly() { return t("Weekly"); },
  get daily() { return t("Daily"); },
  get unsure() { return t("Not sure"); },
};

/** The line under the Settings title: who the answer helps, and that it stays on this device. */
export function glp1SettingsIntro(buddy: BuddyId | null): string {
  return t("This helps {name} tailor your reminders. It stays here.", { name: voiceFor(buddy).title });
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
  const buddies: (BuddyId | null)[] = ["cap", "sprig", "ringo", null];
  const lines: ReminderCopy[] = [];
  for (const buddy of buddies) {
    for (const slot of ["breakfast", "dinner"] as const) lines.push(glp1MealCopy(buddy, slot, false));
    lines.push(glp1MealCopy(buddy, "lunch", false), glp1MealCopy(buddy, "lunch", true), glp1WeeklyCopy(buddy));
  }
  lines.push({ title: "Mike", ...WEEKLY_PRIVATE_COPY });
  return lines;
}
