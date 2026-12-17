import { useLayoutEffect, useRef } from "react";
import { haptic } from "../../lib/haptics";

/**
 * Train's segmented tabs with one sliding active pill (Pass 1, lifting
 * polish, after Fin's 60fps.design reference): a high-contrast ink pill that
 * glides to the picked tab on the 360 ms critically damped spring, resizing
 * to it as it goes, while the labels swap colour underneath. The first paint
 * places the pill without motion.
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
  const placed = useRef(false);

  useLayoutEffect(() => {
    const host = root.current, pill = thumb.current;
    if (!host || !pill) return;
    const place = () => {
      const active = host.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!active) { pill.style.opacity = "0"; return; }
      pill.style.opacity = "1";
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
    };
    if (!placed.current) {
      pill.style.transition = "none";
      place();
      void pill.offsetWidth;
      pill.style.transition = "";
      placed.current = true;
    } else place();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      pill.style.transition = "none"; place(); void pill.offsetWidth; pill.style.transition = "";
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
    </div>
  );
}
