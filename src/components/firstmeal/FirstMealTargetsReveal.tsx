import { useEffect, useState, type KeyboardEvent } from "react";
import { formatNumber, msg, useT } from "../../i18n";
import { cue } from "../../lib/sfx";
import { haptic } from "../../lib/haptics";
import { MEAL_FAMILY, familyColor, type NutrientFamily } from "../../lib/nutrientFamilies";
import { defaultMacroShares, effectiveMacroShares, macroGrams, type MacroSplit } from "../../lib/nutritionTargets";
import type { FirstMealResult } from "../../lib/firstMeal";
import { useReducedMotion } from "../motion/useReducedMotion";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import {
  MACRO_KEYS,
  sameGrams,
  sameShares,
  setGrams,
  setPercent,
  toPercentSplit,
  toShares,
  type MacroKey,
} from "../nutrition-setup/macroSplitEdit";
import { mealNoun } from "./firstMealFormat";
import { useCountUp } from "./MealNutrientRing";
import { BuildingYourDay } from "./BuildingYourDay";
import { transitionOnboarding } from "./transitionOnboarding";
import "../../styles/targets-v3.css";

export interface FirstMealTargetsRevealProps {
  /** The first meal: its name and colour carry into "Building your day". */
  result: FirstMealResult | null;
  onContinue: () => void;
  /** Label of the one button: "Keep it all" before an account, else "Open Today". */
  continueLabel: string;
  alreadyBuilt?: boolean;
}

const COUNT_MS = 1100;
const COUNT_DELAY_MS = 200;

/** One press moves protein or carbs 5 g. Fat moves 4 g: at 9 kcal a gram, that is the
 *  smallest step the other two can balance exactly. */
const MACRO_META: Record<MacroKey, { label: string; family: NutrientFamily; gramStep: number }> = {
  protein: { label: msg("Protein"), family: "sky", gramStep: 5 },
  carbohydrates: { label: msg("Carbs"), family: "sun", gramStep: 5 },
  totalFat: { label: msg("Fat"), family: "berry", gramStep: 4 },
};

type EditUnit = "pct" | "g";

/**
 * The end of the targets steps. First "Building your day" (a ring filling in
 * the nutrient colours, with a checklist), which hands over by itself to the
 * person's own day in numbers: the calories count up with a soft run of ticks
 * under the thumb and land on a success buzz; the recommended macro split sits
 * under them in both percent and grams, and either can be edited. The grams
 * always add up to the calories exactly, before and after every edit.
 *
 * Only shown when there are targets to show (see FirstMealFlow).
 */
export function FirstMealTargetsReveal({ result, onContinue, continueLabel, alreadyBuilt }: FirstMealTargetsRevealProps) {
  const t = useT();
  const [phase, setPhase] = useState<"building" | "reveal">(alreadyBuilt ? "reveal" : "building");
  const meal = result ? mealNoun(result.meal) : t("meal");
  const family: NutrientFamily = result ? MEAL_FAMILY[result.meal] : "sun";

  return (
    <div className="tv3-targets-root" data-tv3-fam={family} data-phase={phase}>
      <div className="fm-top onb-progress-header" data-onb-header>
        <OnboardingProgress chapter={3} fill={1} />
      </div>
      <div className="tv3-targets-step" key={phase}>
      {phase === "building" ? (
        <BuildingYourDay meal={meal} onDone={() => transitionOnboarding("forward", () => setPhase("reveal"), "targets")} />
      ) : (
        <TargetsRevealBody onContinue={onContinue} continueLabel={continueLabel} alreadyBuilt={alreadyBuilt} />
      )}
      </div>
    </div>
  );
}

function TargetsRevealBody({
  alreadyBuilt,
  onContinue,
  continueLabel,
}: Omit<FirstMealTargetsRevealProps, "result">) {
  const t = useT();
  const { profile, targets, coachEnabled, update } = useNutritionProfile();
  const reduced = useReducedMotion();
  const count = useCountUp(!alreadyBuilt && targets ? targets.energy : null, COUNT_MS, COUNT_DELAY_MS);
  const energy = alreadyBuilt ? targets?.energy : count;
  const total = targets?.energy ?? null;

  // The exact split: the person's own when they set one, else the goal's. Percents are its label,
  // grams its whole amounts, the same ones Today and Daily targets show.
  const [shares, setShares] = useState<MacroSplit>(() => effectiveMacroShares(profile, total ?? 0, total ? { coachEnabled } : null));
  const split = toPercentSplit(shares);
  const grams = total == null ? null : macroGrams(total, shares);
  const [unit, setUnit] = useState<EditUnit>("pct");
  const [editing, setEditing] = useState<MacroKey | null>(null);
  const [draft, setDraft] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);

  // Ticks while the number climbs (every 110 ms, easing out like the count),
  // then a success as it lands.
  useEffect(() => {
    if (alreadyBuilt) return;
    if (reduced || !targets) {
      cue("success");
      return;
    }
    const timers: number[] = [];
    for (let i = 1; i <= 8; i += 1) {
      const eased = 1 - Math.cbrt(1 - i / 9);
      timers.push(window.setTimeout(() => haptic("selection"), COUNT_DELAY_MS + eased * COUNT_MS));
    }
    timers.push(window.setTimeout(() => cue("success"), COUNT_DELAY_MS + COUNT_MS));
    return () => timers.forEach((id) => window.clearTimeout(id));
    // Once, when the reveal arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Keep a new split: shown now, and saved on the profile that Today and My
   *  Goals already read (`macroSplit`). A split equal to the goal's own is
   *  stored as no split at all. */
  const commit = (next: MacroSplit, recommended: MacroSplit) => {
    if (sameShares(next, shares)) return;
    setShares(next);
    setSaveError(update({ ...profile, macroSplit: sameShares(next, recommended) ? undefined : next }));
  };

  const gramsOf = (key: MacroKey) => grams?.[key] ?? 0;

  const apply = (key: MacroKey, value: number, as: EditUnit) => {
    if (total == null) return;
    // Typing the number that is already there is not an edit.
    if (Math.round(value) === (as === "pct" ? split[key] : gramsOf(key))) return;
    const recommended = defaultMacroShares(profile, total, { coachEnabled });
    if (as === "pct") {
      commit(toShares(setPercent(split, key, value)), recommended);
      return;
    }
    const next = setGrams(shares, key, value, total);
    // Coming back to the recommended grams is the recommended split again, round percents and all.
    commit(sameGrams(next, recommended, total) ? recommended : next, recommended);
  };

  const nudge = (key: MacroKey, direction: 1 | -1) => {
    haptic("selection");
    if (unit === "pct") apply(key, split[key] + direction, "pct");
    else apply(key, gramsOf(key) + direction * MACRO_META[key].gramStep, "g");
  };

  const finishEdit = (key: MacroKey, accept: boolean) => {
    if (accept) {
      const typed = Number(draft.replace(/[^\d.]/g, ""));
      if (draft.trim() !== "" && Number.isFinite(typed)) apply(key, typed, unit);
    }
    setEditing(null);
  };

  const onInputKey = (key: MacroKey) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finishEdit(key, true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finishEdit(key, false);
    }
  };

  return (
    <div className="fm-inner fm-targets tv3-reveal" data-testid="fm-targets-reveal">
      {targets ? (
        <>
          <h1 className="fm-targets-title" tabIndex={-1}>
            {t("Your daily targets")}
          </h1>
          <div className="fm-targets-hero tv3-reveal-hero">
            <p className="fm-targets-kcal" aria-hidden="true" data-testid="fm-targets-kcal">
              {energy == null ? "—" : formatNumber(Math.round(energy))}
            </p>
            <p className="ms-sr-only">{t("{count} calories a day", { count: formatNumber(targets.energy) })}</p>
            <p className="fm-targets-kcal-label">{t("calories a day")}</p>
          </div>

          <div className="tv3-macros" data-testid="fm-targets-macros" data-unit={unit}>
            <div className="tv3-macros-head">
              <div className="tv3-seg" role="group" aria-label={t("Edit macros as")}>
                <button
                  type="button"
                  className="tv3-seg-tab"
                  aria-pressed={unit === "pct"}
                  data-testid="fm-macros-unit-pct"
                  onClick={() => {
                    setEditing(null);
                    setUnit("pct");
                  }}
                >
                  %
                </button>
                <button
                  type="button"
                  className="tv3-seg-tab"
                  aria-pressed={unit === "g"}
                  data-testid="fm-macros-unit-g"
                  onClick={() => {
                    setEditing(null);
                    setUnit("g");
                  }}
                >
                  g
                </button>
              </div>
            </div>

            {MACRO_KEYS.map((key) => {
              const meta = MACRO_META[key];
              const macroLabel = t(meta.label);
              const primary = unit === "pct" ? `${split[key]}%` : `${formatNumber(gramsOf(key))} g`;
              const secondary = unit === "pct" ? `${formatNumber(gramsOf(key))} g` : `${split[key]}%`;
              const isEditing = editing === key;
              return (
                <div key={key} className="tv3-macro-row" data-macro={key} data-testid={`fm-macro-${key}`}>
                  <span className="tv3-macro-dot" style={{ background: familyColor(meta.family) }} aria-hidden="true" />
                  <span className="tv3-macro-name">{macroLabel}</span>
                  <span className="tv3-macro-secondary" data-testid={`fm-macro-${key}-secondary`}>{secondary}</span>
                  <div className="tv3-macro-edit">
                    <button
                      type="button"
                      className="tv3-macro-step"
                      aria-label={t("Less {macro}", { macro: macroLabel.toLowerCase() })}
                      data-testid={`fm-macro-${key}-less`}
                      onClick={() => nudge(key, -1)}
                    >
                      −
                    </button>
                    {isEditing ? (
                      <input
                        className="tv3-macro-input"
                        autoFocus
                        inputMode="decimal"
                        aria-label={t("{macro} in {unit}", { macro: macroLabel, unit: unit === "pct" ? t("percent") : t("grams") })}
                        data-testid={`fm-macro-${key}-input`}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={onInputKey(key)}
                        onBlur={() => finishEdit(key, true)}
                      />
                    ) : (
                      <button
                        type="button"
                        className="tv3-macro-value"
                        aria-label={t("{macro} {value}, edit", { macro: macroLabel, value: primary })}
                        data-testid={`fm-macro-${key}-value`}
                        onClick={() => {
                          setDraft(String(unit === "pct" ? split[key] : gramsOf(key)));
                          setEditing(key);
                        }}
                      >
                        {primary}
                      </button>
                    )}
                    <button
                      type="button"
                      className="tv3-macro-step"
                      aria-label={t("More {macro}", { macro: macroLabel.toLowerCase() })}
                      data-testid={`fm-macro-${key}-more`}
                      onClick={() => nudge(key, 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
            {saveError ? (
              <p className="fm-error" role="alert">
                {saveError}
              </p>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="fm-actions fm-targets-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-targets-continue"
          data-onb-cta
          data-sfx="advance"
          onClick={onContinue}
        >
          {continueLabel}
        </button>
      </div>
    </div>
  );
}
