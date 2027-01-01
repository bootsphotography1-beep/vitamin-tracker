import { useMemo, type CSSProperties } from "react";
import { isOn, stepTone } from "../dither/bayer";
import { Icon } from "../ui/Icon";
import type { useSetRecord } from "./useSetRecord";
import "./setProgress.css";

// Each tile adds only the cells missing from the next sparser band. Advancing
// the five edges never moves, stretches or re-samples an existing cell.
const bands = Array.from({ length: 5 }, (_, i) => {
  const tone = stepTone(i / 5), lower = i === 4 ? 0 : stepTone((i + 1) / 5);
  let path = "";
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    if (isOn(tone, x, y) && !isOn(lower, x, y)) path += `M${x} ${y}h1v1h-1z`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 4 4"><path d="${path}"/></svg>`;
  const maskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  return <i key={i} style={{ maskImage, WebkitMaskImage: maskImage, "--band": 4 - i } as CSSProperties}/>;
});

/** Both surfaces follow one clock, including a dock mounted partway through a PR. */
export function useRecordStyle(record: ReturnType<typeof useSetRecord>["glint"]) {
  return useMemo(() => record ? { "--pr-delay": `${Math.min(0, record.start - performance.now())}ms` } as CSSProperties : undefined, [record]);
}

export function RecordLabel() {
  return <span className="tr-pr" role="status"><Icon name="trophy" size={16}/>PR</span>;
}

export function RowProgress({ glinting }: { glinting: boolean }) {
  return <span className="tr-row-fill" aria-hidden="true" data-glint={glinting || undefined}>{bands}</span>;
}

export function SetProgress({ share, total, records, glintId }: {
  share: number; total: number; records?: ReadonlyMap<string, number>; glintId?: string;
}) {
  // The masks span every segment on one grid. Only their ink changes at PR boundaries.
  const gold = Array.from(records ?? []);
  const stops = gold.flatMap(([, index]) => {
    const start = index / total * 100, end = (index + 1) / total * 100;
    return [`currentColor ${start}%`, `#c8783a ${start}% ${end}%`, `currentColor ${end}%`];
  });
  return <span className="tr-progress" aria-hidden="true" style={{
    "--share": `${share * 100}%`,
    "--ink": stops.length ? `linear-gradient(to right, ${stops.join(", ")})` : undefined,
  } as CSSProperties}>
    <span className="tr-progress-ink" data-full={share === 1}>
      {bands}
      {gold.map(([id, index]) => <span key={id} className="tr-progress-gold" data-glint={id === glintId || undefined}
        style={{ left: `${index / total * 100}cqw`, width: `${100 / total}cqw` }}/>)}
    </span>
  </span>;
}
