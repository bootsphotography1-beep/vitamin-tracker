import { useEffect, useRef } from "react";
import { t, useT } from "../../i18n";
import { useDisclosureState } from "../../lib/disclosureState";
import { groupThousands } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { round } from "../../lib/nutrition";
import { cue } from "../../lib/sfx";
import {
  GOAL_PACE_MAX_KG,
  GOAL_PACE_MIN_KG,
  GOAL_PACE_STEP_KG,
  calorieFloorFor,
  goalPaceBand,
  estimateGoalTimeline,
  type GoalPaceBand as GoalPaceBandType,
} from "../../lib/nutritionTargets";
import { KG_PER_LB, kgToLb, type UnitSystem } from "./units";

export interface GoalPacePanelProps {
  goal: "cut" | "gain";
  units: UnitSystem;
  magnitudeKg: number;
  paceKgPerWeek: number;
  onPaceChange: (paceKgPerWeek: number) => void;
  calories: number | null;
  /** The calories shown are the person's own manual goal, not an estimate. */
  manualCalories?: boolean;
  sex?: "female" | "male";
  fromDate?: Date;
}

function formatMagnitude(magnitudeKg: number, units: UnitSystem): string {
  if (units === "imperial") return `${Math.round(kgToLb(magnitudeKg))} lb`;
  const value = round(magnitudeKg, 2);
  return `${Number.isInteger(value) ? value : value} kg`;
}

function formatWeekly(paceKgPerWeek: number, units: UnitSystem, goal: "cut" | "gain"): string {
  const sign = goal === "cut" ? "−" : "+";
  if (units === "imperial") {
    const lb = round(paceKgPerWeek / KG_PER_LB, 1);
    return `${sign}${lb} lb`;
  }
  const kg = round(paceKgPerWeek, 2);
  return `${sign}${kg} kg`;
}

function badgeLabel(band: GoalPaceBandType): string {
  if (band === "gentle") return t("Gentle pace");
  if (band === "ambitious") return t("Ambitious pace");
  return t("Recommended rate");
}

export function GoalPacePanel({
  goal,
  units,
  magnitudeKg,
  paceKgPerWeek,
  onPaceChange,
  calories,
  manualCalories = false,
  sex,
  fromDate,
}: GoalPacePanelProps) {
  const t = useT();
  const [showHow, setShowHow] = useDisclosureState<boolean>("goal-pace-how", false);
  const [showAdvanced, setShowAdvanced] = useDisclosureState<boolean>("goal-pace-advanced", false);
  const lastTickValueRef = useRef(paceKgPerWeek);

  useEffect(() => {
    lastTickValueRef.current = paceKgPerWeek;
  }, [paceKgPerWeek, goal]);

  const timeline = estimateGoalTimeline(magnitudeKg, paceKgPerWeek, fromDate ?? new Date());
  const band = goalPaceBand(goal, paceKgPerWeek);
  const badge = badgeLabel(band);

  const min = GOAL_PACE_MIN_KG;
  const max = GOAL_PACE_MAX_KG;
  const pct = Math.min(100, Math.max(0, ((paceKgPerWeek - min) / (max - min)) * 100));

  const rawPaceKcal = Math.round((paceKgPerWeek * 7700) / 7);
  const paceDeltaText =
    goal === "cut"
      ? t("Daily pace adjustment: −{kcal} kcal/day", { kcal: rawPaceKcal })
      : t("Daily pace adjustment: +{kcal} kcal/day", { kcal: Math.min(600, Math.max(150, rawPaceKcal)) });

  // Recommended zone
  const zoneMin = goal === "cut" ? 0.25 : 0.15;
  const zoneMax = goal === "cut" ? 0.65 : 0.4;
  const zoneLeft = ((zoneMin - min) / (max - min)) * 100;
  const zoneWidth = ((zoneMax - zoneMin) / (max - min)) * 100;

  const formattedMagnitude = formatMagnitude(magnitudeKg, units);

  return (
    <section className="ns-pace-panel" data-testid="ns-goal-pace-panel">
      <h2 className="ns-pace-prompt">
        {goal === "cut"
          ? t("How quickly do you want to lose {magnitude}?", { magnitude: formattedMagnitude })
          : t("How quickly do you want to gain {magnitude}?", { magnitude: formattedMagnitude })}
      </h2>

      <div className="ns-pace-orb">
        <div className="ns-pace-orb-inner">
          <span className="ns-pace-calories" data-testid="ns-goal-pace-calories">
            {calories != null ? groupThousands(calories) : "—"}
          </span>
          <span className="ns-pace-orb-label">
            {calories != null ? (manualCalories ? t("your daily calories") : t("calories per day")) : t("Set details for calories")}
          </span>
        </div>
      </div>

      {calories == null ? (
        <p className="ns-pace-delta" data-testid="ns-goal-pace-delta">
          {paceDeltaText}
        </p>
      ) : null}

      <button
        type="button"
        className="text-link ns-pace-how"
        data-testid="ns-goal-pace-how"
        aria-expanded={showHow}
        aria-controls="ns-goal-pace-how-body"
        onClick={() => setShowHow(!showHow)}
      >
        {t("ⓘ How this is calculated")}
      </button>
      {showHow && manualCalories ? (
        <p id="ns-goal-pace-how-body" className="ns-pace-how-body">
          {t("You chose your own daily calories, so Mike does not change them to match this pace. The pace only sets the timeline.")}
        </p>
      ) : showHow ? (
        <p id="ns-goal-pace-how-body" className="ns-pace-how-body">
          {t("Mike estimates your maintenance energy with Mifflin–St Jeor, then applies ~7,700 kcal per kg of pace across the week. A cut never falls below {floor} kcal (1,200 kcal female / 1,500 kcal male minimum; 1,350 kcal if sex is not given).", { floor: groupThousands(calorieFloorFor(sex)) })}
        </p>
      ) : null}

      <div className="ns-pace-summary">
        <div className="ns-pace-stat">
          <p className="ns-pace-stat-label">{t("Weekly change")}</p>
          <p className="ns-pace-stat-value" data-testid="ns-goal-pace-weekly">{formatWeekly(paceKgPerWeek, units, goal)}</p>
        </div>
        <div className="ns-pace-divider" aria-hidden="true" />
        <div className="ns-pace-stat">
          <p className="ns-pace-stat-label">{t("Target date")}</p>
          <p className="ns-pace-stat-value" data-testid="ns-goal-pace-date">{timeline.formattedDate}</p>
        </div>
      </div>

      <div className="ns-pace-slider-wrap">
        <span
          className="ns-pace-badge"
          data-testid="ns-goal-pace-badge"
          style={{ left: `${pct}%`, transform: `translateX(-${pct}%)` }}
        >
          {badge}
        </span>
        <div className="ns-pace-slider-row">
          <div className="ns-pace-track" aria-hidden="true">
            <div
              className="ns-pace-zone"
              style={{ left: `${zoneLeft}%`, width: `${zoneWidth}%` }}
            />
          </div>
          <input
            type="range"
            className="ns-pace-slider"
            data-testid="ns-goal-pace-slider"
            min={GOAL_PACE_MIN_KG}
            max={GOAL_PACE_MAX_KG}
            step={GOAL_PACE_STEP_KG}
            value={paceKgPerWeek}
            aria-label={t("Weekly weight change pace")}
            onChange={(e) => {
              const next = Number(e.target.value);
              const prev = lastTickValueRef.current;
              if (next !== prev) {
                const prevInZone = prev >= zoneMin && prev <= zoneMax;
                const nextInZone = next >= zoneMin && next <= zoneMax;
                if (prevInZone !== nextInZone) haptic("light");
                haptic("selection");
                cue("tick", { haptics: false });
                lastTickValueRef.current = next;
              }
              onPaceChange(next);
            }}
          />
        </div>
        <div className="ns-pace-scale">
          <span>{t("Slower")}</span>
          <span>{t("Faster")}</span>
        </div>
      </div>

      <button
        type="button"
        className="ns-pace-advanced"
        data-testid="ns-goal-pace-advanced"
        aria-expanded={showAdvanced}
        aria-controls="ns-goal-pace-advanced-body"
        onClick={() => setShowAdvanced(!showAdvanced)}
      >
        <span>{t("Advanced settings")}</span>
        <span aria-hidden="true">{showAdvanced ? "−" : "+"}</span>
      </button>
      {showAdvanced ? (
        <div id="ns-goal-pace-advanced-body" className="ns-pace-advanced-body">
          <p>
            {goal === "cut"
              ? t("Protein 25% · Carbs 45% · Fat 30%")
              : t("Protein 25% · Carbs 50% · Fat 25%")}
          </p>
          <p>{t("1,200 kcal (female) / 1,500 kcal (male) minimum")}</p>
        </div>
      ) : null}
    </section>
  );
}