/* The onboarding language sheet: a greeting that rolls through every
 * language Mike speaks, then the list. Picking one crossfades the app (the
 * sheet included) into the new language, and the sheet slides away a beat
 * later. Loaded on demand from LanguagePill, so it adds nothing to the
 * launch chunk. */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LOCALES, localeInfo, useLocale, useT, type LocaleInfo } from "../../i18n";
import { MotionSheet } from "../motion/MotionSheet";
import { useReducedMotion } from "../motion/useReducedMotion";
import { LanguageList } from "./LanguageList";
import "../../styles/language.css";

/** How long the sheet stays up after a pick, so the crossfade reads first. */
const CLOSE_AFTER_PICK_MS = 260;
/** One greeting on screen, then it rolls up and the next rolls in. */
const GREETING_HOLD_MS = 1600;

export default function LanguageSheet({ open, onClose, resumed = false }: {
  open: boolean;
  onClose: () => void;
  /** Already up under the fast launch shell's pill: appear at rest, with no slide or row rise. */
  resumed?: boolean;
}) {
  const t = useT();
  const titleId = useId();
  const closeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  // A resumed sheet holds its transitions off for its first two frames, so it
  // takes its open pose without sliding in again.
  const [settling, setSettling] = useState(resumed);
  useEffect(() => {
    if (!settling) return;
    let inner = 0;
    const outer = window.requestAnimationFrame(() => {
      inner = window.requestAnimationFrame(() => setSettling(false));
    });
    return () => {
      window.cancelAnimationFrame(outer);
      window.cancelAnimationFrame(inner);
    };
  }, [settling]);
  const className = `lang-sheet${resumed ? " lang-sheet-resumed" : ""}${settling ? " lang-sheet-settling" : ""}`;
  return (
    <MotionSheet open={open} onClose={onClose} aria-labelledby={titleId} className={className} data-testid="language-sheet">
      <div className="lang-sheet-head">
        <GreetingTicker running={open} />
        <h2 id={titleId} className="lang-sheet-title">{t("Choose your language")}</h2>
        <p className="lang-sheet-sub">{t("You can change it anytime in Settings.")}</p>
      </div>
      <LanguageList
        variant="sheet"
        labelledBy={titleId}
        onChosen={() => {
          window.clearTimeout(closeTimer.current);
          closeTimer.current = window.setTimeout(onClose, CLOSE_AFTER_PICK_MS);
        }}
      />
    </MotionSheet>
  );
}

/** "Hello", "Hola", "Bonjour", ... starting with the current language. The
 *  outgoing word rolls up and fades while the next rolls in from below, on
 *  Mike's S-curve. Reduce Motion shows the current language's greeting, still. */
function GreetingTicker({ running }: { running: boolean }) {
  const reduced = useReducedMotion();
  const locale = useLocale();
  const greetings = useMemo<LocaleInfo[]>(() => {
    const first = localeInfo(locale);
    return [first, ...LOCALES.filter((info) => info.code !== first.code)];
  }, [locale]);
  const [step, setStep] = useState(0);

  useEffect(() => setStep(0), [locale]);
  useEffect(() => {
    if (!running || reduced) return;
    const timer = window.setInterval(() => setStep((value) => value + 1), GREETING_HOLD_MS);
    return () => window.clearInterval(timer);
  }, [running, reduced]);

  const current = greetings[step % greetings.length];
  const previous = step > 0 ? greetings[(step - 1) % greetings.length] : null;
  return (
    <div className="lang-greet" aria-hidden="true" data-motion={reduced ? "still" : "roll"}>
      {previous && !reduced ? (
        <span key={`out-${step}`} className="lang-greet-word" data-phase="out" lang={previous.code}>{previous.greeting}</span>
      ) : null}
      <span key={`in-${step}`} className="lang-greet-word" data-phase={step > 0 && !reduced ? "in" : "rest"} lang={current.code}>
        {current.greeting}
      </span>
    </div>
  );
}
