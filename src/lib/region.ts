/** The app region: the one country Mike uses for every region-dependent
 *  default (nutrition label format, glucose unit, weight units), with an
 *  optional manual override from Settings › Region.
 *
 *  Mike never uses GPS or the network for this. The detected region comes
 *  from the device's locale tags only, exactly as each consumer detected it
 *  before this module existed, so with no override set every behaviour is
 *  byte-for-byte what it was. Language choice, date formatting and
 *  local-time/day-boundary logic deliberately do NOT read this module.
 *
 *  The override is a device preference like the language choice: it lives in
 *  localStorage under "mike:region:v1", is not part of the sync documents
 *  registry and is not included in exports. When storage is blocked (private
 *  browsing) the choice still applies for the session, and `storage` events
 *  from other tabs are honoured. */

import { useSyncExternalStore } from "react";

export const REGION_STORAGE_KEY = "mike:region:v1";
export const REGION_EVENT = "mike:region-changed";

/** Every ISO 3166-1 alpha-2 code, so the picker can list all countries. */
export const REGION_CODES: readonly string[] = [
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ",
  "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS",
  "BT", "BV", "BW", "BY", "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN",
  "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DJ", "DK", "DM", "DO", "DZ", "EC", "EE",
  "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR", "GA", "GB", "GD", "GE", "GF",
  "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY", "HK", "HM",
  "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS", "IT", "JE", "JM",
  "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC",
  "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK",
  "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ", "NA",
  "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ", "OM", "PA", "PE", "PF", "PG",
  "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS", "RU", "RW",
  "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS",
  "ST", "SV", "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO",
  "TR", "TT", "TV", "TW", "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI",
  "VN", "VU", "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW",
];

const REGION_CODE_SET = new Set(REGION_CODES);

/** True for a valid ISO 3166-1 alpha-2 code (uppercase). */
export function isRegionCode(value: unknown): value is string {
  return typeof value === "string" && REGION_CODE_SET.has(value);
}

/** The region part of a BCP 47 locale tag, or "" when it has none.
 *
 *  A tag without an explicit region ("en") says nothing about the person's
 *  region, so it never counts: only an explicit region is returned. This is
 *  the same detection `train/units.ts` always used. */
export function regionFromLocaleTag(tag: string | undefined | null): string {
  if (!tag) return "";
  try {
    const Locale = (Intl as unknown as { Locale?: new (tag: string) => { region?: string; maximize?: () => { region?: string } } }).Locale;
    if (Locale) {
      const locale = new Locale(tag);
      if (locale.region) return locale.region.toUpperCase();
      return "";
    }
  } catch {
    // Malformed tag: fall through to the manual parse.
  }
  const match = /^[a-z]{2,3}(?:[-_][A-Za-z]{4})?[-_]([A-Za-z]{2}|\d{3})(?:$|[-_])/.exec(tag);
  return match ? match[1].toUpperCase() : "";
}

/** The device's region, read from its locale tags with no permission and no
 *  network: navigator.languages, then navigator.language, then the Intl
 *  default locale. "" when no tag carries an explicit region. */
export function detectedRegion(): string {
  const tags: string[] = [];
  try {
    if (typeof navigator !== "undefined") {
      if (Array.isArray(navigator.languages)) tags.push(...navigator.languages);
      if (navigator.language) tags.push(navigator.language);
    }
  } catch { /* No navigator: fall back to Intl. */ }
  try {
    tags.push(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch { /* Intl is always there in practice. */ }
  for (const tag of tags) {
    const region = regionFromLocaleTag(tag);
    if (region) return region;
  }
  return "";
}

/** The session copy of the override, kept when storage is blocked. */
let sessionOverride: string | null = null;
/** True when the last choice could not be written (blocked or full storage),
 *  so what storage holds is out of date and the session copy wins. */
let sessionOnly = false;

/** The manual override, or null when the app follows the detected region.
 *  An invalid stored value is ignored (treated as no override). */
export function regionOverride(): string | null {
  if (sessionOnly) return sessionOverride;
  try {
    const stored = window.localStorage.getItem(REGION_STORAGE_KEY);
    return isRegionCode(stored) ? stored : null;
  } catch {
    // Storage blocked (private browsing): the session choice still applies.
    return sessionOverride;
  }
}

/** The region every region-dependent default reads: the override when one is
 *  set, otherwise the detected region ("" when the device gives none). */
export function appRegion(): string {
  return regionOverride() ?? detectedRegion();
}

type RegionListener = () => void;
const listeners = new Set<RegionListener>();

function emit(): void {
  for (const listener of Array.from(listeners)) listener();
}

function readStoredIntoSession(): void {
  sessionOnly = false;
  try {
    const stored = window.localStorage.getItem(REGION_STORAGE_KEY);
    sessionOverride = isRegionCode(stored) ? stored : null;
  } catch {
    sessionOverride = null;
  }
}

/** Set the override (an ISO alpha-2 code) or clear it (null) to follow the
 *  detected region again. Invalid codes clear the override. */
export function setRegionOverride(code: string | null): void {
  const next = code !== null && isRegionCode(code) ? code : null;
  sessionOverride = next;
  sessionOnly = false;
  try {
    if (next === null) window.localStorage.removeItem(REGION_STORAGE_KEY);
    else window.localStorage.setItem(REGION_STORAGE_KEY, next);
  } catch {
    // Storage blocked or full: the session copy above still applies this session.
    sessionOnly = true;
  }
  emit();
  try {
    window.dispatchEvent(new CustomEvent(REGION_EVENT));
  } catch { /* no window */ }
}

/** Subscribe to region changes (this tab's sets and other tabs' storage
 *  events). Returns the unsubscribe function. */
export function subscribeRegion(listener: RegionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key !== null && event.key !== REGION_STORAGE_KEY) return;
    if (event.storageArea && event.storageArea !== window.localStorage) return;
    readStoredIntoSession();
    emit();
  });
}

/** The app region as a React value: re-renders when the override changes in
 *  this tab or another one. */
export function useAppRegion(): string {
  return useSyncExternalStore(subscribeRegion, appRegion, appRegion);
}

/** The localized country name for a region code ("Germany"), or the code
 *  itself when Intl.DisplayNames is unavailable. `localeTag` is the app
 *  language's Intl tag (i18n's intlLocale()). */
export function regionDisplayName(code: string, localeTag: string): string {
  try {
    const names = new Intl.DisplayNames([localeTag], { type: "region" });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}
