/** Guest data on a device (R5-D1LEGACY, orchestrator decision 2026-12-03).
 *
 *  Anything on this device that no account owns (diary rows and custom foods with no stamp in `mike:sync:row-owners:v1`,
 *  goals / preferences / recipes / saved portions with no stamp in `mike:sync:doc-owners:v1`) is GUEST data: it was made
 *  before sync existed, or while no account was signed in. It is NEVER given to an account silently, by any path, and
 *  never by inference from another account's sync state. The account that signs in is asked once —
 *  "Add this iPhone's diary to your account?" — and only an explicit Add stamps it to that account and sends it.
 *
 *  This file holds the one thing the question leaves behind: which accounts answered "Keep on this iPhone only". It is
 *  device-level (shared by every tab), holds only account ids and the words "keep" / "add", and is erased with the rest
 *  of the device state. Escape / closing the sheet is NOT an answer and writes nothing: the question comes back at the next
 *  start. */

import type { KeyValueStore } from "./outbox";

export const ADOPTION_KEY = "mike:sync:adoption:v1";

export type AdoptionChoice = "add" | "keep";

interface AdoptionDoc {
  v: 1;
  decisions: Record<string, { choice: AdoptionChoice; at: number }>;
}

/** What the confirm lists. Every count is of items nobody owns. */
export interface GuestSummary {
  entries: number;
  customFoods: number;
  recipes: number;
  savedPortions: number;
  /** The goals profile has at least one field. */
  goals: boolean;
  /** Diet or exclusions are set. */
  preferences: boolean;
}

export const EMPTY_GUEST: GuestSummary = Object.freeze({ entries: 0, customFoods: 0, recipes: 0, savedPortions: 0, goals: false, preferences: false });

export function guestTotal(summary: GuestSummary): number {
  return summary.entries + summary.customFoods + summary.recipes + summary.savedPortions + (summary.goals ? 1 : 0) + (summary.preferences ? 1 : 0);
}

export function sameGuest(a: GuestSummary | null | undefined, b: GuestSummary | null | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.entries === b.entries && a.customFoods === b.customFoods && a.recipes === b.recipes && a.savedPortions === b.savedPortions && a.goals === b.goals && a.preferences === b.preferences
  );
}

function readDoc(...stores: Array<KeyValueStore | null | undefined>): AdoptionDoc {
  for (const store of stores) {
    if (!store) continue;
    try {
      const raw = store.getItem(ADOPTION_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<AdoptionDoc> | null;
      if (parsed && parsed.v === 1 && parsed.decisions && typeof parsed.decisions === "object") {
        const decisions: AdoptionDoc["decisions"] = {};
        for (const [id, entry] of Object.entries(parsed.decisions)) {
          if (entry && (entry.choice === "add" || entry.choice === "keep") && typeof entry.at === "number") decisions[id] = { choice: entry.choice, at: entry.at };
        }
        return { v: 1, decisions };
      }
    } catch {
      // unreadable: no decision is known, so the person is asked again (never assumed)
    }
  }
  return { v: 1, decisions: {} };
}

/** The account's recorded answer, or null when it has not answered (or the record cannot be read). */
export function readAdoptionChoice(userId: string, ...stores: Array<KeyValueStore | null | undefined>): AdoptionChoice | null {
  return readDoc(...stores).decisions[userId]?.choice ?? null;
}

export function writeAdoptionChoice(userId: string, choice: AdoptionChoice, now: number, ...stores: Array<KeyValueStore | null | undefined>): boolean {
  const doc = readDoc(...stores);
  doc.decisions[userId] = { choice, at: now };
  const body = JSON.stringify(doc);
  for (const store of stores) {
    if (!store) continue;
    try {
      store.setItem(ADOPTION_KEY, body);
      return true;
    } catch {
      // try the next store
    }
  }
  return false;
}
