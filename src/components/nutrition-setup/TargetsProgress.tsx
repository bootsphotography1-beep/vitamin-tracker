import { useEffect, useState } from "react";
import { TARGETS_STEP_FAMILIES, familyColor } from "../../lib/nutrientFamilies";
import "../../styles/targets-v3.css";

export interface TargetsProgressProps {
  /** The step the person is on (1-based). */
  step: number;
  /** How many steps there are (up to four bars). */
  total: number;
}

/**
 * Four short bars, top right, filling in the targets colours (sky, leaf,
 * berry, coral) as the questions go by, with "N of 4" beneath.
 */
export function TargetsProgress({ step, total }: TargetsProgressProps) {
  const bars = Math.max(1, Math.min(TARGETS_STEP_FAMILIES.length, total));
  // The bar of the step that just arrived fills a beat after it mounts.
  const [filled, setFilled] = useState(Math.max(0, step - 1));
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setFilled(step));
    return () => window.cancelAnimationFrame(frame);
  }, [step]);
  return (
    <div
      className="tv3-progress"
      role="progressbar"
      aria-label="Setup progress"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={step}
      aria-valuetext={`${step} of ${total}`}
      data-testid="ns-progress"
    >
      <div className="tv3-progress-bars" aria-hidden="true">
        {Array.from({ length: bars }, (_, i) => (
          <span key={i} className="tv3-progress-bar">
            <span
              className="tv3-progress-fill"
              data-filled={i < filled ? "true" : undefined}
              style={{ background: familyColor(TARGETS_STEP_FAMILIES[i]) }}
            />
          </span>
        ))}
      </div>
      <p className="tv3-progress-label" aria-hidden="true">{`${step} of ${total}`}</p>
    </div>
  );
}
