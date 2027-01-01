import { useMemo, type CSSProperties } from "react";
import { isOn, stepTone } from "../dither/bayer";
import { Icon } from "../ui/Icon";
import type { SetRecord } from "./useSetRecord";
import "./setProgress.css";

// Each tile adds only the cells missing from the next sparser band. Advancing
// the five right edges never moves, stretches or re-samples an existing cell.
const bands = Array.from({ length: 5 }, (_, i) => {
  const tone = stepTone(i / 5), lower = i === 4 ? 0 : stepTone((i + 1) / 5);
  let path = "";
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    if (isOn(tone, x, y) && !isOn(lower, x, y)) path += `M${x} ${y}h1v1h-1z`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 4 4"><path d="${path}"/></svg>`;
  const maskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  return <i key={i} style={{ maskImage, WebkitMaskImage: maskImage, "--inset": `${(4 - i) * 4}px` } as CSSProperties}/>;
});

/** Both surfaces follow one clock, including a dock mounted partway through a PR. */
export function useRecordStyle(record?: SetRecord) {
  return useMemo(() => record ? { "--pr-delay": `${Math.min(0, record.start - performance.now())}ms` } as CSSProperties : undefined, [record]);
}

export function RecordLabel() {
  return <span className="tr-pr" role="status"><Icon name="trophy" size={16}/>PR</span>;
}

export function SetProgress({ share, record }: { share: number; record?: SetRecord }) {
  return <span className="tr-progress" aria-hidden="true" style={{ "--share": `${share * 100}%` } as CSSProperties}>
    <span className="tr-progress-track">
      <span className="tr-progress-ink" data-full={share === 1}>
        {bands}
        {record && <span key={record.rowId} className="tr-progress-copper">{bands}</span>}
      </span>
    </span>
    {record && <span key={record.rowId} className="tr-progress-gold"/>}
  </span>;
}
