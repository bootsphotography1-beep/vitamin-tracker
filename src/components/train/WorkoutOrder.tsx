import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { byId, type Lift } from "../../lib/train/workout";

export function OrderGrip() {
  return <svg width="18" height="22" viewBox="0 0 18 22" fill="currentColor">
    {[4, 11, 18].map(y => <g key={y}><circle cx="5" cy={y} r="2"/><circle cx="13" cy={y} r="2"/></g>)}
  </svg>;
}

/** Heads the folded list while exercises are being reordered. */
export function WorkoutOrderHead({ onDone }: { onDone: () => void }) {
  const t = useT();
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => { done.current?.focus({ preventScroll: true }); }, []);
  return <div className="tr-order-head" onKeyDown={e => { if (e.key === "Escape") onDone(); }}>
    <h2>{t("Reorder exercises")}</h2>
    <button ref={done} type="button" className="tr-accent" onClick={onDone}>{t("Done")}</button>
  </div>;
}

/** The same move without a drag, for VoiceOver and the keyboard. The buttons show only when focused. */
export function WorkoutOrderMoves({ groups, index, onMove }: {
  groups: Lift[][]; index: number; onMove: (from: number, to: number) => void;
}) {
  const t = useT();
  const [announcement, announce] = useState("");
  const name = groups[index].map(l => t(byId.get(l.slot.exerciseId)!.name)).join(" + ");
  return <span className="tr-order-moves">
    {([-1, 1] as const).map(step => <button key={step} type="button" aria-disabled={!groups[index + step]}
      aria-label={`${step < 0 ? t("Move up") : t("Move down")}, ${name}`}
      onClick={e => {
        if (!groups[index + step]) return;
        const button = e.currentTarget;
        haptic("selection");
        onMove(index, index + step);
        announce(t("{label} moved to position {pos} of {total}.", { label: name, pos: index + step + 1, total: groups.length }));
        // React may move the row's element, which drops its focus.
        requestAnimationFrame(() => { button.focus({ preventScroll: true }); button.closest(".tr-lift-head")?.scrollIntoView?.({ block: "nearest" }); });
      }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={step < 0 ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}/></svg>
    </button>)}
    <span className="sr-only" role="status">{announcement}</span>
  </span>;
}
