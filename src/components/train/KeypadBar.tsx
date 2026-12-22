import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import "./KeypadBar.css";

/** The fields that raise a number pad, which has no return key of its own. */
const FIELD = 'input[inputmode="decimal"], input[inputmode="numeric"]';
/** Tapping these is still editing: another field, a field's label, or the bar. */
const KEEPS = "input, textarea, label, .tr-keybar";
const PRESSABLE = "button, a";
/** Finger travel that counts as scrolling rather than a tap that rolled. */
const SLOP = 10;
/** When nothing reports the keyboard (a hardware one, some browsers), show the bar anyway. */
const KEYBOARD_WAIT_MS = 400;

const field = (target: EventTarget | null) =>
  target instanceof HTMLInputElement && target.matches(FIELD) ? target : null;

/**
 * Next and Done above the number pad. It is the last row of a full-height page
 * whose height ends at the keyboard (`--vv-visible`, fed by the native keyboard
 * frame on iOS), so it always sits right on top of the keys. The page it sits in
 * also puts the keypad away on a tap outside the fields and on a scroll.
 */
export function KeypadBar() {
  const t = useT();
  const bar = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<HTMLInputElement | null>(null);
  const [shown, setShown] = useState(false);
  const fields = () => [...bar.current!.parentElement!.querySelectorAll<HTMLInputElement>(FIELD)].filter(el => !el.closest("[inert]"));
  const following = active && fields()[fields().indexOf(active) + 1];

  useEffect(() => {
    const page = bar.current!.parentElement!;
    const dismiss = () => field(document.activeElement)?.blur();
    let start: { x: number; y: number } | null = null;
    const onFocusIn = (e: FocusEvent) => setActive(field(e.target));
    const onFocusOut = (e: FocusEvent) => { if (!field(e.relatedTarget)) setActive(null); };
    const onDown = (e: PointerEvent) => { start = { x: e.clientX, y: e.clientY }; };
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

  // On a phone the bar waits for the keyboard, so it never flashes at the
  // bottom of the screen before the keys arrive underneath it.
  const editing = !!active;
  useEffect(() => {
    if (!editing) { setShown(false); return; }
    const root = document.documentElement;
    const ready = () => root.classList.contains("kb-open") || !window.matchMedia?.("(pointer: coarse)").matches;
    if (ready()) { setShown(true); return; }
    const show = () => { observer.disconnect(); window.clearTimeout(timer); setShown(true); };
    const observer = new MutationObserver(() => { if (ready()) show(); });
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    const timer = window.setTimeout(show, KEYBOARD_WAIT_MS);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [editing]);

  // The list gets shorter as the keyboard and the bar come up, in either order:
  // on every change of its height, keep the field being typed in above the edge.
  useEffect(() => {
    const list = active?.closest<HTMLElement>(".tr-scroll");
    if (!active || !list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const hidden = active.getBoundingClientRect().bottom + 12 - list.getBoundingClientRect().bottom;
      if (hidden > 0) list.scrollTop += hidden;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [active]);

  return <div ref={bar} className="tr-keybar" data-testid="workout-keypad-bar" data-open={shown} {...(!shown ? { inert: "" } : {})}>
    {/* Pressing the bar must not take focus from the field, or the keypad would drop and rise again. */}
    <div onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}>
      <button type="button" disabled={!following} onClick={() => { haptic("selection"); following?.focus(); }}>{t("Next")}</button>
      <button type="button" className="tr-keybar-done" onClick={() => { haptic("light"); active?.blur(); }}>{t("Done")}</button>
    </div>
  </div>;
}
