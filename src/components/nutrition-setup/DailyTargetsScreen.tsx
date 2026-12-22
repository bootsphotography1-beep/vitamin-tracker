import { MACRO_COLORS } from "../../lib/macroColors";
import { MoPageHead } from "../more/MoreUi";
import { useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { formatList, t, useT } from "../../i18n";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { useUndoToast } from "../motion/UndoToast";
import { Icon } from "../ui/Icon";
import { haptic } from "../../lib/haptics";
import { groupThousands } from "../../lib/format";
import {
  ACTIVITY_OPTIONS,
  GENERAL_REFERENCE_KCAL,
  NUTRITION_ESTIMATE_NOTICE,
  recommendedCaloriesByActivity,
  resolveEnergyTarget,
  type ActivityLevel,
  type MacroSplit,
} from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import { MACRO_KEYS, gramsFor, type MacroKey, type PercentSplit } from "./macroSplitEdit";
import {
  MACRO_LABELS,
  MACRO_PRESETS,
  cleanTyped,
  convertDraft,
  draftFromSplit,
  effectiveSplit,
  evaluateEditor,
  gramsRoundTrip,
  percentsToShares,
  presetIdFor,
  recommendedPercents,
  shareToStore,
  type EditorDraft,
  type EditorUnit,
} from "./dailyTargetsModel";
import "../../styles/daily-targets.css";

/** Daily targets (Profile › Daily targets): the calorie goal and the macro split.
 *
 *  The split lives in ONE place, `profile.macroSplit`, which `estimateNutritionTargets` reads for every macro
 *  target (Today, My Goals, Mike). This screen only writes it through the profile hook's `update`, and a split
 *  equal to the goal's own is stored as no split. Nothing here is sent anywhere.
 *
 *  Three levels, all inside this component: the summary, the preset picker and the custom editor. */
export interface DailyTargetsScreenProps {
  onClose: () => void;
  /** Open My Goals, where the calorie goal is edited. */
  onOpenGoals: () => void;
}

type View = "summary" | "presets" | "custom";

/** The approved macro colours (Figma 225:2): one shared source with Today and the Trends donut. */
const MACRO_COLOR: Record<MacroKey, string> = MACRO_COLORS;

export function DailyTargetsScreen({ onClose, onOpenGoals }: DailyTargetsScreenProps) {
  const t = useT();
  const { dispatch } = useAppState();
  const { profile, update, effectiveActivity, appleHealthActivity, activityOverrideEnabled } = useNutritionProfile();
  const { showUndoToast } = useUndoToast();
  const [view, setView] = useState<View>("summary");
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const profileRef = useRef<NutritionProfile>(profile);
  profileRef.current = profile;

  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [view]);

  const trackOnly = profile.goal === "track-only";
  const resolution = resolveEnergyTarget(profile, effectiveActivity);
  // With no calorie goal to calculate, the split still works against the general reference energy Today uses.
  const energy = resolution.energy ?? GENERAL_REFERENCE_KCAL;
  const split = effectiveSplit(profile);
  const presetId = presetIdFor(split);
  const ownDefault = recommendedPercents(profile.goal);
  const isDefault = profile.macroSplit === undefined;

  /** Store a new split (or none) on the profile. Returns true when it was saved. */
  const store = (next: MacroSplit | undefined): boolean => {
    const message = update({ ...profileRef.current, macroSplit: next });
    setError(message);
    return message === null;
  };

  const applyPercents = (next: PercentSplit) => {
    haptic("selection");
    store(shareToStore(percentsToShares(next), profile.goal));
  };

  const reset = () => {
    if (isDefault) return;
    const previous = profileRef.current.macroSplit;
    if (!store(undefined)) return;
    haptic("light");
    showUndoToast({
      message: t("Targets reset"),
      variant: "wide",
      onUndo: () => {
        store(previous);
      },
    });
  };

  const goalDetail = resolution.basis === "manual"
    ? t("Your own goal")
    : resolution.basis === "personalized"
      ? t("Estimated from your details")
      : t("General reference");

  // ── What each activity level recommends (same estimator, never a second formula) ──
  const recommendations = recommendedCaloriesByActivity(profile);
  const appleHealthDecides = activityOverrideEnabled && appleHealthActivity != null;
  const activityInEffect = effectiveActivity ?? profile.activity ?? null;
  const manualGoal = resolution.basis === "manual";
  const missingFields: string[] = [];
  if (profile.age == null) missingFields.push(t("age"));
  if (profile.heightCm == null) missingFields.push(t("height"));
  if (profile.weightKg == null) missingFields.push(t("weight"));
  // All filled in but unusable (out of range): ask for the same three again.
  if (!missingFields.length) missingFields.push(t("age"), t("height"), t("weight"));

  const chooseActivity = (activity: ActivityLevel) => {
    // Apple Health is in charge: say so instead of letting a tap do nothing.
    if (appleHealthDecides) {
      dispatch({
        type: "toast",
        toast: { kind: "info", message: t("Apple Health is setting your activity right now.") },
      });
      return;
    }
    haptic("selection");
    setError(update({ ...profileRef.current, activity, activitySource: "manual" }));
  };

  /** Leave a manual goal for the recommendation of the level in effect, with Undo. */
  const applyRecommended = () => {
    if (!recommendations || !activityInEffect) return;
    const kcal = recommendations[activityInEffect];
    const previous = {
      calorieMode: profileRef.current.calorieMode,
      manualCalories: profileRef.current.manualCalories,
    };
    const message = update({ ...profileRef.current, calorieMode: undefined, manualCalories: undefined });
    if (message) {
      setError(message);
      return;
    }
    haptic("light");
    showUndoToast({
      message: t("Using the recommended {kcal} kcal", { kcal: groupThousands(kcal) }),
      variant: "wide",
      onUndo: () => {
        update({ ...profileRef.current, calorieMode: previous.calorieMode, manualCalories: previous.manualCalories });
      },
    });
  };

  if (view === "presets") {
    return (
      <div className="mo-page dt-screen" data-testid="daily-targets-presets">
        <MoPageHead title={t("Macro split")} backLabel={t("Daily targets")} headingRef={headingRef} onBack={() => setView("summary")} />
        <p className="mike-sub dt-sub">{trackOnly ? t("Pick a split for your macro targets.") : t("Pick a split for your {kcal} kcal goal.", { kcal: groupThousands(energy) })}</p>
        <div className="dt-card dt-presets" role="radiogroup" aria-label={t("Macro split preset")}>
          {MACRO_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={presetId === preset.id}
              className="dt-preset"
              data-testid={`dt-preset-${preset.id}`}
              onClick={() => applyPercents(preset.split)}
            >
              <span className="dt-radio" aria-hidden="true" />
              <span className="dt-preset-copy">
                <span className="dt-preset-title">
                  {preset.label}
                  {sameSplit(preset.split, ownDefault) ? <span className="dt-preset-tag">{t("Default")}</span> : null}
                </span>
                <SplitPercents split={preset.split} />
              </span>
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={presetId === "custom"}
            className="dt-preset"
            data-testid="dt-preset-custom"
            onClick={() => setView("custom")}
          >
            <span className="dt-radio" aria-hidden="true" />
            <span className="dt-preset-copy">
              <span className="dt-preset-title">{t("Custom")}</span>
              {presetId === "custom" ? <SplitPercents split={split} /> : <span className="dt-muted">{t("Set your own split")}</span>}
            </span>
            <Icon name="arrow" />
          </button>
        </div>
        <p className="mike-note dt-note">
          {trackOnly
            ? t("Presets change your macro targets right away.")
            : t("Presets change your macro targets right away. Calories stay at {kcal}.", { kcal: groupThousands(energy) })}
        </p>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
      </div>
    );
  }

  if (view === "custom") {
    return (
      <CustomEditor
        energy={energy}
        split={split}
        headingRef={headingRef}
        onBack={() => setView("presets")}
        onSave={(shares) => {
          if (store(shareToStore(shares, profile.goal))) setView("summary");
        }}
        error={error}
      />
    );
  }

  return (
    <div className="mo-page dt-screen" data-testid="daily-targets">
      <MoPageHead title={t("Daily targets")} backLabel={t("Back")} headingRef={headingRef} onBack={onClose} />

      <h2 className="dt-section">{t("Calories")}</h2>
      <button type="button" className="dt-card dt-goal-row" data-testid="dt-calorie-goal" onClick={onOpenGoals}>
        <span className="dt-goal-copy">
          <strong>{t("Calorie goal")}</strong>
          <span className="dt-muted">{trackOnly ? t("Not set. Change it in My Goals") : goalDetail}</span>
        </span>
        <span className="dt-goal-value">{trackOnly ? t("Not set") : `${groupThousands(energy)} kcal`}</span>
        <Icon name="arrow" />
      </button>

      {!trackOnly ? (
        <>
          <h2 className="dt-section">{t("Recommended for your activity")}</h2>
          {recommendations == null ? (
            <div className="dt-card dt-reco" data-testid="dt-reco-missing">
              <p className="dt-reco-line">
                {t("Add your {fields} to see what each activity level recommends.", { fields: formatList(missingFields) })}
              </p>
              <button type="button" className="dt-reco-button" data-testid="dt-reco-add" onClick={onOpenGoals}>
                {t("Add details")}
              </button>
            </div>
          ) : (
            <>
              <div
                className="dt-card dt-reco"
                role="radiogroup"
                aria-label={t("Recommended for your activity")}
                data-testid="dt-reco"
              >
                {appleHealthDecides ? (
                  <p className="dt-muted dt-reco-note" data-testid="dt-reco-health">{t("Apple Health sets your activity level.")}</p>
                ) : null}
                {ACTIVITY_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={activityInEffect === option.id}
                    aria-disabled={appleHealthDecides || undefined}
                    className="dt-preset"
                    data-testid={`dt-reco-${option.id}`}
                    onClick={() => chooseActivity(option.id)}
                  >
                    <span className="dt-radio" aria-hidden="true" />
                    <span className="dt-preset-copy">
                      <span className="dt-preset-title">{t(option.label)}</span>
                      <span className="dt-muted">{t("{kcal} kcal", { kcal: groupThousands(recommendations[option.id]) })}</span>
                    </span>
                  </button>
                ))}
                {manualGoal && activityInEffect ? (
                  <button type="button" className="dt-reco-button" data-testid="dt-reco-use" onClick={applyRecommended}>
                    {t("Use {kcal} kcal", { kcal: groupThousands(recommendations[activityInEffect]) })}
                  </button>
                ) : null}
              </div>
              <p className="mike-note dt-note">{t(NUTRITION_ESTIMATE_NOTICE)}</p>
            </>
          )}
        </>
      ) : null}

      <div className="dt-section-line">
        <h2 className="dt-section">{t("Macro split")}</h2>
        <span className="dt-muted">{t("of {kcal} kcal", { kcal: groupThousands(energy) })}</span>
      </div>
      <div className="dt-card">
        <div className="dt-macros" data-testid="dt-macros" aria-label={t("Macro targets")}>
          {MACRO_KEYS.map((key) => (
            <div className="dt-macro" key={key} data-testid={`dt-macro-${key}`}>
              <span className="dt-macro-label"><span className="dt-dot" style={{ background: MACRO_COLOR[key] }} aria-hidden="true" />{MACRO_LABELS[key]}</span>
              <span className="dt-macro-figures">
                <span className="dt-macro-grams">{`${groupThousands(gramsFor(key, split[key], energy))} g`}</span>
                <span className="dt-muted">{`${split[key]}%`}</span>
              </span>
              <span className="dt-track" aria-hidden="true"><span className="dt-track-fill" style={{ width: `${split[key]}%`, background: MACRO_COLOR[key] }} /></span>
            </div>
          ))}
        </div>
        <button type="button" className="dt-preset-row" data-testid="dt-open-presets" onClick={() => setView("presets")}>
          <strong>{t("Preset")}</strong>
          <span className="dt-muted dt-preset-row-value">{presetLabel(presetId)}</span>
          <Icon name="arrow" />
        </button>
      </div>

      <button
        type="button"
        className="dt-card dt-reset"
        data-testid="dt-reset"
        disabled={isDefault}
        onClick={reset}
      >
        {t("Reset to default")}
      </button>
      {error ? <p className="fm-error" role="alert">{error}</p> : null}
      <p className="mike-note dt-note">{t("Grams come from your calorie goal: 4 kcal per gram of protein and carbs, 9 per gram of fat.")}</p>
    </div>
  );
}

function presetLabel(id: ReturnType<typeof presetIdFor>): string {
  return MACRO_PRESETS.find((preset) => preset.id === id)?.label ?? t("Custom");
}

function sameSplit(a: PercentSplit, b: PercentSplit): boolean {
  return MACRO_KEYS.every((key) => a[key] === b[key]);
}

function SplitPercents({ split }: { split: PercentSplit }) {
  return (
    <span className="dt-split-percents">
      {MACRO_KEYS.map((key) => (
        <span key={key} className="dt-split-percent">
          <span className="dt-dot" style={{ background: MACRO_COLOR[key] }} aria-hidden="true" />
          <span className="sr-only">{`${MACRO_LABELS[key]} `}</span>
          {`${split[key]}%`}
        </span>
      ))}
    </span>
  );
}

function CustomEditor({ energy, split, headingRef, onBack, onSave, error }: {
  energy: number;
  split: PercentSplit;
  headingRef: MutableRefObject<HTMLHeadingElement | null>;
  onBack: () => void;
  onSave: (shares: MacroSplit) => void;
  error: string | null;
}) {
  const t = useT();
  // Open in grams when they add back up to the goal exactly; otherwise in percent, so the split opens complete.
  const [unit, setUnit] = useState<EditorUnit>(() => (gramsRoundTrip(split, energy) ? "g" : "pct"));
  const [draft, setDraft] = useState<EditorDraft>(() => draftFromSplit(split, unit, energy));
  const state = evaluateEditor(draft, unit, energy);
  const [focused, setFocused] = useState<MacroKey | null>(null);

  const chooseUnit = (next: EditorUnit) => {
    if (next === unit) return;
    setDraft(convertDraft(draft, unit, next, energy));
    setUnit(next);
  };

  const hintId = "dt-save-hint";

  return (
    <div className="mo-page dt-screen" data-testid="daily-targets-custom">
      <MoPageHead title={t("Custom split")} backLabel={t("Macro split")} headingRef={headingRef} onBack={onBack} />

      <div className="dt-section-line">
        <h2 className="dt-section">{t("Macros")}</h2>
        <div className="dt-seg" role="radiogroup" aria-label={t("Enter macros as")}>
          {(["g", "pct"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={unit === option}
              className="dt-seg-tab"
              data-testid={`dt-unit-${option}`}
              onClick={() => chooseUnit(option)}
            >
              {option === "g" ? "g" : "%"}
            </button>
          ))}
        </div>
      </div>

      <div className="dt-card dt-rows">
        {state.rows.map((row) => {
          const label = MACRO_LABELS[row.key];
          const errorId = `dt-error-${row.key}`;
          return (
            <div className="dt-row" key={row.key}>
              <div className="dt-row-line">
                <div className="dt-row-copy">
                  <span className="dt-row-name"><span className="dt-dot" style={{ background: MACRO_COLOR[row.key] }} aria-hidden="true" />{label}</span>
                  <span className="dt-muted dt-row-sub" data-testid={`dt-sub-${row.key}`}>
                    {unit === "g"
                      ? `${row.grams} g × ${row.key === "totalFat" ? 9 : 4} kcal = ${groupThousands(row.kcal)} kcal`
                      : `${row.grams} g · ${groupThousands(row.kcal)} kcal`}
                  </span>
                </div>
                <label className={`dt-field${focused === row.key ? " is-focused" : ""}`}>
                  <input
                    className="dt-input"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="off"
                    data-testid={`dt-input-${row.key}`}
                    aria-label={t("{macro} {unit}", { macro: label, unit: unit === "g" ? t("grams") : t("percent") })}
                    aria-invalid={row.error ? true : undefined}
                    aria-describedby={row.error ? errorId : undefined}
                    value={draft[row.key]}
                    onFocus={() => setFocused(row.key)}
                    onBlur={() => setFocused((current) => (current === row.key ? null : current))}
                    onChange={(event) => setDraft({ ...draft, [row.key]: cleanTyped(event.target.value) })}
                  />
                  <span className="dt-unit" aria-hidden="true">{unit === "g" ? "g" : "%"}</span>
                </label>
              </div>
              {row.error ? <p className="dt-field-error" id={errorId} data-testid={`dt-error-${row.key}`}>{row.error}</p> : null}
            </div>
          );
        })}
      </div>

      <div className="dt-card dt-total" data-testid="dt-total">
        <div className="dt-total-line" aria-live="polite" aria-atomic="true">
          <strong>{t("Total")}</strong>
          <span className="dt-total-value" data-testid="dt-total-value">
            {unit === "g"
              ? t("{total} of {goal} kcal", { total: groupThousands(state.totalKcal), goal: groupThousands(energy) })
              : t("{percent}% · {kcal} kcal", { percent: state.totalPercent, kcal: groupThousands(state.totalKcal) })}
          </span>
        </div>
        <div className="dt-stack" aria-hidden="true" data-testid="dt-stack">
          {state.rows.map((row) => (
            <span key={row.key} className="dt-stack-part" style={{ width: `${(row.percent / Math.max(100, state.totalPercent)) * 100}%`, background: MACRO_COLOR[row.key] }} />
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          {state.chip ? (
            <p className="dt-chip" data-testid="dt-chip">{state.chip}</p>
          ) : (
            <p className="dt-muted dt-match" data-testid="dt-match">{t("Matches your {kcal} kcal goal", { kcal: groupThousands(energy) })}</p>
          )}
        </div>
      </div>

      <p className="mike-note dt-note" id={hintId}>
        {t("4 kcal per gram of protein and carbs, 9 per gram of fat. Save is available when the split adds up to your goal.")}
      </p>
      {error ? <p className="fm-error" role="alert">{error}</p> : null}

      <div className="fm-actions dt-actions">
        <button
          type="button"
          className="mike-button mike-button-full dt-save"
          data-testid="dt-save"
          disabled={!state.canSave}
          aria-describedby={hintId}
          onClick={() => onSave(state.shares)}
        >
          {t("Save")}
        </button>
      </div>
    </div>
  );
}
