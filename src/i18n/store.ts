/* The app language: which one is active, the loaded catalogues, and the
 * subscription React reads it through (./react.ts).
 *
 * - The person's choice is saved under LANGUAGE_STORAGE_KEY. With no choice
 *   saved, Mike follows the device's languages each launch (English when none
 *   of them is shipped).
 * - Catalogues are JSON bundles in ./locales, each split in two: "<code>.json"
 *   holds the interface copy and loads before the first paint; the bigger
 *   "<code>.content.json" (exercise steps, nutrient education) loads right
 *   after, and screens showing it re-render when it lands.
 * - The desktop and tablet shell (>= 768 px wide) is not localized yet: while
 *   it is on screen the effective language is English, so it renders exactly
 *   as it always has. The phone shell shows the chosen language. */

import { DEFAULT_LOCALE, LOCALE_CODES, intlTagFor, isLocaleCode, localeInfo, resolveDeviceLocale, type LocaleCode } from "./locales";

export const LANGUAGE_STORAGE_KEY = "mike:language:v1";

export type Catalog = Readonly<Record<string, string>>;

interface State {
  /** The language the phone shell shows (loaded and applied). */
  locale: LocaleCode;
  /** The desktop/tablet shell is on screen: the effective language is English. */
  desktopShell: boolean;
  /** Bumped whenever a catalogue part lands, so subscribers re-render. */
  revision: number;
}

let state: State = { locale: DEFAULT_LOCALE, desktopShell: false, revision: 0 };
const listeners = new Set<() => void>();
const catalogs = new Map<LocaleCode, Record<string, string>>();
const loadedParts = new Map<LocaleCode, Set<"core" | "content">>();
const inflight = new Map<string, Promise<void>>();
let deviceTagsOverride: readonly string[] | null = null;

type CatalogModule = { default: Record<string, string> };
const coreLoaders = import.meta.glob<CatalogModule>(["./locales/*.json", "!./locales/*.content.json"]);
const contentLoaders = import.meta.glob<CatalogModule>("./locales/*.content.json");

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: Partial<State>) {
  state = { ...state, ...next };
  emit();
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The language screens should render in right now (English on the desktop shell). */
export function getLocale(): LocaleCode {
  return state.desktopShell ? DEFAULT_LOCALE : state.locale;
}

/** The phone shell's language, whatever shell is showing. */
export function getAppLanguage(): LocaleCode {
  return state.locale;
}

/** A value that changes whenever anything a translation depends on changes. */
export function getLocaleRevision(): string {
  return `${getLocale()}:${state.revision}`;
}

export function isDesktopShellActive(): boolean {
  return state.desktopShell;
}

export function deviceLanguageTags(): readonly string[] {
  if (deviceTagsOverride) return deviceTagsOverride;
  if (typeof navigator === "undefined") return [];
  const list = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : navigator.language ? [navigator.language] : [];
  return list.filter((tag): tag is string => typeof tag === "string" && tag.length > 0);
}

/** Test hook: pretend the device prefers these languages (null restores the real list). */
export function setDeviceLanguageTagsForTests(tags: readonly string[] | null) {
  deviceTagsOverride = tags;
}

/** The language the device asks for, among the ones Mike ships. */
export function deviceLocale(): LocaleCode {
  return resolveDeviceLocale(deviceLanguageTags());
}

/** The saved choice, or null when the person has never picked one. */
export function savedLanguage(): LocaleCode | null {
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isLocaleCode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function saveLanguage(code: LocaleCode | null) {
  try {
    if (code === null) window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    else window.localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
  } catch {
    // Private mode or full storage: the choice still applies for this session.
  }
}

/** The language a launch should open in: the saved choice, else the device's. */
export function preferredLocale(): LocaleCode {
  return savedLanguage() ?? deviceLocale();
}

/** The Intl tag the effective language formats with ("fr-CA" on a Canadian French device). */
export function intlLocale(): string {
  return intlTagFor(getLocale(), deviceLanguageTags());
}

export function catalogFor(code: LocaleCode): Catalog | undefined {
  return catalogs.get(code);
}

function addCatalog(code: LocaleCode, part: "core" | "content", messages: Record<string, string>) {
  const existing = catalogs.get(code);
  catalogs.set(code, existing ? { ...existing, ...messages } : { ...messages });
  const parts = loadedParts.get(code) ?? new Set();
  parts.add(part);
  loadedParts.set(code, parts);
}

function loadPart(code: LocaleCode, part: "core" | "content"): Promise<void> {
  if (code === DEFAULT_LOCALE || loadedParts.get(code)?.has(part)) return Promise.resolve();
  const id = `${code}:${part}`;
  const pending = inflight.get(id);
  if (pending) return pending;
  const loaders = part === "core" ? coreLoaders : contentLoaders;
  const path = part === "core" ? `./locales/${code}.json` : `./locales/${code}.content.json`;
  const loader = loaders[path];
  if (!loader) return Promise.resolve();
  const promise = loader()
    .then((mod) => {
      addCatalog(code, part, mod.default ?? {});
      if (part === "content") setState({ revision: state.revision + 1 });
    })
    .catch(() => {
      // A missing or broken bundle leaves English showing; the next switch retries.
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, promise);
  return promise;
}

/** Loads a language's interface copy (and starts its content copy). */
export async function loadLocale(code: LocaleCode): Promise<void> {
  const core = loadPart(code, "core");
  void core.then(() => loadPart(code, "content"));
  await core;
}

/** Test hook: install a catalogue directly. */
export function registerCatalogForTests(code: LocaleCode, messages: Record<string, string>) {
  addCatalog(code, "core", messages);
  addCatalog(code, "content", {});
  setState({ revision: state.revision + 1 });
}

function applyDocumentLanguage() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const code = getLocale();
  root.lang = code === DEFAULT_LOCALE ? "en" : code;
  root.dir = "ltr";
  root.dataset.locale = code;
}

/** Called once before the first render: applies the launch language, waiting
 *  (briefly) for its interface copy so the first paint is already translated. */
export async function initLocale({ desktopShell = false, timeoutMs = 1500 }: { desktopShell?: boolean; timeoutMs?: number } = {}): Promise<void> {
  const target = preferredLocale();
  state = { ...state, desktopShell };
  if (target !== DEFAULT_LOCALE) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([loadLocale(target), timeout]);
    if (timer) clearTimeout(timer);
    if (loadedParts.get(target)?.has("core")) {
      state = { ...state, locale: target };
    } else {
      // Slow storage: open in English and switch the moment the copy lands.
      void loadLocale(target).then(() => {
        if (preferredLocale() === target) setState({ locale: target });
        applyDocumentLanguage();
      });
    }
  }
  applyDocumentLanguage();
  emit();
}

export type LocaleSwap = (apply: () => void) => Promise<void> | void;

/** Counts switch requests, so a slow bundle can never land over a later pick. */
let switchSequence = 0;

/** Switches the app language and saves the choice. `swap` wraps the moment
 *  the new copy is applied (the crossfade in ./transition.ts). When several
 *  picks overlap (quick taps), the last one wins whatever order their bundles
 *  arrive in. */
export async function setAppLanguage(code: LocaleCode, { persist = true, swap }: { persist?: boolean; swap?: LocaleSwap } = {}): Promise<void> {
  const request = ++switchSequence;
  if (persist) saveLanguage(code);
  await loadLocale(code);
  if (request !== switchSequence) return;
  if (state.locale === code) {
    applyDocumentLanguage();
    return;
  }
  const apply = () => {
    setState({ locale: code });
    applyDocumentLanguage();
  };
  if (swap && !state.desktopShell) await swap(apply);
  else apply();
}

/** Forgets the saved choice: the app follows the device language again. */
export async function followDeviceLanguage(options: { swap?: LocaleSwap } = {}): Promise<void> {
  saveLanguage(null);
  await setAppLanguage(deviceLocale(), { persist: false, swap: options.swap });
}

/** App.tsx reports which shell is on screen; the desktop shell stays English. */
export function setDesktopShell(desktop: boolean) {
  if (state.desktopShell === desktop) return;
  setState({ desktopShell: desktop });
  applyDocumentLanguage();
}

/** Test hook: back to a fresh English state. */
export function resetLocaleForTests() {
  state = { locale: DEFAULT_LOCALE, desktopShell: false, revision: 0 };
  catalogs.clear();
  loadedParts.clear();
  inflight.clear();
  deviceTagsOverride = null;
  applyDocumentLanguage();
  emit();
}

export { LOCALE_CODES, localeInfo };
