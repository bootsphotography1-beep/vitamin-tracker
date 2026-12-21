import { useRef, useState } from "react";
import { msg, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import "../../styles/targets-v3.css";

export type GenderValue = "" | "female" | "male";

const OPTIONS: { id: GenderValue; label: string }[] = [
  { id: "female", label: msg("Female") },
  { id: "male", label: msg("Male") },
  { id: "", label: msg("Other") },
];

export interface GenderSwitchProps {
  value: GenderValue;
  onChange: (value: GenderValue) => void;
}

/**
 * Female | Male | Other, as one pill track with a knob. Tapping
 * a position, or dragging the knob and letting go, springs it to the nearest
 * position with a little overshoot, and every change gives a light tap.
 * It is a radiogroup for assistive tech, with the arrow keys moving it.
 */
export function GenderSwitch({ value, onChange }: GenderSwitchProps) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; moved: boolean } | null>(null);
  // While dragging, the knob follows the finger (0 to 2, in positions).
  const [dragPos, setDragPos] = useState<number | null>(null);
  const index = Math.max(0, OPTIONS.findIndex((option) => option.id === value));

  const select = (next: number) => {
    const clamped = Math.max(0, Math.min(OPTIONS.length - 1, next));
    if (clamped === index) return;
    haptic("light");
    onChange(OPTIONS[clamped].id);
  };

  const positionAt = (clientX: number): number => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return index;
    const third = rect.width / OPTIONS.length;
    return Math.max(0, Math.min(OPTIONS.length - 1, (clientX - rect.left) / third - 0.5));
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag.current = { startX: event.clientX, moved: false };
    try {
      track.current?.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a nicety; the track still handles the release.
    }
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const state = drag.current;
    if (!state) return;
    if (!state.moved && Math.abs(event.clientX - state.startX) < 4) return;
    state.moved = true;
    setDragPos(positionAt(event.clientX));
  };

  const onPointerUp = (event: React.PointerEvent) => {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    setDragPos(null);
    // A tap and a drag both land on the position under the finger.
    select(Math.round(positionAt(event.clientX)));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") select(index + 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") select(index - 1);
    else return;
    event.preventDefault();
  };

  const knobPos = dragPos ?? index;
  return (
    <div
      ref={track}
      className="tv3-switch"
      role="radiogroup"
      aria-label={t("Gender")}
      data-testid="ns-gender-switch"
      data-dragging={dragPos != null ? "true" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setDragPos(null);
      }}
      onKeyDown={onKeyDown}
    >
      <span
        className="tv3-switch-knob"
        aria-hidden="true"
        style={{ transform: `translateX(${knobPos * 100}%)` }}
      />
      {OPTIONS.map((option, i) => {
        const selected = i === index;
        return (
          <button
            key={option.label}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className="tv3-switch-option"
            data-selected={selected ? "true" : undefined}
            data-testid={`ns-gender-${option.id || "none"}`}
            onClick={() => select(i)}
          >
            {t(option.label)}
          </button>
        );
      })}
    </div>
  );
}
