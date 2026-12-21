/* The language pill at the top of the first-launch welcome: a globe, the
 * current language's own name and a chevron. Tapping it opens the language
 * sheet. Hidden on the desktop/tablet shell, which stays in English. */

import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from "react";
import { localeInfo, useLanguageChoiceAvailable, useLocale, useT } from "../../i18n";
import { Icon } from "../ui/Icon";
import "../../styles/language.css";

const loadSheet = () => import("./LanguageSheet");
const LanguageSheet = lazy(loadSheet);

/* On a first launch the fast shell's welcome is swapped for the app's own
 * welcome once the app's code arrives (main.tsx, "hydrates in place"), which
 * mounts a new pill. The sheet's open state and the pill's intro live here,
 * outside the component, so a sheet opened before the swap stays up across it
 * and the pill does not play its entrance twice. */
let sheetOpen = false;
let introPlayed = false;
const sheetListeners = new Set<() => void>();

function setSheetOpen(next: boolean) {
  if (sheetOpen === next) return;
  sheetOpen = next;
  sheetListeners.forEach((listener) => listener());
}

function subscribeSheet(listener: () => void) {
  sheetListeners.add(listener);
  return () => {
    sheetListeners.delete(listener);
  };
}

const sheetSnapshot = () => sheetOpen;

export function LanguagePill() {
  const t = useT();
  const locale = useLocale();
  const available = useLanguageChoiceAvailable();
  const open = useSyncExternalStore(subscribeSheet, sheetSnapshot, sheetSnapshot);
  const [intro] = useState(() => !introPlayed);
  /** Mounted with the sheet already up: this pill took over from the fast shell's. */
  const [resumed, setResumed] = useState(() => sheetOpen);
  const [mounted, setMounted] = useState(() => sheetOpen);

  useEffect(() => {
    if (available) introPlayed = true;
  }, [available]);

  // Fetch the sheet while the person reads the welcome, so the first tap opens it at once.
  useEffect(() => {
    if (!available) return;
    const timer = window.setTimeout(() => void loadSheet().catch(() => undefined), 1200);
    return () => window.clearTimeout(timer);
  }, [available]);

  if (!available) return null;
  const info = localeInfo(locale);
  return (
    <>
      <button
        type="button"
        className="lang-pill"
        data-testid="language-pill"
        data-intro={intro ? undefined : "played"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Language: {language}", { language: info.nativeName })}
        onPointerDown={() => void loadSheet().catch(() => undefined)}
        onClick={() => {
          setMounted(true);
          setSheetOpen(true);
        }}
      >
        <Icon name="globe" size={16} />
        <span className="lang-pill-name" lang={info.code}>{info.nativeName}</span>
        <Icon name="chevronDown" size={16} className="lang-pill-chevron" />
      </button>
      {mounted ? (
        <Suspense fallback={null}>
          <LanguageSheet
            open={open}
            resumed={resumed}
            onClose={() => {
              setResumed(false);
              setSheetOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
