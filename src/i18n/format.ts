/* Locale-aware numbers, dates and lists for the active language (Intl).
 *
 * English keeps the exact formatting the app has always used (en-US), so the
 * English app and the desktop shell render unchanged. Other languages use the
 * device's own regional tag when it is the same language (fr-CA vs fr-FR). */

import { getLocale, intlLocale } from "./store";

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.ListFormat | Intl.RelativeTimeFormat>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.ListFormat | Intl.RelativeTimeFormat>(key: string, make: () => T): T {
  let value = cache.get(key) as T | undefined;
  if (!value) {
    value = make();
    if (cache.size > 200) cache.clear();
    cache.set(key, value);
  }
  return value;
}

/** True when the effective language is English (the source formatting applies). */
export function isEnglish(): boolean {
  return getLocale() === "en";
}

export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  const tag = intlLocale();
  return cached(`n|${tag}|${JSON.stringify(options)}`, () => new Intl.NumberFormat(tag, options)).format(value);
}

export function formatDate(value: Date | number, options: Intl.DateTimeFormatOptions): string {
  const tag = intlLocale();
  return cached(`d|${tag}|${JSON.stringify(options)}`, () => new Intl.DateTimeFormat(tag, options)).format(value);
}

export function formatList(items: readonly string[], options: Intl.ListFormatOptions = { type: "conjunction" }): string {
  const tag = intlLocale();
  if (typeof Intl.ListFormat !== "function") return items.join(", ");
  return cached(`l|${tag}|${JSON.stringify(options)}`, () => new Intl.ListFormat(tag, options)).format(items);
}

export function formatRelativeDays(days: number): string {
  const tag = intlLocale();
  return cached(`r|${tag}`, () => new Intl.RelativeTimeFormat(tag, { numeric: "auto" })).format(days, "day");
}

/** Short weekday names Sunday-first ("Sun".."Sat" in English). */
export function weekdayNames(width: "short" | "long" | "narrow" = "short"): string[] {
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => formatDate(new Date(2023, 0, 1 + i), { weekday: width }));
}

/** Month names January-first. */
export function monthNames(width: "short" | "long" = "short"): string[] {
  return Array.from({ length: 12 }, (_, i) => formatDate(new Date(2023, i, 15), { month: width }));
}

/** A word that sits mid-sentence ("Clear {meal}"): lowercased the way the
 *  English copy always was, except in German, where nouns keep their capital.
 *  Scripts without case (ja, ko, zh, hi) come back unchanged. Vitamin letters
 *  and codes ("D", "B12", "D3") and all-caps abbreviations ("EPA", "DHA") keep
 *  the capitals they were written with; a lone capital that starts the text
 *  ("A …") is a normal word and still lowercases. */
export function lowerInSentence(text: string): string {
  const code = getLocale();
  if (code === "de") return text;
  const lower = (word: string) => (code === "en" ? word.toLowerCase() : word.toLocaleLowerCase(intlLocale()));
  return text.replace(/[\p{L}\p{N}]+/gu, (word, offset: number) => {
    const keepsCaps = /^[A-Z]\d*$/.test(word) || /^[A-Z]{2,}$/.test(word);
    const loneCapitalAtStart = offset === 0 && /^[A-Z]$/.test(word);
    return keepsCaps && !loneCapitalAtStart ? word : lower(word);
  });
}
