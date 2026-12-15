import { useSyncExternalStore } from "react";
import { glp1ProfileFromStored, storedFromGlp1Profile, type Glp1Profile } from "../lib/glp1Profile";

/** The buddy the person picked in onboarding, and the optional GLP-1 answers.
 *  Device-only: stored in localStorage, never sent anywhere.
 *  Read and write the GLP-1 answers through glp1Profile.ts (useGlp1Profile / setGlp1Profile),
 *  which is the single place that says what they mean. */
export type BuddyId = "cap" | "sprig" | "ringo";
export type Glp1Answer = "yes" | "no";
export type Glp1Schedule = "weekly" | "daily" | "unsure";

export interface BuddyPrefs {
  buddy: BuddyId | null;
  glp1: Glp1Answer | null;
  glp1Schedule: Glp1Schedule | null;
  /** The v7 intro (buddy, then GLP-1) has been completed or left on its own. */
  introDone: boolean;
  /** The "Log with your agent" row on Log food was dismissed (Settings still reaches Connect an agent). */
  agentRowDismissed: boolean;
}

const KEY = "mike.v7.buddy";
const EMPTY: BuddyPrefs = { buddy: null, glp1: null, glp1Schedule: null, introDone: false, agentRowDismissed: false };
const BUDDY_IDS: readonly BuddyId[] = ["cap", "sprig", "ringo"];

function read(): BuddyPrefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<BuddyPrefs>;
    return {
      buddy: BUDDY_IDS.includes(parsed.buddy as BuddyId) ? (parsed.buddy as BuddyId) : null,
      glp1: parsed.glp1 === "yes" || parsed.glp1 === "no" ? parsed.glp1 : null,
      glp1Schedule: parsed.glp1Schedule === "weekly" || parsed.glp1Schedule === "daily" || parsed.glp1Schedule === "unsure" ? parsed.glp1Schedule : null,
      introDone: parsed.introDone === true,
      agentRowDismissed: parsed.agentRowDismissed === true,
    };
  } catch {
    return EMPTY;
  }
}

let snapshot: BuddyPrefs = typeof window === "undefined" ? EMPTY : read();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function getBuddyPrefs(): BuddyPrefs {
  return snapshot;
}

export function setBuddyPrefs(patch: Partial<BuddyPrefs>): void {
  snapshot = { ...snapshot, ...patch };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(snapshot));
  } catch {
    /* Private mode or full storage: the choice still holds for this session. */
  }
  emit();
}

/**
 * Picks `id` for someone who has not picked a buddy yet, exactly as tapping its card would (the intro's Continue then
 * behaves as if it had been tapped). Never replaces a real choice. Used by the first-run splash, which lands on Sprig.
 * Returns true when it picked.
 */
export function preselectBuddy(id: BuddyId): boolean {
  if (snapshot.buddy !== null) return false;
  setBuddyPrefs({ buddy: id });
  return true;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) {
      snapshot = read();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useBuddyPrefs(): BuddyPrefs {
  return useSyncExternalStore(subscribe, getBuddyPrefs, () => EMPTY);
}

/** The GLP-1 profile (Yes/No, frequency) as the rest of the app reads it. */
export function useGlp1Profile(): Glp1Profile {
  return glp1ProfileFromStored(useBuddyPrefs());
}

/** Today's summary card in protein focus ("kcal logged" plus the protein line) for anyone
 *  who said Yes to GLP-1. Only a boolean leaves this file, and only to on-device UI:
 *  the card never reports it to analytics. */
export function useTodayProteinFocus(): boolean {
  return useGlp1Profile().onGlp1 === true;
}

/** The one writer for the GLP-1 answers. Onboarding and Settings both use it. */
export function setGlp1Profile(profile: Glp1Profile): void {
  setBuddyPrefs(storedFromGlp1Profile(profile));
}
