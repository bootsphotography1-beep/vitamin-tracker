/** Apple Health water write mirror (design: docs/design/mike-personalized-nutrition).
 *
 *  Opt-in (follows the Apple Health connection until the person chooses):
 *  every water log announced on HYDRATION_LOG_EVENT is mirrored to a
 *  `dietaryWater` sample via `MikeHealth.saveWater` / `MikeHealth.deleteWater`.
 *
 *  Honesty rules:
 *   - Logging never waits for Health and never fails because of it: all work
 *     runs on one promise queue and every failure is swallowed quietly.
 *   - Outside native iOS, on a native build without the water methods, or
 *     when access is denied, this module does nothing.
 *   - An Undo deletes the sample only when this device actually wrote one
 *     (tracked in localStorage), even if the setting was since turned off.
 *   - Amounts are never sent to analytics or any network service. */

import {
  allocateAppleHealthSyncVersion,
  isAppleHealthEnabled,
  nativePlugin,
  type MikeHealthPlugin,
  type MikeHealthWaterPayload,
  type MikeHealthWaterSaveResult,
} from "./appleHealth";
import { isValidKey } from "./dates";
import { HYDRATION_LOG_EVENT, type HydrationLogDetail, type WaterEntry } from "./hydration";

/** Opt-in for mirroring logged water to Apple Health. A stored "true"/"false"
 *  wins; with nothing stored it follows the Apple Health connection. */
export const APPLE_HEALTH_WATER_WRITE_KEY = "bloom:apple-health-water-write:v1";
export const APPLE_HEALTH_WATER_WRITE_EVENT = "mike:apple-health-water-write";

/** Set once the water permission sheet has been shown from a background save. */
export const APPLE_HEALTH_WATER_ASKED_KEY = "bloom:apple-health-water-asked:v1";

/** Ids of entries this device actually wrote to Health (newest last, capped). */
export const APPLE_HEALTH_WATER_WRITTEN_KEY = "bloom:apple-health-water-written:v1";
const WRITTEN_CAP = 500;

/** Whether the person wants logged water mirrored to Apple Health. */
export function isAppleHealthWaterWriteEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const stored = window.localStorage.getItem(APPLE_HEALTH_WATER_WRITE_KEY);
    if (stored === "true") return true;
    if (stored === "false") return false;
  } catch {
    // Storage blocked: fall back to the connection preference.
  }
  return isAppleHealthEnabled();
}

/** Store the person's choice explicitly, so it no longer follows the connection. */
export function setAppleHealthWaterWriteEnabled(on: boolean): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(APPLE_HEALTH_WATER_WRITE_KEY, on ? "true" : "false");
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(APPLE_HEALTH_WATER_WRITE_EVENT));
  return true;
}

/** True only on native iOS with a build whose plugin can save water. */
export function canWriteAppleHealthWater(): boolean {
  const plugin = nativePlugin();
  return !!plugin && typeof plugin.saveWater === "function";
}

/** Ask for dietary-water share access. A no-op outside native iOS or on an
 *  older build; a native failure reaches the caller so a settings screen can
 *  show its error state. */
export async function requestAppleHealthWaterAccess(): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.requestWaterAccess !== "function") return;
  await plugin.requestWaterAccess();
}

function hasAskedWaterAccess(): boolean {
  try {
    return window.localStorage.getItem(APPLE_HEALTH_WATER_ASKED_KEY) === "true";
  } catch {
    return false;
  }
}

function markWaterAccessAsked(): void {
  try {
    window.localStorage.setItem(APPLE_HEALTH_WATER_ASKED_KEY, "true");
  } catch {
    /* storage unavailable: the ask repeats next launch at worst */
  }
}

function readWrittenIds(): string[] {
  try {
    const raw = window.localStorage.getItem(APPLE_HEALTH_WATER_WRITTEN_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return [];
  }
}

function writeWrittenIds(ids: string[]): void {
  try {
    window.localStorage.setItem(APPLE_HEALTH_WATER_WRITTEN_KEY, JSON.stringify(ids.slice(-WRITTEN_CAP)));
  } catch {
    /* storage unavailable: this session simply forgets */
  }
}

function isWaterWritten(id: string): boolean {
  return readWrittenIds().includes(id);
}

function markWaterWritten(id: string): void {
  const ids = readWrittenIds().filter((x) => x !== id);
  ids.push(id);
  writeWrittenIds(ids);
}

function unmarkWaterWritten(id: string): void {
  writeWrittenIds(readWrittenIds().filter((x) => x !== id));
}

function localDayKeyOf(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** ISO-8601 sample timestamp for a water entry.
 *
 *  `entry.at` when it falls on `entry.date`'s local calendar day (Today's logs
 *  stay <= now and show immediately in Apple Health); otherwise noon local
 *  time on `entry.date`, so a past day lands mid-day. Never in the future. */
export function waterSampleTimestampIso(entry: Pick<WaterEntry, "date" | "at">, now: number = Date.now()): string {
  const at = typeof entry.at === "number" && Number.isFinite(entry.at) && entry.at > 0 ? entry.at : 0;
  const atDate = at > 0 ? new Date(at) : null;
  const atValid = atDate !== null && !Number.isNaN(atDate.getTime());

  let candidate: number;
  if (atValid && isValidKey(entry.date) && localDayKeyOf(atDate) === entry.date) {
    candidate = at;
  } else {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.date);
    if (match) {
      const noon = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0);
      candidate = Number.isNaN(noon.getTime()) ? now : noon.getTime();
    } else {
      candidate = atValid ? at : now;
    }
  }
  return new Date(Math.min(candidate, now)).toISOString();
}

async function callSaveWater(
  plugin: MikeHealthPlugin,
  payload: MikeHealthWaterPayload,
): Promise<MikeHealthWaterSaveResult | null> {
  try {
    return (await plugin.saveWater!(payload)) ?? null;
  } catch {
    return null;
  }
}

/** Mirror one logged entry to Health. Never throws. */
async function saveEntry(entry: WaterEntry): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin || typeof plugin.saveWater !== "function") return;

  const payload: MikeHealthWaterPayload = {
    syncIdentifier: `mike-water-${entry.id}`,
    syncVersion: allocateAppleHealthSyncVersion(`water-${entry.id}`),
    milliliters: entry.ml,
    timestampIso: waterSampleTimestampIso(entry),
  };

  let result = await callSaveWater(plugin, payload);
  // Not yet asked: show the sheet once per install (flag first, so a
  // dismissed sheet never loops), then retry the save one time.
  if (result?.status === "notDetermined" && !hasAskedWaterAccess()) {
    markWaterAccessAsked();
    try {
      await plugin.requestWaterAccess?.();
    } catch {
      /* quiet: the retry below still runs */
    }
    result = await callSaveWater(plugin, payload);
  }
  // "denied" (and any failure) is quiet: logging must never fail because of Health.
  if (result?.saved === true) markWaterWritten(entry.id);
}

/** Delete the Health sample for an undone entry, but only when this device
 *  wrote one. Runs even if the setting has since been turned off. Never throws. */
async function deleteEntry(entry: WaterEntry): Promise<void> {
  if (!isWaterWritten(entry.id)) return;
  const plugin = nativePlugin();
  if (plugin && typeof plugin.deleteWater === "function") {
    try {
      await plugin.deleteWater({ syncIdentifier: `mike-water-${entry.id}` });
    } catch {
      /* quiet */
    }
  }
  unmarkWaterWritten(entry.id);
}

let queue: Promise<void> = Promise.resolve();
let activeStop: (() => void) | null = null;

function enqueue(work: () => Promise<void>): void {
  // One queue, so an add followed immediately by Undo ends deleted, in order.
  queue = queue.then(() => work()).catch(() => undefined);
}

/** Start mirroring water logs to Apple Health. Returns the stop function.
 *  Calling start twice does not double-write: the second call returns the
 *  same stop. Never throws; no toasts, no surfaced errors. */
export function startAppleHealthWaterSync(): () => void {
  if (activeStop) return activeStop;
  if (typeof window === "undefined") return () => undefined;

  const onLog = (event: Event) => {
    const detail = (event as CustomEvent<HydrationLogDetail>).detail;
    if (!detail || typeof detail !== "object" || !detail.entry) return;
    if (detail.type === "add") {
      if (!isAppleHealthWaterWriteEnabled()) return;
      enqueue(() => saveEntry(detail.entry));
    } else if (detail.type === "remove") {
      enqueue(() => deleteEntry(detail.entry));
    }
  };

  window.addEventListener(HYDRATION_LOG_EVENT, onLog);
  const stop = () => {
    window.removeEventListener(HYDRATION_LOG_EVENT, onLog);
    if (activeStop === stop) activeStop = null;
  };
  activeStop = stop;
  return stop;
}
