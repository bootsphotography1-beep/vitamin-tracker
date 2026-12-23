import { useLayoutEffect, useRef } from "react";
import { haptic } from "../../lib/haptics";

/**
 * Train's segmented tabs with one sliding active pill (Pass 1, lifting
 * polish, after Fin's 60fps.design reference): a high-contrast ink pill that
 * glides to the picked tab on the 360 ms critically damped spring, resizing
 * to it as it goes. The first paint places the pill without motion.
 *
 * The pill carries its own label. `.tr-pilltabs-ink` is a second, hidden-from-readers row of labels in the
 * pill's ink on the pill's fill, uncovered exactly where the pill is. Fill and ink sit on one element and one
 * pair of tokens, so the picked label can never be white on a white pill, whatever a colour transition or an
 * appearance change is doing underneath (Fin's device, Build 180).
 */
export function PillTabs<T extends string | number>({ items, value, onChange, label, testId }: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  testId?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const ink = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const host = root.current, pill = thumb.current, top = ink.current;
    if (!host || !pill || !top) return;
    const still = (on: boolean) => { pill.style.transition = top.style.transition = on ? "none" : ""; };
    const place = () => {
      const buttons = [...host.querySelectorAll<HTMLElement>("button")];
      const active = buttons.find((b) => b.getAttribute("aria-pressed") === "true");
      pill.style.opacity = top.style.opacity = active ? "1" : "0";
      if (!active) return;
      const width = Math.max(host.scrollWidth, ...buttons.map((b) => b.offsetLeft + b.offsetWidth)), height = host.offsetHeight;
      top.style.width = `${width}px`;
      buttons.forEach((b, i) => {
        const label = top.children[i] as HTMLElement | undefined;
        if (label) Object.assign(label.style, { left: `${b.offsetLeft}px`, top: `${b.offsetTop}px`, width: `${b.offsetWidth}px`, height: `${b.offsetHeight}px` });
      });
      top.style.clipPath = `inset(${active.offsetTop}px ${width - active.offsetLeft - active.offsetWidth}px ${height - active.offsetTop - active.offsetHeight}px ${active.offsetLeft}px round 999px)`;
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
    };
    if (!placed.current) {
      still(true);
      place();
      void pill.offsetWidth;
      still(false);
      placed.current = true;
    } else place();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      still(true); place(); void pill.offsetWidth; still(false);
    }) : null;
    ro?.observe(host);
    return () => ro?.disconnect();
  }, [value, items.length]);

  return (
    <div ref={root} className="tr-pilltabs" role="group" aria-label={label} data-testid={testId}>
      <span ref={thumb} className="tr-pilltabs-thumb" aria-hidden="true" />
      {items.map((item) => (
        <button
          key={String(item.id)}
          type="button"
          aria-pressed={item.id === value}
          onClick={() => { if (item.id !== value) { haptic("selection"); onChange(item.id); } }}
        >
          {item.label}
        </button>
      ))}
      <span ref={ink} className="tr-pilltabs-ink" aria-hidden="true">
        {items.map((item) => <i key={String(item.id)} data-label={item.label} />)}
      </span>
    </div>
  );
}
