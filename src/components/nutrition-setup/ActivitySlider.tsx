import { useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { ACTIVITY_OPTIONS, type ActivityLevel } from "../../lib/nutritionTargets";
import { ACTIVITY_SPEECH } from "./MikeActivitySpeech";
import "../../styles/targets-v3.css";

const LAST = ACTIVITY_OPTIONS.length - 1;

export interface ActivitySliderProps {
  value: ActivityLevel;
  onChange: (level: ActivityLevel) => void;
}

/**
 * Four notches on a leaf → sun → coral → berry track. Dragging moves the
 * thumb freely and the card above always describes the level under it; on
 * release the thumb springs to the nearest notch. Each notch ticks.
 * One slider for assistive tech, with the arrow keys; the labels also tap.
 */
export function ActivitySlider({ value, onChange }: ActivitySliderProps) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const selected = Math.max(0, ACTIVITY_OPTIONS.findIndex((option) => option.id === value));
  // While dragging, the thumb is anywhere from 0 to 3; otherwise on the notch.
  const [dragPos, setDragPos] = useState<number | null>(null);
  const pos = dragPos ?? selected;
  const shown = Math.round(pos);

  const choose = (next: number) => {
    const clamped = Math.max(0, Math.min(LAST, next));
    if (clamped === selected) return;
    haptic("selection");
    onChange(ACTIVITY_OPTIONS[clamped].id);
  };

  const positionAt = (clientX: number): number => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return selected;
    return Math.max(0, Math.min(LAST, ((clientX - rect.left) / rect.width) * LAST));
  };

  const move = (clientX: number) => {
    const next = positionAt(clientX);
    setDragPos(next);
    choose(Math.round(next));
  };

  const info = ACTIVITY_SPEECH[ACTIVITY_OPTIONS[shown].id];
  return (
    <div className="tv3-act" data-testid="ns-activity-slider">
      <div className="tv3-act-card" role="status" aria-live="polite" data-testid="ns-activity-speech" data-activity={ACTIVITY_OPTIONS[shown].id}>
        <div key={ACTIVITY_OPTIONS[shown].id} className="tv3-act-card-in">
          <p className="tv3-act-name">{t(ACTIVITY_OPTIONS[shown].label)}</p>
          <p className="tv3-act-text">{info.text}</p>
        </div>
      </div>

      <div className="tv3-act-rail">
        <div
          ref={track}
          className="tv3-act-hit"
          role="slider"
          tabIndex={0}
          aria-label={t("Activity level")}
          aria-valuemin={0}
          aria-valuemax={LAST}
          aria-valuenow={selected}
          aria-valuetext={t(ACTIVITY_OPTIONS[selected].label)}
          data-testid="ns-activity-track"
          data-dragging={dragPos != null ? "true" : undefined}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            dragging.current = true;
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // A nicety only.
            }
            move(event.clientX);
          }}
          onPointerMove={(event) => {
            if (dragging.current) move(event.clientX);
          }}
          onPointerUp={() => {
            dragging.current = false;
            setDragPos(null);
          }}
          onPointerCancel={() => {
            dragging.current = false;
            setDragPos(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowUp") choose(selected + 1);
            else if (event.key === "ArrowLeft" || event.key === "ArrowDown") choose(selected - 1);
            else if (event.key === "Home") choose(0);
            else if (event.key === "End") choose(LAST);
            else return;
            event.preventDefault();
          }}
        >
          <span className="tv3-act-track" aria-hidden="true" />
          {ACTIVITY_OPTIONS.map((option, i) => (
            <span key={option.id} className="tv3-act-notch" style={{ ["--tv3-i" as string]: i }} aria-hidden="true" />
          ))}
          <span className="tv3-act-thumb" style={{ ["--tv3-pos" as string]: pos }} aria-hidden="true" />
        </div>
        <div className="tv3-act-labels">
          {ACTIVITY_OPTIONS.map((option, i) => (
            <button
              key={option.id}
              type="button"
              tabIndex={-1}
              className="tv3-act-label"
              data-selected={i === shown ? "true" : undefined}
              data-testid={`ns-activity-option-${option.id}`}
              style={{ ["--tv3-i" as string]: i }}
              onClick={() => choose(i)}
            >
              {t(option.label)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
