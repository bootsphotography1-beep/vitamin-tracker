import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { trackEvent } from "../../lib/analytics";
import { MikeMascot } from "../motion/MikeMascot";
import { useMikeCustomizationOptional } from "../../state/MikeCustomizationContext";
import { MIKE_STARTER_THEMES } from "../../lib/mikeCustomization";
import { readCustomizationSnapshot, writeOnboardingCustomization } from "./mikeCustomizationStore";
import "./mike-phase2-onboarding.css";

export interface FirstMealCustomizeMikeProps {
  /** Back to the name step. */
  onBack: () => void;
  /** The look is chosen — continue to the nutrition setup. */
  onNext: () => void;
}

/** The starter themes, in the order the picker shows them. */
const THEME_ORDER = ["classic", "ember", "tide", "harvest", "sage"] as const;

type StarterTheme = (typeof MIKE_STARTER_THEMES)[number];
type ThemeId = StarterTheme["id"];

/** The theme colors, handed to CSS as custom properties. */
function themeVars(theme: StarterTheme): CSSProperties {
  return {
    "--mike-theme-accent": theme.accent,
    "--mike-theme-tint-light": theme.pillTintLight,
    "--mike-theme-tint-dark": theme.pillTintDark,
  } as CSSProperties;
}

/** The starter themes, ordered the way the picker shows them. */
function orderedStarters(): StarterTheme[] {
  const known = THEME_ORDER.map((id) =>
    MIKE_STARTER_THEMES.find((theme) => theme.id === id),
  ).filter((theme): theme is StarterTheme => Boolean(theme));
  const rest = MIKE_STARTER_THEMES.filter(
    (theme) => !known.some((entry) => entry.id === theme.id),
  );
  return [...known, ...rest];
}

/**
 * The Abode-style look picker (Phase 2 · Pillar 2B · onboarding half).
 *
 * Five free starter themes, no gems, no unlock flow: the picker only ever
 * offers what the person can have right now. The chosen theme is saved
 * with the rest of Mike's appearance and marked as "onboarding customized",
 * so the wardrobe knows Mike has already been dressed once.
 *
 * The pills are staggered the way Abode staggers them — two, one in the
 * middle, two — and the selected one gains a double ring while Mike pops
 * out over its top-left corner.
 */
export function FirstMealCustomizeMike({ onBack, onNext }: FirstMealCustomizeMikeProps) {
  const customization = useMikeCustomizationOptional();
  const starters = useMemo(orderedStarters, []);
  const pillRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const priorTheme = useRef<string | undefined>(undefined);
  const previewStarted = useRef(false);
  const committed = useRef(false);
  const previewTheme = (id: ThemeId) => {
    if (typeof document === "undefined") return;
    if (!previewStarted.current) {
      priorTheme.current = document.documentElement.dataset.mikeTheme;
      previewStarted.current = true;
    }
    document.documentElement.dataset.mikeTheme = id;
  };
  const restorePreview = () => {
    if (!previewStarted.current || committed.current || typeof document === "undefined") return;
    if (priorTheme.current === undefined) delete document.documentElement.dataset.mikeTheme;
    else document.documentElement.dataset.mikeTheme = priorTheme.current;
    previewStarted.current = false;
  };
  useEffect(() => () => restorePreview(), []);

  const [selected, setSelected] = useState<ThemeId>(() => {
    const stored = customization?.state.appearance.themeId
      ?? readCustomizationSnapshot().themeId;
    const match = starters.find((theme) => theme.id === stored);
    return (match ?? starters[0]).id as ThemeId;
  });

  const selectedTheme = starters.find((theme) => theme.id === selected) ?? starters[0];

  const rows: StarterTheme[][] = starters.length >= 5
    ? [starters.slice(0, 2), starters.slice(2, 3), starters.slice(3, 5)]
    : [starters];

  const choose = (theme: StarterTheme) => {
    setSelected(theme.id as ThemeId);
    previewTheme(theme.id as ThemeId);
    trackEvent("onboarding_step_completed", {
      step: "customize_mike",
      skipped: false,
      theme: theme.id,
    });
  };

  /** Arrow keys move between the theme pills, like a radio group should. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const index = starters.findIndex((theme) => theme.id === selected);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const next = (index + step + starters.length) % starters.length;
    const nextTheme = starters[next];
    setSelected(nextTheme.id as ThemeId);
    previewTheme(nextTheme.id as ThemeId);
    pillRefs.current[next]?.focus();
  };

  const advance = () => {
    previewTheme(selected as ThemeId);
    committed.current = true;
    if (customization) customization.customizeOnboarding(selected as ThemeId);
    else writeOnboardingCustomization(selected as ThemeId);
    onNext();
  };

  return (
    <div className="fm2-screen" data-testid="fm-customize-mike">
      <div className="fm2-top">
        <button
          type="button"
          className="fm2-back"
          aria-label="Back"
          data-testid="fm-customize-back"
          onClick={() => { restorePreview(); onBack(); }}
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
          aria-valuenow={2}
          aria-valuetext="Step 2 of 4: Choose Mike's look"
        >
          <span style={{ transform: "scaleX(0.24)" }} />
        </div>
        <span className="fm2-top-spacer" aria-hidden="true" />
      </div>

      <div className="fm2-customize-head">
        <h1 className="fm2-customize-title">Choose Mike’s look &amp; theme</h1>
        <p className="fm2-subtitle">Your app theme matches Mike. Earn gems by tracking to unlock outfits &amp; more.</p>
      </div>

      <div className="fm2-stage" style={themeVars(selectedTheme)}>
        <span className="fm2-stage-figure" data-mike-theme={selectedTheme.id}>
          <MikeMascot size={104} pose="smile" variant="stage" appearanceOverride={{ themeId: selectedTheme.id }} />
        </span>
      </div>

      <div
        className="fm2-pill-rows"
        role="radiogroup"
        aria-label="Mike’s look"
        onKeyDown={onKeyDown}
      >
        {rows.map((row, rowIndex) => (
          <div className="fm2-pill-row" key={`row-${rowIndex}`}>
            {row.map((theme) => {
              const isSelected = theme.id === selected;
              return (
                <button
                  key={theme.id}
                  ref={(node) => {
                    pillRefs.current[starters.indexOf(theme)] = node;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  className={`fm2-pill${isSelected ? " is-selected" : ""}`}
                  data-testid={`mike-theme-pill-${theme.id}`}
                  data-mike-pop={isSelected ? "true" : undefined}
                  style={themeVars(theme)}
                  onClick={() => choose(theme)}
                >
                  <span className="fm2-pill-mascot" aria-hidden="true">
                    <MikeMascot size={28} pose="smile" appearanceOverride={{ themeId: theme.id }} />
                  </span>
                  <span className="fm2-pill-label">{theme.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="fm2-actions">
        <button
          type="button"
          className="fm2-primary is-active"
          data-testid="fm-customize-next"
          onClick={advance}
        >
          Next
        </button>
      </div>
    </div>
  );
}
