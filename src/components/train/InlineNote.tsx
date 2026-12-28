import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { useT } from "../../i18n";

/** Room kept between the last line being typed and the keyboard or the rest timer. */
const GAP = 16;

/** A note written right on the page: one quiet line that grows as it is typed. It saves with every key.
 * The text field takes its new height at once and the box around it eases there, so the caret never jumps. */
export const InlineNote = forwardRef<HTMLTextAreaElement, {
  value: string; label: string; onChange: (note: string) => void; onEditing: (editing: boolean) => void;
}>(function InlineNote({ value, label, onChange, onEditing }, outer) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(outer, () => field.current!);

  const fit = () => {
    const el = field.current!;
    el.style.height = "0px";
    const height = el.scrollHeight;
    el.style.height = `${height}px`;
    box.current!.style.height = `${height}px`;
  };
  const reveal = () => {
    const el = field.current;
    const list = el?.closest<HTMLElement>(".tr-scroll");
    if (!el || !list || document.activeElement !== el) return;
    const bar = list.parentElement!.querySelector<HTMLElement>(".tr-glassbar");
    const floor = (bar ?? list).getBoundingClientRect()[bar ? "top" : "bottom"] - GAP;
    const over = el.getBoundingClientRect().bottom - floor;
    if (over > 0) list.scrollBy?.({ top: over, behavior: "smooth" });
  };
  useLayoutEffect(() => { fit(); reveal(); }, [value]);
  useEffect(() => {
    let width = 0;
    const lines = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(([entry]) => {
      // A new width wraps the lines differently. Its own height changes are already handled.
      if (entry.contentRect.width !== width) { width = entry.contentRect.width; fit(); }
    });
    lines?.observe(field.current!);
    // The keyboard arrives after the focus and shortens the page.
    const later = () => requestAnimationFrame(reveal);
    window.visualViewport?.addEventListener("resize", later);
    return () => { lines?.disconnect(); window.visualViewport?.removeEventListener("resize", later); };
  }, []);

  // iOS keeps the keyboard up when plain background is tapped. A tap, not a scroll, puts it away.
  const outside = useRef<() => void>();
  useEffect(() => () => outside.current?.(), []);
  const watch = () => {
    let from: { x: number; y: number } | undefined;
    const down = (e: PointerEvent) => { from = { x: e.clientX, y: e.clientY }; };
    const up = (e: PointerEvent) => {
      const start = from;
      from = undefined;
      if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;
      if (e.target instanceof Element && !e.target.closest("button, input, textarea, label")) field.current?.blur();
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    outside.current = () => { window.removeEventListener("pointerdown", down); window.removeEventListener("pointerup", up); };
  };

  return <div className="tr-lift-note" ref={box}>
    <textarea ref={field} name="note" rows={1} maxLength={500} aria-label={label} placeholder={t("Add a note")} value={value}
      onChange={e => onChange(e.target.value)}
      onFocus={() => { outside.current?.(); watch(); onEditing(true); }}
      onBlur={e => {
        outside.current?.();
        const trimmed = e.currentTarget.value.trim();
        if (trimmed !== value) onChange(trimmed);
        onEditing(false);
      }}/>
  </div>;
});
