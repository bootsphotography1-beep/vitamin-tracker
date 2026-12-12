import type { CSSProperties } from "react";
import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { springCss, SELECTION_SPRING } from "../../lib/spring";
import { BuddyArt } from "./BuddyAvatar";
import type { BuddyDef } from "./buddies";

const sel = springCss(SELECTION_SPRING.response, SELECTION_SPRING.dampingFraction);
export const SELECTION_STYLE = { "--v7-sel-dur": `${sel.durationMs}ms`, "--v7-sel-ease": sel.easing } as CSSProperties;

/** 353 × 130 card. The selected card gets a 2.5 pt dark outline and a check.
 *  `coreLayer`: also draw the art without limbs under it, for the first-run splash's limb fade (Sprig in the intro). */
export function BuddyCard({ buddy, selected, onSelect, coreLayer }: { buddy: BuddyDef; selected: boolean; onSelect: () => void; coreLayer?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className="v7-buddy-card" data-buddy={buddy.id} style={SELECTION_STYLE} onClick={onSelect}>
      <BuddyArt buddy={buddy.id} size={102} shared={selected} coreLayer={coreLayer} />
      <span className="v7-buddy-card-text">
        <span className="v7-buddy-card-name">{buddy.name}</span>
        <span className="v7-buddy-card-blurb">{buddy.blurb}</span>
      </span>
      <span className="v7-check-disc" aria-hidden="true"><Icon name="check" size={16} /></span>
    </button>
  );
}
