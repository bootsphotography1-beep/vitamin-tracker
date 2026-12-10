import { useMemo } from "react";
import { qrMatrix } from "../../lib/qr";

/** A QR code drawn as one SVG path, dark on white with a quiet zone. */
export function Qr({ value, label }: { value: string; label: string }) {
  const matrix = useMemo(() => qrMatrix(value), [value]);
  if (!matrix) return null;
  const n = matrix.length;
  let d = "";
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < n) {
      if (!row[x]) { x += 1; continue; }
      let run = 1;
      while (x + run < n && row[x + run]) run += 1;
      d += `M${x} ${y}h${run}v1h${-run}z`;
      x += run;
    }
  });
  return (
    <span className="v7-qr" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges"><path d={d} fill="#000" /></svg>
    </span>
  );
}
