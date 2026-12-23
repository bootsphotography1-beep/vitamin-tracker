import type { PointerEvent, TouchEvent } from "react";
import "./chartScrub.css";

/**
 * The one way a chart says "a sideways finger here is mine". Spread `chartScrubProps` on the plot of every
 * interactive chart (and add it to tests/chart-scrub-swipe.test.tsx).
 *
 *  - The tab swipe and its edge back skip anything inside `CHART_SCRUB` (useInteractiveTabSwipe.ts).
 *  - A scrub starting at the left edge is kept from the pages that hold the chart (pushed pages, stacked
 *    screens and sheets all watch that edge).
 *  - `touch-action: pan-y` (chartScrub.css): a vertical drag still scrolls, a sideways one stays a pointer stream.
 *
 * A gesture that holds a chart, such as a card swiped down to close, locks its axis on the first few pixels
 * and leaves a sideways one alone: `target.closest(CHART_SCRUB)`.
 */
export const CHART_SCRUB = "[data-chart-scrub]";

/** The widest left-edge strip any page-back gesture listens to. */
const EDGE_PX = 32;

/** `live` is false while there is nothing to scrub, so the chart swipes like the page around it.
 *  The chart's own start handlers go through here rather than beside the spread. */
export function chartScrubProps<E extends Element>(
  live: boolean,
  own: { onPointerDown?: (event: PointerEvent<E>) => void; onTouchStart?: (event: TouchEvent<E>) => void } = {},
) {
  if (!live) return own;
  return {
    "data-chart-scrub": "",
    onPointerDown(event: PointerEvent<E>) {
      if (event.clientX < EDGE_PX) event.stopPropagation();
      own.onPointerDown?.(event);
    },
    onTouchStart(event: TouchEvent<E>) {
      if (event.touches[0] && event.touches[0].clientX < EDGE_PX) event.stopPropagation();
      own.onTouchStart?.(event);
    },
  };
}
