import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useReducedMotion } from "./motion/useReducedMotion";
import { haptic } from "../lib/haptics";
import { cue } from "../lib/sfx";
import "../styles/food-logging-v3.css";

const TICK_WIDTH = 8;
const SNAP_DELAY_MS = 150;
const HAPTIC_INTERVAL_MS = 30;

interface GramRulerProps {
  label: string;
  value: string;
  onChange: (value: string, settled: boolean) => void;
  max: number;
  error?: string | null;
}

/** The track uses native scrolling and paints the scale without a DOM node
 * per gram. Once momentum ends, it aligns the nearest tick to the marker. */
export function GramRuler({ label, value, onChange, max, error }: GramRulerProps) {
  const errorId = useId();
  const field = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lastGram = useRef(0);
  const scrollChanged = useRef(false);
  const snapTimer = useRef<number>();
  const lastHaptic = useRef(-Infinity);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [typed, setTyped] = useState<string | null>(null);
  const [roll, setRoll] = useState<"up" | "down">("up");
  const reducedMotion = useReducedMotion();
  const number = Number(value);
  const valid = Number.isFinite(number) && number > 0 && number <= max;

  useLayoutEffect(() => {
    if (!valid || !scroller.current) return;
    const gram = Math.max(1, Math.round(number));
    if (gram === lastGram.current) return;
    window.clearTimeout(snapTimer.current);
    scrollChanged.current = false;
    lastGram.current = gram;
    scroller.current.scrollLeft = (gram - 1) * TICK_WIDTH;
  }, [number, valid]);

  const snap = useCallback(() => {
    if (drag.current || !scroller.current || !lastGram.current) return;
    const left = (lastGram.current - 1) * TICK_WIDTH;
    if (scroller.current.scrollLeft !== left) scroller.current.scrollLeft = left;
    if (scrollChanged.current) {
      scrollChanged.current = false;
      onChangeRef.current(String(lastGram.current), true);
    }
  }, []);

  useEffect(() => {
    const node = scroller.current;
    node?.addEventListener("scrollend", snap);
    return () => {
      node?.removeEventListener("scrollend", snap);
      window.clearTimeout(snapTimer.current);
    };
  }, [snap]);

  const readScroll = () => {
    const node = scroller.current;
    if (!node) return;
    const gram = Math.max(1, Math.min(max, Math.round(node.scrollLeft / TICK_WIDTH) + 1));
    const before = lastGram.current;
    if (before !== gram) {
      lastGram.current = gram;
      scrollChanged.current = true;
      setRoll(gram > before ? "up" : "down");
      onChangeRef.current(String(gram), false);
      const now = performance.now();
      const major = gram > before
        ? Math.floor(gram / 10) !== Math.floor(before / 10)
        : Math.ceil(gram / 10) !== Math.ceil(before / 10);
      if (major || now - lastHaptic.current >= HAPTIC_INTERVAL_MS) {
        haptic(major ? "light" : "selection");
        cue("tick", { haptics: false });
        lastHaptic.current = now;
      }
    }
    if (!("onscrollend" in node)) {
      window.clearTimeout(snapTimer.current);
      snapTimer.current = window.setTimeout(snap, SNAP_DELAY_MS);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? 1 : -1;
    const gram = Math.max(1, Math.min(max, Math.round(valid ? number : 1) + delta));
    if (gram === number) return;
    haptic(gram % 10 === 0 ? "light" : "selection");
    cue("tick", { haptics: false });
    setTyped(String(gram));
    onChange(String(gram), true);
  };

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    field.current?.blur();
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    // Read the last pointer move even if its scroll event is still pending.
    readScroll();
    snap();
  };

  return (
    <div className="gram-ruler">
      <label className="gram-ruler-value">
        <span className="gram-ruler-readout" aria-hidden="true">
          <span className="gram-ruler-digits" key={value} data-roll={reducedMotion ? undefined : roll}>
            {value || "—"}
          </span>
          <span className="gram-ruler-unit">g</span>
        </span>
        <input
          ref={field}
          type="text"
          role="spinbutton"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={valid ? number : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={typed ?? value}
          onFocus={(event) => {
            haptic("light");
            cue("tap", { haptics: false });
            event.currentTarget.select();
          }}
          onBlur={() => setTyped(null)}
          onChange={(event) => {
            const raw = event.target.value;
            setTyped(raw);
            onChange(raw, true);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className="gram-ruler-track" style={{ "--gram-tick": `${TICK_WIDTH}px`, "--gram-count": max } as CSSProperties}>
        <div
          className="gram-ruler-scroll"
          data-testid="gram-ruler-scroll"
          ref={scroller}
          aria-hidden="true"
          tabIndex={-1}
          onScroll={readScroll}
          onPointerDown={startDrag}
          onPointerMove={(event) => {
            if (drag.current) event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX;
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
        >
          <span className="gram-ruler-spacer" />
          <span className="gram-ruler-ticks" />
          <span className="gram-ruler-spacer" />
        </div>
        <span className="gram-ruler-indicator" aria-hidden="true" />
      </div>
      {error ? <p className="field-error gram-ruler-error" id={errorId} role="alert">{error}</p> : null}
    </div>
  );
}
