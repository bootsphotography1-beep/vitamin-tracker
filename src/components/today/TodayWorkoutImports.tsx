import { useEffect, useId, useMemo, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import type { HealthWorkout } from "../../lib/train/healthWorkouts";
import { useReducedMotion } from "../motion/useReducedMotion";
import { healthMetrics } from "../train/HealthWorkouts";
import { Icon } from "../ui/Icon";
import "../../styles/today-workout-imports.css";

/** Imported, reconciled and Mike-logged workouts for one selected Today date.
 *
 * The rows stay in the Workout widget rather than Today's lead stack. The
 * disclosure remains mounted while closed so its grid row can animate, and is
 * inert while closed so hidden rows never take keyboard or VoiceOver focus. */
export function TodayWorkoutImports({
  date,
  rows,
  onOpen,
}: {
  date: string;
  rows: readonly HealthWorkout[];
  onOpen: () => void;
}) {
  const t = useT();
  const reduced = useReducedMotion();
  const panelId = useId();
  const [closedDate, setClosedDate] = useState<string | null>(null);
  const visibleRows = useMemo(
    () => rows.filter((row) => row.session.date === date),
    [rows, date],
  );
  const expanded = closedDate !== date && visibleRows.length > 0;

  // Each day starts expanded. Collapsing it never hides another day's entries.
  useEffect(() => {
    setClosedDate((current) => current === date ? current : null);
  }, [date]);

  if (visibleRows.length === 0) return null;

  const countLabel = t("{count, plural, one {# workout} other {# workouts}}", { count: visibleRows.length });
  return (
    <div
      className="today-workout-imports"
      data-date={date}
      data-expanded={expanded ? "true" : "false"}
      data-reduced={reduced ? "true" : undefined}
    >
      <button
        type="button"
        className="today-workout-imports-toggle"
        data-testid="widget-workout-imports-toggle"
        data-long-press="off"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={countLabel}
        onClick={() => {
          haptic("light");
          setClosedDate((current) => current === date ? null : date);
        }}
      >
        <span className="today-workout-imports-toggle-label">{countLabel}</span>
        <Icon name="chevronDown" size={16} className="today-workout-imports-chevron" />
      </button>
      <div
        id={panelId}
        className="today-workout-imports-panel"
        data-testid="widget-workout-imports-panel"
        data-expanded={expanded ? "true" : "false"}
        aria-hidden={!expanded}
        {...(expanded ? {} : { inert: "" })}
      >
        <div className="today-workout-imports-panel-inner">
          <div className="today-workout-imports-list" data-testid="widget-workout-imports">
            {visibleRows.map((row) => (
              <button
                key={row.session.id}
                type="button"
                className="tr tr-health-today today-workout-import-row"
                data-testid={`today-workout-import-${row.session.id}`}
                data-workout-id={row.session.id}
                data-long-press="off"
                tabIndex={expanded ? undefined : -1}
                onClick={() => {
                  haptic("light");
                  onOpen();
                }}
              >
                <strong>{row.session.name ? t(row.session.name) : t("Workout")} · {row.source}</strong>
                <small>{healthMetrics(row)}</small>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
