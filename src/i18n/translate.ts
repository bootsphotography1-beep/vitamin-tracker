/* t(): English source text in, the active language's text out.
 *
 *   t("Daily targets")
 *   t("Hi {name}", { name })
 *   t("{count, plural, one {# food} other {# foods}}", { count })
 *   t.ctx("muscle", "Back")      // same English, different meaning
 *
 * The English text is the key, so English needs no catalogue, a string that
 * has not been translated yet simply shows in English, and the code still
 * reads in plain English. scripts/i18n/extract.mjs collects every literal
 * passed to t / t.ctx / t.rich / msg into src/i18n/source.json.
 *
 * Strings that live in data (a constant table, a model file) are marked with
 * msg("...") where they are written and passed through t(value) where they are
 * shown, so they still change language live. */

import { formatMessage, type MessageValues } from "./message";
import { catalogFor, getLocale, intlLocale } from "./store";
import type { LocaleCode } from "./locales";

/** Separates a disambiguating context from the English text in catalogue keys (gettext's EOT). */
export const CONTEXT_SEPARATOR = "\u0004";

export function messageKey(source: string, context?: string): string {
  return context ? `${context}${CONTEXT_SEPARATOR}${source}` : source;
}

function stripContext(key: string): string {
  const at = key.indexOf(CONTEXT_SEPARATOR);
  return at === -1 ? key : key.slice(at + 1);
}

/** Looks up and formats one message for a language. */
export function translateFor(locale: LocaleCode, key: string, values?: MessageValues): string {
  const source = stripContext(key);
  const tag = locale === getLocale() ? intlLocale() : locale === "en" ? "en-US" : locale;
  if (locale !== "en") {
    const translated = catalogFor(locale)?.[key];
    if (translated) {
      const out = formatMessage(translated, values, tag);
      if (out !== null) return out;
    }
  }
  return formatMessage(source, values, "en-US") ?? source;
}

export interface Translate {
  (source: string, values?: MessageValues): string;
  /** The same English with a different meaning ("Back" the muscle vs "Back" the button). */
  ctx(context: string, source: string, values?: MessageValues): string;
  /** The language this translator renders in. */
  readonly locale: LocaleCode;
}

export function makeTranslate(locale: LocaleCode): Translate {
  const fn = ((source: string, values?: MessageValues) => translateFor(locale, source, values)) as Translate;
  fn.ctx = (context: string, source: string, values?: MessageValues) => translateFor(locale, messageKey(source, context), values);
  Object.defineProperty(fn, "locale", { value: locale, enumerable: true });
  return fn;
}

/** Translates with whatever language is active at call time. Inside a React
 *  component prefer `const t = useT()`, which also re-renders on a switch. */
export const t: Translate = (() => {
  const fn = ((source: string, values?: MessageValues) => translateFor(getLocale(), source, values)) as Translate;
  fn.ctx = (context: string, source: string, values?: MessageValues) => translateFor(getLocale(), messageKey(source, context), values);
  Object.defineProperty(fn, "locale", { get: getLocale, enumerable: true });
  return fn;
})();

/** Marks English text written in data so the extractor collects it. Returns
 *  the text unchanged: show it with t(value). */
export interface MarkMessage {
  <S extends string>(source: S): S;
  /** A marked message with a context; returns the catalogue key (pass it to t()). */
  ctx(context: string, source: string): string;
}

export const msg: MarkMessage = (() => {
  const fn = (<S extends string>(source: S): S => source) as MarkMessage;
  fn.ctx = (context: string, source: string) => messageKey(source, context);
  return fn;
})();
