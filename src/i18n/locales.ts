/* The languages Mike ships in, and how a device's language list maps onto them.
 *
 * English is the source language: every message in the code is written in
 * English and doubles as its own lookup key (see ./index.ts), so English needs
 * no catalogue at all. Every other language is a lazily loaded JSON bundle in
 * ./locales, so none of them adds a byte to the launch chunk. */

export const LOCALE_CODES = ["en", "es", "fr", "de", "pt-BR", "it", "ja", "ko", "zh-Hans", "hi", "nl", "pl", "tr", "sv"] as const;

export type LocaleCode = (typeof LOCALE_CODES)[number];

export interface LocaleInfo {
  code: LocaleCode;
  /** The language's name in its own language: what the pickers show. */
  nativeName: string;
  /** The English name, shown under the native one for anyone helping someone else. */
  englishName: string;
  /** The BCP 47 tag Intl formats with when the device's region does not say better. */
  intl: string;
  /** "Hello" in the language, for the picker's greeting loop. */
  greeting: string;
}

export const LOCALES: readonly LocaleInfo[] = [
  { code: "en", nativeName: "English", englishName: "English", intl: "en-US", greeting: "Hello" },
  { code: "es", nativeName: "Español", englishName: "Spanish", intl: "es", greeting: "Hola" },
  { code: "fr", nativeName: "Français", englishName: "French", intl: "fr", greeting: "Bonjour" },
  { code: "de", nativeName: "Deutsch", englishName: "German", intl: "de", greeting: "Hallo" },
  { code: "pt-BR", nativeName: "Português (Brasil)", englishName: "Portuguese (Brazil)", intl: "pt-BR", greeting: "Olá" },
  { code: "it", nativeName: "Italiano", englishName: "Italian", intl: "it", greeting: "Ciao" },
  { code: "ja", nativeName: "日本語", englishName: "Japanese", intl: "ja", greeting: "こんにちは" },
  { code: "ko", nativeName: "한국어", englishName: "Korean", intl: "ko", greeting: "안녕하세요" },
  { code: "zh-Hans", nativeName: "简体中文", englishName: "Chinese (Simplified)", intl: "zh-Hans", greeting: "你好" },
  { code: "hi", nativeName: "हिन्दी", englishName: "Hindi", intl: "hi", greeting: "नमस्ते" },
  { code: "nl", nativeName: "Nederlands", englishName: "Dutch", intl: "nl", greeting: "Hallo" },
  { code: "pl", nativeName: "Polski", englishName: "Polish", intl: "pl", greeting: "Cześć" },
  { code: "tr", nativeName: "Türkçe", englishName: "Turkish", intl: "tr", greeting: "Merhaba" },
  { code: "sv", nativeName: "Svenska", englishName: "Swedish", intl: "sv", greeting: "Hej" },
];

export const DEFAULT_LOCALE: LocaleCode = "en";

const BY_CODE = new Map<string, LocaleInfo>(LOCALES.map((info) => [info.code.toLowerCase(), info]));

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === "string" && (LOCALE_CODES as readonly string[]).includes(value);
}

export function localeInfo(code: LocaleCode): LocaleInfo {
  return BY_CODE.get(code.toLowerCase()) ?? LOCALES[0];
}

/** One device language tag ("fr-CA", "zh-Hant-TW", "pt_PT") to the language
 *  Mike ships for it, or null when Mike has nothing close enough.
 *
 *  Portuguese of any region gets Brazilian Portuguese. Chinese written in
 *  Traditional characters (Hant, or Taiwan, Hong Kong and Macau without a
 *  script) is not matched: Simplified would read as foreign there, so those
 *  devices fall through to their next language, then English. */
export function matchLocale(tag: string): LocaleCode | null {
  const clean = tag.trim().replace(/_/g, "-");
  if (!clean) return null;
  const parts = clean.toLowerCase().split("-");
  const language = parts[0];
  if (language === "zh") {
    const traditional = parts.includes("hant") ||
      (!parts.includes("hans") && parts.some((part) => part === "tw" || part === "hk" || part === "mo"));
    return traditional ? null : "zh-Hans";
  }
  if (language === "pt") return "pt-BR";
  const exact = BY_CODE.get(clean.toLowerCase());
  if (exact) return exact.code;
  const byLanguage = BY_CODE.get(language);
  return byLanguage ? byLanguage.code : null;
}

/** The first of the device's languages (most preferred first) that Mike ships. */
export function resolveDeviceLocale(tags: readonly string[]): LocaleCode {
  for (const tag of tags) {
    const match = matchLocale(tag);
    if (match) return match;
  }
  return DEFAULT_LOCALE;
}

/** The tag Intl should format with for `code`: the device's own tag when it is
 *  the same language (so a Canadian French device gets fr-CA dates and numbers),
 *  else the language's default. */
export function intlTagFor(code: LocaleCode, deviceTags: readonly string[]): string {
  if (code === "en") {
    // English keeps the app's long-standing en-US formatting everywhere.
    return "en-US";
  }
  for (const tag of deviceTags) {
    if (matchLocale(tag) === code) {
      try {
        const [canonical] = Intl.getCanonicalLocales(tag.replace(/_/g, "-"));
        if (canonical) return canonical;
      } catch {
        // An odd tag: fall back to the language default below.
      }
    }
  }
  return localeInfo(code).intl;
}
