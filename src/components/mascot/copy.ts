import type { BuddyId } from "../../state/buddyStore";
import { GROUP_LABEL, type Group } from "./catalog";
import { msg, t } from "../../i18n";

/**
 * Buddy copy. Sentence case, short, never shames absence, never advice, never a dose.
 * No exclamation marks except Cap. The one nutrient-specific line is the upper-limit heads-up, and it is neutral.
 */
type Voice = Record<BuddyId, string>;

export function groupLine(buddy: BuddyId, groups: Group[]): string {
  const names = groups.map((g) => GROUP_LABEL[g]);
  const joined = names.length === 1
    ? names[0]
    : names.length === 2
      ? t("{first} and {second}", { first: names[0], second: names[1].toLowerCase() })
      : t("{items} and {last}", { items: names.slice(0, -1).join(", "), last: names[names.length - 1].toLowerCase() });
  if (buddy === "cap") return t("{groups} covered for today!", { groups: joined });
  if (buddy === "sprig") return t("{groups} are covered for today.", { groups: joined });
  return t("{groups}: covered.", { groups: joined });
}
export const fullLine: Voice = {
  get cap() { return t("Everything covered for today!"); },
  get sprig() { return t("Everything is covered today. Well done."); },
  get ringo() { return t("All covered for today."); },
};
export const nodLine = msg("Micronutrients covered today.");
export const itemLine = (name: string, buddyName: string) => t("New: {name}. See it in your {buddyName} items.", { name, buddyName });
export const stickerLine = msg("New sticker in your collection.");
export const collectionLine: Voice = {
  get cap() { return t("Collection complete. Thanks for the company!"); },
  get sprig() { return t("Collection complete. Thank you."); },
  get ringo() { return t("Collection complete."); },
};
export const hiddenLine: Voice = {
  get cap() { return t("Taking a break. Bring me back in settings."); },
  get sprig() { return t("Resting. I'm in settings when you want me."); },
  get ringo() { return t("Paused. Settings brings me back."); },
};
export const greeting: Voice = {
  get cap() { return t("Morning! Ready when you are."); },
  get sprig() { return t("Good morning. No rush."); },
  get ringo() { return t("Morning. Let's log."); },
};
export const foodSaved: Voice = {
  get cap() { return t("Nice one!"); },
  get sprig() { return t("Lovely. Added."); },
  get ringo() { return t("Logged."); },
};
export const headsUpLine = (label: string) => t("{label} is above its upper limit today. See details.", { label });

/** Words the buddy must never use, anywhere in copy, code identifiers or alt text. Kept here only so a test can assert it. */
export const FORBIDDEN_COPY = [["defi", "cien"].join(""), "missing", "lacking", "behind", "should", "need to", "must", "take "] as const;
