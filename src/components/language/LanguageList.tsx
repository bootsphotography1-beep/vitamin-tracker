/* The language list both pickers share: the onboarding sheet and
 * Settings › Language. Each row shows a language in its own language, with
 * its name in the current language underneath ("Español" over "Spanish").
 *
 * Picking a row moves the check at once (an S-curve fade and scale), then the
 * whole app crossfades into the new language (../../i18n/transition.ts). No
 * reload, no lost state. */

import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  LOCALES,
  deviceLocale,
  followDeviceLanguage,
  intlLocale,
  localeInfo,
  savedLanguage,
  setAppLanguage,
  useLocale,
  useT,
  type LocaleCode,
} from "../../i18n";
import { crossfadeLocaleSwap } from "../../i18n/transition";
import { Icon } from "../ui/Icon";
import "../../styles/language.css";

/** A language, or "device": follow the phone's language (Settings only). */
export type LanguageChoice = LocaleCode | "device";

const displayNames = new Map<string, Intl.DisplayNames | null>();

/** The language's name in the current language ("Spanish", "espagnol"),
 *  capitalized for a list. Null where Intl.DisplayNames is missing. */
export function languageNameIn(code: LocaleCode, tag: string): string | null {
  try {
    if (typeof Intl.DisplayNames !== "function") return null;
    let names = displayNames.get(tag);
    if (names === undefined) {
      names = new Intl.DisplayNames([tag], { type: "language" });
      displayNames.set(tag, names);
    }
    const name = names?.of(code);
    if (!name || name.toLowerCase() === code.toLowerCase()) return null;
    return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
  } catch {
    return null;
  }
}

export interface LanguageListProps {
  /** Puts "Device language" first (Settings). */
  withDevice?: boolean;
  /** "sheet": roomier rows that rise in one after another as the sheet opens. */
  variant?: "sheet" | "settings";
  /** Called once the picked language is on screen. */
  onChosen?: (choice: LanguageChoice) => void;
  /** The id of the heading that names the list. */
  labelledBy?: string;
}

export function LanguageList({ withDevice = false, variant = "settings", onChosen, labelledBy }: LanguageListProps) {
  const t = useT();
  const locale = useLocale();
  const [following, setFollowing] = useState(() => savedLanguage() === null);
  const [pending, setPending] = useState<LanguageChoice | null>(null);
  const latest = useRef(0);

  const current: LanguageChoice = withDevice && following ? "device" : locale;
  const selected = pending ?? current;
  const tag = intlLocale();

  async function choose(choice: LanguageChoice) {
    if (choice === selected && pending === null) {
      onChosen?.(choice);
      return;
    }
    const request = ++latest.current;
    setPending(choice);
    try {
      if (choice === "device") await followDeviceLanguage({ swap: crossfadeLocaleSwap });
      else await setAppLanguage(choice, { swap: crossfadeLocaleSwap });
    } finally {
      if (request === latest.current) {
        setFollowing(choice === "device");
        setPending(null);
      }
    }
    if (request === latest.current) onChosen?.(choice);
  }

  const device = localeInfo(deviceLocale());
  let index = 0;
  return (
    <div
      className="lang-list"
      data-variant={variant}
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : t("Language")}
      aria-busy={pending !== null || undefined}
      data-testid="language-list"
    >
      {withDevice ? (
        <LanguageRow
          index={index++}
          checked={selected === "device"}
          title={t("Device language")}
          detail={<span lang={device.code}>{device.nativeName}</span>}
          testId="language-option-device"
          onPick={() => void choose("device")}
        />
      ) : null}
      {LOCALES.map((info) => {
        const local = languageNameIn(info.code, tag);
        const detail = local && local.toLowerCase() !== info.nativeName.toLowerCase() ? local : null;
        return (
          <LanguageRow
            key={info.code}
            index={index++}
            checked={selected === info.code}
            title={<span lang={info.code}>{info.nativeName}</span>}
            detail={detail}
            testId={`language-option-${info.code}`}
            onPick={() => void choose(info.code)}
          />
        );
      })}
    </div>
  );
}

function LanguageRow({ index, checked, title, detail, testId, onPick }: {
  index: number;
  checked: boolean;
  title: ReactNode;
  detail: ReactNode;
  testId: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      className="lang-row"
      data-testid={testId}
      style={{ "--lang-i": index } as CSSProperties}
      onClick={onPick}
    >
      <span className="lang-row-copy">
        <span className="lang-row-title">{title}</span>
        {detail ? <span className="lang-row-detail">{detail}</span> : null}
      </span>
      <span className="lang-row-check" aria-hidden="true">
        <Icon name="check" size={20} />
      </span>
    </button>
  );
}
