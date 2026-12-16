/**
 * Pure layout for the weekly volume chart (frames 06/07/25).
 *
 * Coordinates: `x`/`width` are fractions of the chart width (0..1, so the
 * chart can resize without recomputing), `y`/`height` are pixels measured
 * from the top of the chart area (the bar plot plus the label headroom
 * above it; the weekday labels row sits below and is not part of the plot).
 *
 * Fin's change 2: the average label must never overlap a bar or the tallest
 * bar's value label. Three guarantees make that structural, not tuned:
 *  - Bars are scaled so the tallest uses at most `maxBarFraction` (70%) of
 *    the plot height, leaving the top 30% of the plot plus a dedicated
 *    headroom strip for labels.
 *  - The value label sits in that free space, `gap` above the tallest bar.
 *  - The average label sits `gap` above the higher of the value label and
 *    the average line. The average line can never rise above the tallest
 *    bar (an average of active days is at most the max, and the fraction is
 *    clamped), so in practice the label clears the value label by exactly
 *    `gap`, and its top lands at 30% of the plot height into the headroom —
 *    never above the chart, whatever the bar values.
 */

export interface ChartBox {
  /** Fraction of chart width, 0..1. */
  x: number;
  /** Pixels from the top of the chart area. */
  y: number;
  /** Fraction of chart width, 0..1. */
  width: number;
  /** Pixels. */
  height: number;
}

export interface WeeklyChartLayoutOptions {
  /** Bar plot height in px (excluding label headroom and weekday row). */
  plotHeight?: number;
  /** Tallest bar gets at most this fraction of the plot height. Default 0.7. */
  maxBarFraction?: number;
  /** Height of an empty day's grey stub, px. Default 6. */
  stubHeight?: number;
  /** Average label height, px. Default 15. */
  avgLabelHeight?: number;
  /** Tallest bar value label height, px. Default 15. */
  valueLabelHeight?: number;
  /** Vertical clearance between stacked labels/bars, px. Default 5. */
  gap?: number;
  /** Bar width as a fraction of its day column. Default 0.6. */
  barWidthFraction?: number;
  /** Average label box width as a fraction of chart width (left-aligned). Default 0.38. */
  avgLabelWidthFraction?: number;
  /** Value label box width as a fraction of chart width. Default 0.16. */
  valueLabelWidthFraction?: number;
}

export interface WeeklyChartLayout {
  /** Total chart height in px: headroom + plot (weekday row excluded). */
  height: number;
  /** Pixels from the top where the bar plot starts. */
  plotTop: number;
  /** Pixels from the top where bars sit on the baseline. */
  plotBottom: number;
  bars: ChartBox[];
  /** Index of the tallest bar, or -1 when every day is empty. */
  tallestIndex: number;
  /** Compact value label ("4.9k") above the tallest bar, or null when empty. */
  valueLabel: ChartBox | null;
  /** Y (px from top) of the dashed average line, or null when there is no average. */
  averageLineY: number | null;
  /** Average label box (left-aligned, above the bar tops), or null when there is no average. */
  averageLabel: ChartBox | null;
}

export function layoutWeeklyChart(
  days: readonly number[],
  average: number,
  opts: WeeklyChartLayoutOptions = {},
): WeeklyChartLayout {
  const plotHeight = opts.plotHeight ?? 118;
  const maxBarFraction = Math.min(1, Math.max(0, opts.maxBarFraction ?? 0.7));
  const stubHeight = opts.stubHeight ?? 6;
  const avgLabelHeight = opts.avgLabelHeight ?? 15;
  const valueLabelHeight = opts.valueLabelHeight ?? 15;
  const gap = opts.gap ?? 5;
  const barWidthFraction = opts.barWidthFraction ?? 0.6;
  const avgLabelWidthFraction = opts.avgLabelWidthFraction ?? 0.38;
  const valueLabelWidthFraction = opts.valueLabelWidthFraction ?? 0.16;

  // Headroom strip above the plot, exactly tall enough for the two stacked
  // labels and their gaps. The tallest bar's own 30%-of-plot free space adds
  // slack on top, so the average label always fits inside the chart.
  const plotTop = avgLabelHeight + gap + valueLabelHeight + gap;
  const plotBottom = plotTop + plotHeight;
  const height = plotBottom;

  const n = days.length;
  const max = n ? Math.max(0, ...days) : 0;
  let tallestIndex = -1;
  if (max > 0) {
    for (let i = 0; i < n; i++) if (days[i] === max) { tallestIndex = i; break; }
  }

  const bars: ChartBox[] = days.map((v, i) => {
    const colWidth = n ? 1 / n : 0;
    const width = colWidth * barWidthFraction;
    const x = (i + 0.5) * colWidth - width / 2;
    const h = v > 0 && max > 0 ? (v / max) * maxBarFraction * plotHeight : stubHeight;
    return { x, y: plotBottom - h, width, height: h };
  });

  let valueLabel: ChartBox | null = null;
  if (tallestIndex >= 0) {
    const bar = bars[tallestIndex]!;
    const width = valueLabelWidthFraction;
    const centre = bar.x + bar.width / 2;
    const x = Math.min(Math.max(0, centre - width / 2), Math.max(0, 1 - width));
    valueLabel = { x, y: bar.y - gap - valueLabelHeight, width, height: valueLabelHeight };
  }

  let averageLineY: number | null = null;
  if (max > 0 && average > 0) {
    const fraction = Math.min(1, average / max) * maxBarFraction;
    averageLineY = plotBottom - fraction * plotHeight;
  }

  let averageLabel: ChartBox | null = null;
  if (averageLineY !== null) {
    // Above the tallest bar and the average line, and clear of any bar or value label beneath it.
    const span = { x: 0, width: avgLabelWidthFraction };
    const under = (box: ChartBox) => box.x < span.x + span.width && span.x < box.x + box.width;
    let ceiling = Math.min(averageLineY, bars[tallestIndex]!.y);
    for (const bar of bars) if (under(bar)) ceiling = Math.min(ceiling, bar.y);
    if (valueLabel && under(valueLabel)) ceiling = Math.min(ceiling, valueLabel.y);
    averageLabel = { x: 0, y: ceiling - gap - avgLabelHeight, width: span.width, height: avgLabelHeight };
  }

  // Trim headroom nothing uses, so the chart hugs its labels.
  const top = Math.max(0, Math.min(
    ...bars.map(b => b.y),
    valueLabel ? valueLabel.y : Infinity,
    averageLabel ? averageLabel.y : Infinity,
  ));
  const up = <T extends ChartBox | null>(box: T): T => (box ? { ...box, y: box.y - top } : box);
  return {
    height: height - top, plotTop: plotTop - top, plotBottom: plotBottom - top,
    bars: bars.map(b => up(b)), tallestIndex, valueLabel: up(valueLabel),
    averageLineY: averageLineY === null ? null : averageLineY - top, averageLabel: up(averageLabel),
  };
}
