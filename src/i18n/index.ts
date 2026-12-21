/* Mike's localization. See ./translate.ts for how copy is written, and
 * docs/localization.md for adding strings and languages. */

export { t, msg, messageKey, makeTranslate, translateFor, type Translate, type MarkMessage } from "./translate";
export { useT, useLocale, useLanguageChoiceAvailable, renderRich, type ReactTranslate, type RichTags } from "./react";
export {
  LANGUAGE_STORAGE_KEY,
  deviceLocale,
  followDeviceLanguage,
  getAppLanguage,
  getLocale,
  initLocale,
  intlLocale,
  isDesktopShellActive,
  loadLocale,
  preferredLocale,
  savedLanguage,
  setAppLanguage,
  setDesktopShell,
  subscribeLocale,
} from "./store";
export { LOCALES, LOCALE_CODES, DEFAULT_LOCALE, localeInfo, isLocaleCode, matchLocale, resolveDeviceLocale, type LocaleCode, type LocaleInfo } from "./locales";
export { formatNumber, formatDate, formatList, formatRelativeDays, weekdayNames, monthNames, isEnglish, lowerInSentence } from "./format";
export type { MessageValues } from "./message";

/** The desktop/tablet shell (DesktopApp in App.tsx) shows at >= 768 px wide
 *  unless the viewport is a short touch screen (a phone in landscape). Read
 *  before the first render so that shell never flashes another language. */
export function isDesktopShellViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    const wide = window.matchMedia("(min-width: 768px)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const short = window.innerHeight > 0 && window.innerHeight < 550 && coarse;
    return wide && !short;
  } catch {
    return false;
  }
}
