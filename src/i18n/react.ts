/* React bindings: components read the language through useT() (or
 * useLocale()), which subscribes them to switches, so the whole screen
 * changes language in place with no reload and no lost state. */

import { Fragment, createElement, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { getLocale, getLocaleRevision, isDesktopShellActive, subscribeLocale } from "./store";
import { makeTranslate, type Translate } from "./translate";
import type { MessageValues } from "./message";
import type { LocaleCode } from "./locales";

export type RichTags = Readonly<Record<string, (chunk: string) => ReactNode>>;

export interface ReactTranslate extends Translate {
  /** Copy with inline markup: t.rich("Already have an account? <b>Sign in</b>", { b: (s) => <strong>{s}</strong> }). */
  rich(source: string, tags: RichTags, values?: MessageValues): ReactNode;
  /** rich() with a context, like ctx(). */
  richCtx(context: string, source: string, tags: RichTags, values?: MessageValues): ReactNode;
}

/** Splits "a <b>bold</b> c" into text and tag nodes (tags do not nest). */
export function renderRich(text: string, tags: RichTags): ReactNode {
  const parts: ReactNode[] = [];
  const pattern = /<([a-zA-Z][\w-]*)>([\s\S]*?)<\/\1>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const render = tags[match[1]];
    parts.push(createElement(Fragment, { key: key++ }, render ? render(match[2]) : match[2]));
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length === 1 && typeof parts[0] === "string" ? parts[0] : createElement(Fragment, null, ...parts);
}

const translators = new Map<string, ReactTranslate>();

function translatorFor(locale: LocaleCode, revision: string): ReactTranslate {
  const id = `${locale}|${revision}`;
  let translator = translators.get(id);
  if (!translator) {
    const base = makeTranslate(locale);
    translator = Object.assign(base, {
      rich: (source: string, tags: RichTags, values?: MessageValues) => renderRich(base(source, values), tags),
      richCtx: (context: string, source: string, tags: RichTags, values?: MessageValues) => renderRich(base.ctx(context, source, values), tags),
    }) as ReactTranslate;
    if (translators.size > 40) translators.clear();
    translators.set(id, translator);
  }
  return translator;
}

/** The active language, re-rendering the component when it changes. */
export function useLocale(): LocaleCode {
  useSyncExternalStore(subscribeLocale, getLocaleRevision, getLocaleRevision);
  return getLocale();
}

/** The translator for the active language. Its identity changes on a switch
 *  (or when a content bundle lands), so list it in memo and effect deps. */
export function useT(): ReactTranslate {
  const revision = useSyncExternalStore(subscribeLocale, getLocaleRevision, getLocaleRevision);
  const locale = getLocale();
  return useMemo(() => translatorFor(locale, revision), [locale, revision]);
}

/** False on the desktop/tablet shell, which stays in English for now: the
 *  language pickers hide there. */
export function useLanguageChoiceAvailable(): boolean {
  return !useSyncExternalStore(subscribeLocale, isDesktopShellActive, isDesktopShellActive);
}
