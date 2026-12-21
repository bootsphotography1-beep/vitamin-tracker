import { useSyncExternalStore } from "react";
import { glp1ProfileFromStored, storedFromGlp1Profile, type Glp1Profile } from "../lib/glp1Profile";

/** Small device-only preferences: the optional GLP-1 answers and the dismissed "Log with your agent" row.
 *  Stored in localStorage, never sent anywhere.
 *  Read and write the GLP-1 answers through glp1Profile.ts (useGlp1Profile / setGlp1Profile),
 *  which is the single place that says what they mean. */
export type Glp1Answer = "yes" | "no";
export type Glp1Schedule = "weekly" | "daily" | "unsure";

export interface DevicePrefs {
  glp1: Glp1Answer | null;
  glp1Schedule: Glp1Schedule | null;
  /** The "Log with your agent" row on Log food was dismissed (Settings still reaches Connect an agent). */
  agentRowDismissed: boolean;
}

export const DEVICE_PREFS_KEY = "mike.device-prefs.v1";
/** Up to build 168 these answers shared one record with the retired buddy choice; the buddy also kept its own record. */
const RETIRED_KEY = "mike.v7.buddy";
const RETIRED_ITEMS_KEY = "mike.v7.mascot";
const EMPTY: DevicePrefs = { glp1: null, glp1Schedule: null, agentRowDismissed: false };

function parse(raw: string | null): DevicePrefs | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DevicePrefs>;
    return {
      glp1: parsed.glp1 === "yes" || parsed.glp1 === "no" ? parsed.glp1 : null,
      glp1Schedule: parsed.glp1Schedule === "weekly" || parsed.glp1Schedule === "daily" || parsed.glp1Schedule === "unsure" ? parsed.glp1Schedule : null,
      agentRowDismissed: parsed.agentRowDismissed === true,
    };
  } catch {
    return null;
  }
}

function read(): DevicePrefs {
  try {
    return parse(window.localStorage.getItem(DEVICE_PREFS_KEY)) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

/** Reads the record once at start. The first launch after the buddies were retired carries the GLP-1 answers and the
 *  dismissed row over, and removes the old records only once the new one is saved. */
function load(): DevicePrefs {
  try {
    const store = window.localStorage;
    const saved = parse(store.getItem(DEVICE_PREFS_KEY));
    const prefs = saved ?? parse(store.getItem(RETIRED_KEY)) ?? EMPTY;
    if (!saved && prefs !== EMPTY) store.setItem(DEVICE_PREFS_KEY, JSON.stringify(prefs));
    store.removeItem(RETIRED_KEY);
    store.removeItem(RETIRED_ITEMS_KEY);
    return prefs;
  } catch {
    return parse(safeGet(RETIRED_KEY)) ?? EMPTY;
  }
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

let snapshot: DevicePrefs = typeof window === "undefined" ? EMPTY : load();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function getDevicePrefs(): DevicePrefs {
  return snapshot;
}

export function setDevicePrefs(patch: Partial<DevicePrefs>): void {
  snapshot = { ...snapshot, ...patch };
  try {
    window.localStorage.setItem(DEVICE_PREFS_KEY, JSON.stringify(snapshot));
  } catch {
    /* Private mode or full storage: the choice still holds for this session. */
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === DEVICE_PREFS_KEY) {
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

export function useDevicePrefs(): DevicePrefs {
  return useSyncExternalStore(subscribe, getDevicePrefs, () => EMPTY);
}

/** The GLP-1 profile (Yes/No, frequency) as the rest of the app reads it. */
export function useGlp1Profile(): Glp1Profile {
  return glp1ProfileFromStored(useDevicePrefs());
}

/** Today's summary card in protein focus ("kcal logged" plus the protein line) for anyone
 *  who said Yes to GLP-1. Only a boolean leaves this file, and only to on-device UI:
 *  the card never reports it to analytics. */
export function useTodayProteinFocus(): boolean {
  return useGlp1Profile().onGlp1 === true;
}

/** The one writer for the GLP-1 answers. Settings uses it. */
export function setGlp1Profile(profile: Glp1Profile): void {
  setDevicePrefs(storedFromGlp1Profile(profile));
}
