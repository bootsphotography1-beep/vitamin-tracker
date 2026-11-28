import { useLayoutEffect, useRef, useState } from "react";
import { trackEvent } from "../../lib/analytics";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import "./mike-phase2-onboarding.css";

export interface FirstMealNameStepProps {
  /** Back to the welcome screen. */
  onBack: () => void;
  /** The name step is done — continue to Mike's look. */
  onNext: () => void;
}

/** The longest first name Mike keeps. */
const NAME_MAX = 40;

/** Control characters (C0 range and DEL) never belong in a name. */
function stripControlChars(raw: string): string {
  let out = "";
  for (const character of raw) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) continue;
    out += character;
  }
  return out;
}

/** Clean the typed name: no control characters, trimmed, capped. */
export function cleanFirstName(raw: string): string {
  return stripControlChars(raw).trim().slice(0, NAME_MAX).trim();
}

/**
 * The Doji-style name question (Phase 2 · Pillar 2A).
 *
 * One question, one line, one honest action. The name is optional: the
 * step says "Skip for now" and the flow continues either way, because a
 * greeting is a courtesy, not a condition.
 *
 * The name lives in the same local nutrition profile as everything else
 * the person has told Mike, under the same versioned key, and it is
 * sanitized at the storage boundary as well as here.
 */
export function FirstMealNameStep({ onBack, onNext }: FirstMealNameStepProps) {
  const { profile, update } = useNutritionProfile();
  const [name, setName] = useState(() => profile.firstName ?? "");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const hasName = cleanFirstName(name) !== "";

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = cleanFirstName(name);
    trackEvent("onboarding_step_completed", {
      step: "name",
      skipped: cleaned === "",
      has_name: cleaned !== "",
    });
    if (cleaned === "") {
      onNext();
      return;
    }
    const message = update({ ...profile, firstName: cleaned });
    if (message) {
      // The write failed: nothing is saved and the step stays put.
      setError(message);
      return;
    }
    setError(null);
    onNext();
  };

  const skip = () => {
    trackEvent("onboarding_step_completed", { step: "name", skipped: true, has_name: false });
    onNext();
  };

  return (
    <form className="fm2-screen" data-testid="fm-name-step" onSubmit={submit} noValidate>
      <div className="fm2-top">
        <button
          type="button"
          className="fm2-back"
          aria-label="Back"
          data-testid="fm-name-back"
          onClick={onBack}
        >
          <svg
            aria-hidden="true"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <div
          className="fm2-progress"
          role="progressbar"
          aria-label="Onboarding progress"
          aria-valuemin={1}
          aria-valuemax={4}
          aria-valuenow={1}
          aria-valuetext="Step 1 of 4: Your first name"
        >
          <span style={{ transform: "scaleX(0.12)" }} />
        </div>
        <span className="fm2-top-spacer" aria-hidden="true" />
      </div>

      <div className="fm2-editorial">
        <h1 className="fm2-title">What’s your first name?</h1>
        <div className="fm2-form">
          <input
            ref={inputRef}
            id="fm-first-name"
            className="fm2-input"
            data-testid="fm-first-name-input"
            type="text"
            inputMode="text"
            autoComplete="given-name"
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            maxLength={NAME_MAX}
            placeholder="First name"
            aria-label="First name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
          <span className="fm2-underline" aria-hidden="true" />
        </div>
        {error ? (
          <p className="fm2-error" role="alert" data-testid="fm-name-error">
            {error}
          </p>
        ) : null}
      </div>

      <div className="fm2-actions">
        <button
          type="submit"
          className={`fm2-primary${hasName ? " is-active" : ""}`}
          data-testid="fm-name-continue"
        >
          Continue
        </button>
        <button type="button" className="fm2-skip" data-testid="fm-name-skip" onClick={skip}>
          Skip for now
        </button>
      </div>
    </form>
  );
}
