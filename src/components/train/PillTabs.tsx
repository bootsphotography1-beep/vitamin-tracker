import { useLayoutEffect, useRef } from "react";
import { haptic } from "../../lib/haptics";

/** Just past --tr-spring-ms, when the travelling thumb hands over to the button's own fill. */
const SLIDE_MS = 420;

/**
 * Train's segmented tabs with one sliding active pill (Pass 1, lifting
 * polish, after Fin's 60fps.design reference): a high-contrast ink pill that
 * glides to the picked tab on the 360 ms critically damped spring, resizing
 * to it as it goes.
 *
 * At rest there is no separate pill: the picked button paints its own fill and its own label from one pair
 * of tokens (polish.css), so nothing has to be measured or stacked correctly for the label to be readable
 * (Fin's device showed a faint label on the white pill, Build 180). The thumb only exists while it travels.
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
  const picked = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const host = root.current, pill = thumb.current;
    if (!host || !pill) return;
    const next = host.querySelector<HTMLElement>('button[aria-pressed="true"]');
    const from = picked.current;
    picked.current = next;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!next || !from || from === next || !from.isConnected || still) { delete host.dataset.sliding; return; }
    const put = (at: HTMLElement) => {
      pill.style.width = `${at.offsetWidth}px`;
      pill.style.height = `${at.offsetHeight}px`;
      pill.style.transform = `translate3d(${at.offsetLeft}px, ${at.offsetTop}px, 0)`;
    };
    // Picked again mid-travel: carry on from wherever the thumb is.
    if (host.dataset.sliding === undefined) {
      pill.style.transition = "none";
      put(from);
      void pill.offsetWidth;
      pill.style.transition = "";
    }
    host.dataset.sliding = "";
    put(next);
    const landed = window.setTimeout(() => { delete host.dataset.sliding; }, SLIDE_MS);
    return () => window.clearTimeout(landed);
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
