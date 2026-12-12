import type { BuddyId } from "../state/buddyStore";
import type { Glp1Frequency, Glp1Profile } from "./glp1Profile";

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
      subtitle: "Start with protein and one micronutrient-rich food.",
      body: "Open Mike to log breakfast when you're ready.",
    },
    lunch: {
      subtitle: "Water counts too. Have a glass with lunch.",
      body: "Open Mike to log lunch when you're ready.",
    },
    "lunch-water-logged": {
      subtitle: "You're tracking water today. Keep those glasses coming.",
      body: "Open Mike to log lunch when you're ready.",
    },
    dinner: {
      subtitle: "Smaller portions today? Make them count: add a micronutrient-rich food.",
      body: "Open Mike to log dinner when you're ready.",
    },
  },
  sprig: {
    breakfast: {
      subtitle: "A little protein to start, plus one micronutrient-rich food.",
      body: "Open Mike to log breakfast, whenever suits you.",
    },
    lunch: {
      subtitle: "Sip some water with lunch, whenever it feels right.",
      body: "Open Mike to log lunch, whenever suits you.",
    },
    "lunch-water-logged": {
      subtitle: "Your water is logged today. A glass with lunch feels nice.",
      body: "Open Mike to log lunch, whenever suits you.",
    },
    dinner: {
      subtitle: "Smaller portions can still count. Add one micronutrient-rich food.",
      body: "Open Mike to log dinner, whenever suits you.",
    },
  },
  ringo: {
    breakfast: {
      subtitle: "Protein first, then one micronutrient-rich food.",
      body: "Open Mike to log breakfast.",
    },
    lunch: {
      subtitle: "Water with lunch. Quick and simple.",
      body: "Open Mike to log lunch.",
    },
    "lunch-water-logged": {
      subtitle: "Water is logged today. Keep the count going at lunch.",
      body: "Open Mike to log lunch.",
    },
    dinner: {
      subtitle: "Smaller portion: add one micronutrient-rich food to round it out.",
      body: "Open Mike to log dinner.",
    },
  },
};

/** The private lock-screen line for a Weekly check-in. The private copy never names a buddy. */
export const WEEKLY_PRIVATE_COPY = {
  subtitle: "Your weekly check-in is ready.",
  body: "Open Mike when you're ready.",
} as const;

/** The Today widget's headline in place of meal windows, for a Weekly user. */
export const WIDGET_WEEKLY_HEADLINE = "Weekly check-in";

const WEEKLY_LINES: Record<BuddyId, Line> = {
  cap: {
    subtitle: "Weekly check-in: look back on your week together.",
    body: "Open Mike to see which nutrients ran below reference intake.",
  },
  sprig: {
    subtitle: "A gentle weekly check-in.",
    body: "Open Mike to look back at your week, whenever suits you.",
  },
  ringo: {
    subtitle: "Weekly check-in.",
    body: "Open Mike to review which nutrients ran below reference intake.",
  },
};

function voiceFor(buddy: BuddyId | null): { voice: BuddyId; title: string } {
  return buddy ? { voice: buddy, title: GLP1_BUDDY_NAMES[buddy] } : { voice: FALLBACK_VOICE, title: FALLBACK_TITLE };
}

/** The tailored meal check-in (progress mode only; the private lock-screen copy is never tailored). */
export function glp1MealCopy(buddy: BuddyId | null, slot: MealSlot, waterLogged: boolean): ReminderCopy {
  const { voice, title } = voiceFor(buddy);
  const line = slot === "lunch" && waterLogged ? "lunch-water-logged" : slot;
  return { title, ...MEAL_LINES[voice][line] };
}

/** The Weekly rhythm check-in (progress mode only). */
export function glp1WeeklyCopy(buddy: BuddyId | null): ReminderCopy {
  const { voice, title } = voiceFor(buddy);
  return { title, ...WEEKLY_LINES[voice] };
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */

export const GLP1_SETTINGS_COPY = {
  rowTitle: "GLP-1",
  rowAction: "Edit your GLP-1 answer",
  title: "GLP-1",
  question: "Are you on any GLP-1 medications?",
  frequencyQuestion: "How often do you take it?",
  frequencyLabel: "How often",
  clear: "Clear answer",
  detailsTitle: "Show details on lock screen",
  detailsDetail: "Off: Mike shows a short line only. On: your buddy's wording shows.",
} as const;

export const FREQUENCY_TITLES: Record<Glp1Frequency, string> = {
  weekly: "Weekly",
  daily: "Daily",
  unsure: "Not sure",
};

/** The line under the Settings title: who the answer helps, and that it stays on this device. */
export function glp1SettingsIntro(buddy: BuddyId | null): string {
  return `This helps ${voiceFor(buddy).title} tailor your reminders. It stays on this device.`;
}

/** The value shown on the More list row. */
export function glp1SettingsDetail(profile: Glp1Profile): string {
  if (profile.onGlp1 === null) return "Not set";
  if (profile.onGlp1 === false) return "No";
  return profile.frequency ? `Yes, ${FREQUENCY_TITLES[profile.frequency].toLowerCase()}` : "Yes";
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
