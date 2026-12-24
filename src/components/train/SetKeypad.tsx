import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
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
/** Entrance and exit, matched in SetKeypad.css. */
const ENTER_MS = 280;
const EXIT_MS = 240;
/** The floating rest timer sits this far above the pad (workout.css). */
const BAR_GAP = 10;
/** Breathing room between the row being typed in and whatever covers the list. */
const GAP = 16;
/** cubic-bezier(.65, 0, .35, 1), as the pad moves. */
const sCurve = (p: number) => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
/** The pad's neighbours on the page: the set list and the floating rest timer. */
const part = (page: Element, name: string) =>
  [...page.children].find((el): el is HTMLElement => el.classList.contains(name));

const field = (target: EventTarget | null) =>
  target instanceof HTMLInputElement && target.matches(FIELD) && !target.closest("[inert]")
    ? target
    : null;

/**
 * Compact in-app number pad for the weight and reps cells, replacing the tall
 * native iOS number pad. It lies over the foot of the full-height logger page,
 * moves by transform only, and serves every `input[data-set-keypad]` in that
 * page; the page's `.tr-scroll` gets the covered height as room to scroll. Keys act on
 * pointerdown, Done when the finger lifts, and none take focus from the field; typing writes through the
 * native value setter, so the field's own onChange stays the only gate.
 */
export function SetKeypad({ onDone }: {
  /** Done was pressed in this field. True when that logged its set, which has its own haptic. */
  onDone?: (input: HTMLInputElement) => boolean;
}) {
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
  /** The field a key was last pressed for. Until something outside the pad is touched, only Done may take its focus. */
  const held = useRef<HTMLInputElement | null>(null);
  /** Just after Done, taps where the pad was belong to it, not to what it uncovers. */
  const guard = useRef({ until: 0, top: 0 });
  /** The pad was put away by a finger scrolling the list. */
  const swiped = useRef(false);

  const fields = () =>
    [...pad.current!.parentElement!.querySelectorAll<HTMLInputElement>(FIELD)]
      .filter(el => !el.closest("[inert]"));
  const list = active ? fields() : [];
  const following = active && list.includes(active) ? list[list.indexOf(active) + 1] : undefined;
  // Shown as disabled, never `disabled`: the press that adds the point would disable its own button before
  // the finger lifts, and iOS then treats the tap as one on the page, which drops the field's focus.
  const dotDisabled = !active || active.dataset.setKeypad !== "decimal" || active.value.includes(".");
  const open = !!active;

  useEffect(() => {
    const page = pad.current!.parentElement!;
    const dismiss = () => field(document.activeElement)?.blur();
    let start: { x: number; y: number } | null = null;
    const onFocusIn = (e: FocusEvent) => {
      const f = field(e.target);
      setActive(f);
      if (f && f === held.current) return;
      // Fast replace: a field focused with a value has its first digit replace it.
      if (f) {
        if (f.value) f.dataset.keypadFresh = "true";
        else delete f.dataset.keypadFresh;
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      const f = field(e.target);
      if (f && f === held.current && !e.relatedTarget) {
        window.setTimeout(() => { if (f === held.current && f.isConnected) f.focus({ preventScroll: true }); }, 0);
        return;
      }
      if (f) delete f.dataset.keypadFresh;
      if (!field(e.relatedTarget)) setActive(null);
    };
    const onDown = (e: PointerEvent) => {
      start = { x: e.clientX, y: e.clientY };
      held.current = null;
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
      if (e.detail > 0 && performance.now() < guard.current.until && e.clientY >= guard.current.top) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.target instanceof Element && e.target.closest(PRESSABLE) && !e.target.closest(KEEPS)) dismiss();
    };
    // Finger moves only: the page also scrolls by itself to reveal the focused field.
    let touch: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      // The list follows the finger alone: a glide still running would hold it where it was going.
      if (e.target instanceof Element && e.target.closest(".tr-scroll")) yieldToFinger.current();
      touch = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!touch) return;
      const dx = Math.abs(e.touches[0]!.clientX - touch.x), dy = Math.abs(e.touches[0]!.clientY - touch.y);
      if (dy > SLOP && dy > dx) { touch = null; if (field(document.activeElement)) swiped.current = true; dismiss(); }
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

  const reduced = useReducedMotion();
  const frame = useRef(0);
  const cancelRelease = useRef(() => {});
  const yieldToFinger = useRef(() => {});

  const glide = (list: HTMLElement, top: number, ms: number) => {
    cancelAnimationFrame(frame.current);
    if (reduced) { list.scrollTop = top; return; }
    const from = list.scrollTop;
    let began: number | undefined;
    const step = (now: number) => {
      began ??= now;
      const p = Math.min(1, (now - began) / ms);
      list.scrollTop = from + (top - from) * sCurve(p);
      if (p < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  /** Gives the room back once the pad has left, without the list jumping. */
  const release = (list: HTMLElement) => {
    cancelAnimationFrame(frame.current);
    const extra = parseFloat(list.style.paddingBottom) || 0;
    if (!extra) return () => {};
    const resting = Number(list.dataset.keypadRest) || 0;
    const rest = Math.max(0, list.scrollHeight - list.clientHeight - (extra - resting));
    let timer = 0;
    const clear = () => {
      if (swiped.current && list.scrollTop > rest + 1) return;
      list.removeEventListener("scroll", clear);
      list.style.paddingBottom = "";
      delete list.dataset.keypadRest;
      yieldToFinger.current = () => {};
    };
    // A finger owns the list: keep the room until scrolling back makes it unused.
    if (list.scrollTop > rest + 1) {
      if (swiped.current) list.addEventListener("scroll", clear, { passive: true });
      else glide(list, rest, EXIT_MS);
    }
    yieldToFinger.current = () => {
      cancelAnimationFrame(frame.current);
      swiped.current = true;
      list.addEventListener("scroll", clear, { passive: true });
    };
    timer = window.setTimeout(clear, reduced ? 100 : EXIT_MS + 30);
    return () => { yieldToFinger.current = () => {}; window.clearTimeout(timer); list.removeEventListener("scroll", clear); };
  };

  useLayoutEffect(() => {
    if (!open) return;
    const list = part(pad.current!.parentElement!, "tr-scroll");
    cancelRelease.current();
    swiped.current = false;
    return () => { if (list) cancelRelease.current = release(list); };
  }, [open]);

  // Room for the pad and the rest timer under the list, and the row being typed
  // in (with the pin or plate line under a lift's last set) glided above both.
  useLayoutEffect(() => {
    const page = pad.current!.parentElement!;
    const list = active?.closest<HTMLElement>(".tr-scroll");
    if (!active || !list) return;
    let queued = 0;
    const fit = () => {
      const bar = part(page, "tr-glassbar");
      const covered = pad.current!.offsetHeight + (bar ? bar.offsetHeight + BAR_GAP : 0);
      if (list.dataset.keypadRest === undefined) list.dataset.keypadRest = String(parseFloat(getComputedStyle(list).paddingBottom) || 0);
      // Only ever grows while the pad is up, so a timer leaving never yanks the list.
      if (covered + GAP > (parseFloat(list.style.paddingBottom) || 0)) list.style.paddingBottom = `${covered + GAP}px`;
      cancelAnimationFrame(queued);
      // A frame later, after the browser's own scroll to the focused field.
      queued = requestAnimationFrame(() => {
        cancelAnimationFrame(frame.current);
        const row = active.closest<HTMLElement>(".tr-set") ?? active;
        const lift = row.closest(".tr-lift");
        const last = lift && [...lift.querySelectorAll(".tr-set[id]")].at(-1) === row;
        const end = (last && lift.querySelector(".tr-load")) || row;
        const top = list.getBoundingClientRect().top, rowTop = row.getBoundingClientRect().top;
        const floor = page.getBoundingClientRect().bottom - covered - GAP;
        const over = Math.min(end.getBoundingClientRect().bottom - floor, rowTop - top);
        if (over > 0) glide(list, list.scrollTop + over, ENTER_MS);
        else if (rowTop < top) glide(list, list.scrollTop + rowTop - top - GAP, ENTER_MS);
      });
    };
    fit();
    // A rest timer can arrive while the pad is up.
    const observer = new MutationObserver(fit);
    observer.observe(page, { childList: true });
    return () => { observer.disconnect(); cancelAnimationFrame(queued); };
  }, [active]);

  useEffect(() => () => { cancelRelease.current(); cancelAnimationFrame(frame.current); }, []);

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
    if (key === "done") {
      guard.current = { until: performance.now() + EXIT_MS + 60, top: pad.current!.getBoundingClientRect().top };
      held.current = null;
      input?.blur();
      if (!input || !onDone?.(input)) haptic("light");
      return;
    }
    if (key === "next") {
      if (!following) return;
      haptic("selection");
      const all = fields();
      const i = input ? all.indexOf(input) : -1;
      if (i >= 0) all[i + 1]?.focus();
      return;
    }
    if (!input || (key === "." && dotDisabled)) return;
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
      held.current = activeRef.current;
      if (key === "backspace") startHold();
    },
    onClick: () => {
      if (pointerHandled.current) { pointerHandled.current = false; return; }
      press(key);
    },
  });

  return <div ref={pad} className="tr-keypad" data-testid="workout-keypad" data-open={open}
    role="group" aria-label={t("Number keypad")} {...(!open ? { inert: "" } : {})}>
    {/* Pressing the pad must not take focus from the field, or the pad would drop and rise again. */}
    <div className="tr-keypad-grid" onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}
      onPointerCancel={() => { pointerHandled.current = false; }}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(d =>
        <button key={d} type="button" tabIndex={-1} data-testid={`keypad-key-${d}`} {...keyHandlers(d)}>{d}</button>)}
      <button type="button" tabIndex={-1} data-testid="keypad-key-dot" className="tr-keypad-ghost"
        aria-label={t("Decimal point")} aria-disabled={dotDisabled} {...keyHandlers(".")}>.</button>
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
        aria-disabled={!following} {...keyHandlers("next")}>{t("Next")}</button>
      {/* On the click, not the press: the pad has to stay under the finger until it lifts. */}
      <button type="button" tabIndex={-1} data-testid="keypad-done" className="tr-keypad-done"
        onClick={() => press("done")}>{t("Done")}</button>
    </div>
  </div>;
}
