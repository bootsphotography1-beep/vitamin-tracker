import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import "./SetKeypad.css";

/** The set cells this pad serves: weight (decimal) and reps (integer). */
const FIELD = "input[data-set-keypad]";
/** Tapping these is still editing: another field, a field's label, or the pad. */
const KEEPS = "input, textarea, label, .tr-keypad";
const PRESSABLE = "button, a";
/** Finger travel that counts as scrolling rather than a tap. */
const SLOP = 10;
/** Hold backspace: delay before it repeats, then the repeat interval. */
const HOLD_MS = 420;
const REPEAT_MS = 70;

const field = (target: EventTarget | null) =>
  target instanceof HTMLInputElement && target.matches(FIELD) && !target.closest("[inert]")
    ? target
    : null;

/**
 * Compact in-app number pad for the weight and reps cells, replacing the tall
 * native iOS number pad. It is the last in-flow row of the full-height logger
 * page and serves every `input[data-set-keypad]` in that page. Keys act on
 * pointerdown and never take focus from the field; typing writes through the
 * native value setter, so the field's own onChange stays the only gate.
 */
export function SetKeypad() {
  const t = useT();
  const pad = useRef<HTMLDivElement>(null);
  const [active, setActiveState] = useState<HTMLInputElement | null>(null);
  const activeRef = useRef<HTMLInputElement | null>(null);
  const setActive = (el: HTMLInputElement | null) => { activeRef.current = el; setActiveState(el); };
  // Re-renders after each key so the dot key's disabled state follows the value.
  const [, setTick] = useState(0);
  /** Set when a key's pointerdown already acted, so the click after it is ignored. */
  const pointerHandled = useRef(false);
  const holdTimer = useRef<number | null>(null);
  const repeatTimer = useRef<number | null>(null);

  const fields = () =>
    [...pad.current!.parentElement!.querySelectorAll<HTMLInputElement>(FIELD)]
      .filter(el => !el.closest("[inert]"));
  const list = active ? fields() : [];
  const following = active && list.includes(active) ? list[list.indexOf(active) + 1] : undefined;
  const dotDisabled = !active || active.dataset.setKeypad !== "decimal" || active.value.includes(".");
  const open = !!active;

  useEffect(() => {
    const page = pad.current!.parentElement!;
    const dismiss = () => field(document.activeElement)?.blur();
    let start: { x: number; y: number } | null = null;
    const onFocusIn = (e: FocusEvent) => {
      const f = field(e.target);
      setActive(f);
      // Fast replace: a field focused with a value has its first digit replace it.
      if (f) {
        if (f.value) f.dataset.keypadFresh = "true";
        else delete f.dataset.keypadFresh;
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      const f = field(e.target);
      if (f) delete f.dataset.keypadFresh;
      if (!field(e.relatedTarget)) setActive(null);
    };
    const onDown = (e: PointerEvent) => {
      start = { x: e.clientX, y: e.clientY };
      // Tapping the already-focused field again appends instead of replacing.
      const el = e.target instanceof Element ? e.target : null;
      const f = el instanceof HTMLInputElement
        ? field(el)
        : el?.closest("label")?.querySelector<HTMLInputElement>(FIELD) ?? null;
      if (f && f === document.activeElement) delete f.dataset.keypadFresh;
    };
    // iOS sends no click for a tap on plain background, so the pointer decides there.
    const onUp = (e: PointerEvent) => {
      const from = start;
      start = null;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP) return;
      if (e.target instanceof Element && !e.target.closest(KEEPS) && !e.target.closest(PRESSABLE)) dismiss();
    };
    // A button does its own job on the same tap: the keypad leaves with its click.
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(PRESSABLE) && !e.target.closest(KEEPS)) dismiss();
    };
    // Finger moves only: the page also scrolls by itself to reveal the focused field.
    let touch: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => { touch = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }; };
    const onTouchMove = (e: TouchEvent) => {
      if (!touch) return;
      const dx = Math.abs(e.touches[0]!.clientX - touch.x), dy = Math.abs(e.touches[0]!.clientY - touch.y);
      if (dy > SLOP && dy > dx) { touch = null; dismiss(); }
    };
    page.addEventListener("focusin", onFocusIn);
    page.addEventListener("focusout", onFocusOut);
    page.addEventListener("pointerdown", onDown);
    page.addEventListener("pointerup", onUp);
    page.addEventListener("click", onClick, true);
    page.addEventListener("touchstart", onTouchStart, { passive: true });
    page.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      page.removeEventListener("focusin", onFocusIn);
      page.removeEventListener("focusout", onFocusOut);
      page.removeEventListener("pointerdown", onDown);
      page.removeEventListener("pointerup", onUp);
      page.removeEventListener("click", onClick, true);
      page.removeEventListener("touchstart", onTouchStart);
      page.removeEventListener("touchmove", onTouchMove);
    };
  }, []);

  // The list gets shorter as the pad comes up: on every change of its height,
  // keep the field being typed in above the pad's edge.
  useEffect(() => {
    const scrollList = active?.closest<HTMLElement>(".tr-scroll");
    if (!active || !scrollList || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const hidden = active.getBoundingClientRect().bottom + 12 - scrollList.getBoundingClientRect().bottom;
      if (hidden > 0) scrollList.scrollTop += hidden;
    });
    observer.observe(scrollList);
    return () => observer.disconnect();
  }, [active]);

  const clearHold = () => {
    if (holdTimer.current !== null) { window.clearTimeout(holdTimer.current); holdTimer.current = null; }
    if (repeatTimer.current !== null) { window.clearInterval(repeatTimer.current); repeatTimer.current = null; }
  };
  useEffect(() => clearHold, []);

  /** Writes the value through the native setter so the field's own onChange validates it. */
  const setNativeValue = (input: HTMLInputElement, value: string, caret: number | null) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (caret !== null) {
      try { input.setSelectionRange(caret, caret); } catch { /* not a text field */ }
    }
  };

  const applyKey = (input: HTMLInputElement, key: string) => {
    const fresh = input.dataset.keypadFresh === "true";
    const value = input.value;
    let next = value;
    let caret: number | null = null;
    if (key === "backspace") {
      if (fresh) next = value.slice(0, -1);
      else {
        const start = input.selectionStart ?? value.length;
        const end = input.selectionEnd ?? value.length;
        if (start !== end) { next = value.slice(0, start) + value.slice(end); caret = start; }
        else if (start > 0) { next = value.slice(0, start - 1) + value.slice(start); caret = start - 1; }
      }
    } else if (key === ".") {
      if (input.dataset.setKeypad !== "decimal" || value.includes(".")) return;
      if (fresh || value === "") { next = "0."; caret = 2; }
      else {
        const start = input.selectionStart ?? value.length;
        const end = input.selectionEnd ?? value.length;
        next = value.slice(0, start) + "." + value.slice(end);
        caret = start + 1;
      }
    } else if (fresh) { next = key; caret = key.length; }
    else {
      const start = input.selectionStart ?? value.length;
      const end = input.selectionEnd ?? value.length;
      next = value.slice(0, start) + key + value.slice(end);
      caret = start + key.length;
    }
    delete input.dataset.keypadFresh;
    setNativeValue(input, next, caret);
  };

  const press = (key: string) => {
    const input = activeRef.current;
    if (key === "done") { haptic("light"); input?.blur(); return; }
    if (key === "next") {
      haptic("selection");
      const all = fields();
      const i = input ? all.indexOf(input) : -1;
      if (i >= 0) all[i + 1]?.focus();
      return;
    }
    if (!input) return;
    haptic("light");
    applyKey(input, key);
    setTick(x => x + 1);
  };

  const startHold = () => {
    clearHold();
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      repeatTimer.current = window.setInterval(() => {
        const input = activeRef.current;
        if (!input || input.value === "") { clearHold(); return; }
        press("backspace");
      }, REPEAT_MS);
    }, HOLD_MS);
  };

  /** Acts on pointerdown for fast typing; the click after it is ignored, while a
   *  click with no pointerdown (VoiceOver, keyboard, element.click()) still acts. */
  const keyHandlers = (key: string) => ({
    onPointerDown: () => {
      pointerHandled.current = true;
      press(key);
      if (key === "backspace") startHold();
    },
    onClick: () => {
      if (pointerHandled.current) { pointerHandled.current = false; return; }
      press(key);
    },
  });

  return <div ref={pad} className="tr-keypad" data-testid="workout-keypad" data-open={open}
    role="group" aria-label={t("Number keypad")} {...(!open ? { inert: "" } : {})}>
    <div className="tr-keypad-clip">
      {/* Pressing the pad must not take focus from the field, or the pad would drop and rise again. */}
      <div className="tr-keypad-grid" onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}
        onPointerCancel={() => { pointerHandled.current = false; }}>
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(d =>
          <button key={d} type="button" tabIndex={-1} data-testid={`keypad-key-${d}`} {...keyHandlers(d)}>{d}</button>)}
        <button type="button" tabIndex={-1} data-testid="keypad-key-dot" className="tr-keypad-ghost"
          aria-label={t("Decimal point")} disabled={dotDisabled} {...keyHandlers(".")}>.</button>
        <button type="button" tabIndex={-1} data-testid="keypad-key-0" {...keyHandlers("0")}>0</button>
        <button type="button" tabIndex={-1} data-testid="keypad-key-backspace" className="tr-keypad-ghost"
          aria-label={t("Delete digit")} {...keyHandlers("backspace")}
          onPointerUp={clearHold} onPointerCancel={clearHold} onPointerLeave={clearHold}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z M18 9l-6 6 M12 9l6 6"/>
          </svg>
        </button>
        <button type="button" tabIndex={-1} data-testid="keypad-next" className="tr-keypad-next"
          disabled={!following} {...keyHandlers("next")}>{t("Next")}</button>
        <button type="button" tabIndex={-1} data-testid="keypad-done" className="tr-keypad-done"
          {...keyHandlers("done")}>{t("Done")}</button>
      </div>
    </div>
  </div>;
}
