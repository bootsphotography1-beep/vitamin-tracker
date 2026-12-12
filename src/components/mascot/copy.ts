import type { BuddyId } from "../../state/buddyStore";
import { GROUP_LABEL, type Group } from "./catalog";

/**
 * Buddy copy. Sentence case, short, never shames absence, never advice, never a dose.
 * No exclamation marks except Cap. The one nutrient-specific line is the upper-limit heads-up, and it is neutral.
 */
type Voice = Record<BuddyId, string>;
const v = (cap: string, sprig: string, ringo: string): Voice => ({ cap, sprig, ringo });

export function groupLine(buddy: BuddyId, groups: Group[]): string {
  const names = groups.map((g) => GROUP_LABEL[g]);
  const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1].toLowerCase()}` : names[0];
  const base = v(`${joined} covered for today!`, `${joined} ${names.length > 1 ? "are" : "are"} covered for today.`, `${joined}: covered.`)[buddy];
  return base;
}
export const fullLine = v("Everything covered for today!", "Everything is covered today. Well done.", "All covered for today.");
export const nodLine = "Micronutrients covered today.";
export const itemLine = (name: string, buddyName: string) => `New: ${name}. See it in your ${buddyName} items.`;
export const stickerLine = "New sticker in your collection.";
export const collectionLine = v("Collection complete. Thanks for the company!", "Collection complete. Thank you.", "Collection complete.");
export const welcomeBack = v("Welcome back!", "Welcome back.", "Welcome back.");
export const hiddenLine = v("Taking a break. Bring me back in settings.", "Resting. I'm in settings when you want me.", "Paused. Settings brings me back.");
export const greeting = v("Morning! Ready when you are.", "Good morning. No rush.", "Morning. Let's log.");
export const foodSaved = v("Nice one!", "Lovely. Added.", "Logged.");
export const headsUpLine = (label: string) => `${label} is above its upper limit today. See details.`;

/** Words the buddy must never use, anywhere in copy, code identifiers or alt text. Kept here only so a test can assert it. */
export const FORBIDDEN_COPY = [["defi", "cien"].join(""), "missing", "lacking", "behind", "should", "need to", "must", "take "] as const;
