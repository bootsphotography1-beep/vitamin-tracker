import { useEffect, useId } from "react";
import { formatDate, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { isOn, stepTone } from "../dither/bayer";
import { MotionSheet } from "../motion/MotionSheet";
import { useReducedMotion } from "../motion/useReducedMotion";
import "../../styles/founding-notice.css";

// 1 pt cells. The same five Bayer tones as the B Steps charts, confined to Sprig.
function sprigCells() {
  let shade = "";
  const reveal = Array<string>(8).fill("");
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const cell = `M${x} ${y}h1v1h-1Z`;
      const distance = Math.hypot((x - 25) / 34, (y - 32) / 33);
      if (isOn(stepTone(1 - distance), x, y)) shade += cell;
      if (x >= 4 || y >= 4) continue;
      const step = reveal.findIndex((_, i) => isOn((i + 1) / reveal.length, x, y));
      reveal[step] += cell;
    }
  }
  return { shade, reveal: reveal.slice(0, -1) };
}

let cells: ReturnType<typeof sprigCells> | undefined;
function FoundingSprig() {
  const id = useId();
  const { shade, reveal } = cells ??= sprigCells();
  return (
    <svg className="founding-art" width="90" height="90" viewBox="0 0 90 90" aria-hidden="true">
      <circle cx="45" cy="45" r="44.5" fill="none" stroke="#E09400" strokeWidth="1"
        pathLength="1" strokeDasharray="1" transform="rotate(-90 45 45)" className="founding-ring" />
      <g transform="translate(13 12)">
        <defs>
          {reveal.map((path, i) => (
            <g key={i}>
              <pattern id={id + "-cells-" + i} patternUnits="userSpaceOnUse" width="4" height="4">
                <path fill="white" d={path} />
              </pattern>
              <mask id={id + "-mask-" + i} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
                <rect width="64" height="64" fill={`url(#${id}-cells-${i})`} />
              </mask>
            </g>
          ))}
          <clipPath id={id + "-body"}><ellipse cx="32" cy="39" rx="26" ry="24" /></clipPath>
          <g id={id + "-sprig"}>
            <path d="M32 17V10" stroke="#1E9E6C" strokeWidth="3" />
            <path d="M32 13C23 13 19 8 20 1Q32 1 32 13" fill="#AEDC43" />
            <path d="M32 13Q32 1 44 1C45 8 40 13 32 13" fill="#52CF8F" />
            <ellipse cx="32" cy="39" rx="26" ry="24" fill="#58DCA4" />
            <path clipPath={`url(#${id}-body)`} d={shade} fill="#168863" />
            <path d="M20.5 40.5q2.7-4.6 5.4 0m12.2 0q2.7-4.6 5.4 0" fill="none"
              stroke="#1A1A1A" strokeWidth="2.5" strokeLinecap="round" />
            <g fill="#FF8791"><circle cx="17" cy="46" r="2.5" /><circle cx="47" cy="46" r="2.5" /></g>
            <path d="M26.5 46h11q-5.5 9-11 0" fill="#1A1A1A" />
            <path d="M29 49.5q3-2 6 0q-3 2.5-6 0" fill="#FF6B5E" />
          </g>
        </defs>
        {/* WebKit caches animated mask contents. Reveal static Bayer layers, then leave only the original. */}
        <g className="founding-steps">
          {reveal.map((_, i) => (
            <g key={i} className="founding-cells" mask={`url(#${id}-mask-${i})`}
              style={{ animationDelay: `${240 + i * 45}ms` }}>
              <use href={`#${id}-sprig`} />
            </g>
          ))}
        </g>
        <use className="founding-final" href={`#${id}-sprig`} />
      </g>
    </svg>
  );
}

interface Props {
  open: boolean;
  claimedAt: string;
  onDone: () => void;
}

export function PaywallClaimedScreen({ open, claimedAt, onDone }: Props) {
  const t = useT();
  const titleId = useId();
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!open || reduced) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) haptic("light");
    }, 600);
    return () => window.clearTimeout(timer);
  }, [open, reduced]);

  const date = formatDate(new Date(claimedAt), { month: "long", day: "numeric", year: "numeric" });
  return (
    <MotionSheet className="founding-notice" open={open} onClose={onDone} swipeDown
      aria-labelledby={titleId} data-testid="founding-notice">
      <FoundingSprig />
      <header className="founding-copy">
        <h2 id={titleId}>{t("Founding member, Pro for life")}</h2>
        <p>{t("Thank you for being here early.")}<br />{t("Member since {date}", { date })}</p>
      </header>
      <div className="founding-benefit">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" /><path d="m8 12 2.7 2.7 5.5-5.5" />
        </svg>
        {t("Every feature, free for life")}
      </div>
      <div className="founding-action">
        <button type="button" onClick={onDone} data-haptic="off">{t("Start using Mike")}</button>
      </div>
      <p className="founding-contact">
        {t("For any future needs, please contact me at")}{" "}
        <a href="https://x.com/BootsFin" target="_blank" rel="noopener noreferrer" data-haptic="off">@BootsFin</a>
      </p>
    </MotionSheet>
  );
}
