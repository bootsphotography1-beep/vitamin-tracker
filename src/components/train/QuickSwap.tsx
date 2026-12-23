import { useId, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { Icon } from "../ui/Icon";
import type { ExerciseMenuAction, ExerciseMenuRow } from "./ExerciseMenu";
import { ExerciseThumb } from "./ExerciseThumb";
import "./quickSwap.css";

export interface QuickSwapProps {
  /** The saved lift, shown first when the drawer opens. */
  target?: string;
  /** Close stand-ins for the current lift. */
  ideas: readonly string[];
  /** Swap this lift now. */
  onSwap: (id: string) => void;
  /** Pick and save a backup. */
  onChoose: () => void;
  /** Save this one without leaving the menu's flow. */
  onSave: (id: string) => void;
}

/** The quick swap entry at the top of an exercise's "..." menu. */
export function quickSwapAction(props: QuickSwapProps): ExerciseMenuAction {
  const { target, ideas } = props;
  const list = target ? [target, ...ideas.filter(i => i !== target).slice(0, 2)] : ideas;
  return { id: "quick-swap", label: "", icon: "swap", run: () => {},
    height: 60 + 52 * (list.length + 1),
    render: menu => <FoldRow {...props} ideas={list} menu={menu}/> };
}

function FoldRow({ target, ideas, menu, onSwap, onSave, onChoose }: QuickSwapProps & { menu: ExerciseMenuRow }) {
  const t = useT(), id = useId();
  const copy = target ? t("Quick swap for {exercise}", { exercise: exerciseLabel(target) }) : t("Add quick swap");
  const [open, setOpen] = useState(false);
  return <div className="tr-qs-fold" style={menu.style}>
    <button type="button" role="menuitem" className="tr-exmenu-item" data-testid="exercise-menu-quick-swap" tabIndex={menu.live ? 0 : -1}
      aria-expanded={open} aria-controls={id} onClick={() => { haptic("selection"); setOpen(o => !o); }}>
      <span className="tr-exmenu-circle" aria-hidden="true"><Icon name={target ? "swap" : "plus"} size={20}/></span>
      <span className="tr-exmenu-label">{copy}</span>
      <Icon name="chevronDown" size={16} className="tr-qs-caret"/>
    </button>
    <div className="tr-qs-drawer" id={id} data-open={open} {...(!open ? { inert: "" } : {})}><div>
      {ideas.map((lift, i) => <button key={lift} type="button" role="menuitem" className={open ? "tr-exmenu-item tr-qs-idea" : "tr-qs-idea"} style={{ transitionDelay: `${i * 24}ms` }}
        data-saved={lift === target || undefined} onClick={() => menu.choose(() => target ? onSwap(lift) : onSave(lift))}>
        <ExerciseThumb exerciseId={lift} size={36}/><span>{exerciseLabel(lift)}</span>{lift === target && <Icon name="check" size={16}/>}</button>)}
      <button type="button" role="menuitem" className={open ? "tr-exmenu-item tr-qs-idea" : "tr-qs-idea"} style={{ transitionDelay: `${ideas.length * 24}ms` }}
        onClick={() => menu.choose(onChoose)}><span className="tr-qs-search" aria-hidden="true"><Icon name="search" size={16}/></span><span>{t("All exercises")}</span></button>
    </div></div>
  </div>;
}
