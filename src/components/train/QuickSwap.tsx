import { useId, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import type { QuickSwapStyle } from "../../lib/train/quickSwap";
import { Icon } from "../ui/Icon";
import type { ExerciseMenuAction, ExerciseMenuRow } from "./ExerciseMenu";
import { ExerciseThumb } from "./ExerciseThumb";
import "./quickSwap.css";

export interface QuickSwapProps {
  /** The lift on the card. */
  current: string;
  /** What one tap swaps to, or nothing saved yet. */
  target?: string;
  /** Close stand-ins, for the fold-out look. */
  ideas: readonly string[];
  /** Swap this lift now. */
  onSwap: (id: string) => void;
  /** Pick and save a backup. */
  onChoose: () => void;
  /** Save this one without leaving the menu's flow. */
  onSave: (id: string) => void;
}

/** The quick swap entry at the top of an exercise's "..." menu. */
export function quickSwapAction(style: QuickSwapStyle, props: QuickSwapProps): ExerciseMenuAction {
  const Row = style === "pair" ? PairRow : style === "fold" ? FoldRow : PlainRow;
  return { id: "quick-swap", label: "", icon: "swap", run: () => {},
    height: style === "pair" ? (props.target ? 132 : 60) : style === "fold" ? 60 + 52 * (props.ideas.length + 1) : 60,
    render: menu => <Row {...props} menu={menu}/> };
}
type RowProps = QuickSwapProps & { menu: ExerciseMenuRow };

function useCopy(target?: string) {
  const t = useT();
  return target ? t("Quick swap for {exercise}", { exercise: exerciseLabel(target) }) : t("Add quick swap");
}

/** A. One plain row: tap to swap, pencil to pick another. */
function PlainRow({ target, menu, onSwap, onChoose }: RowProps) {
  const t = useT(), copy = useCopy(target);
  return <div className="tr-qs-row" style={menu.style}>
    <button type="button" role="menuitem" className="tr-exmenu-item" data-testid="exercise-menu-quick-swap" tabIndex={menu.live ? 0 : -1}
      onClick={() => menu.choose(() => target ? onSwap(target) : onChoose())}>
      <span className="tr-exmenu-circle" aria-hidden="true"><Icon name={target ? "swap" : "plus"} size={20}/></span>
      <span className="tr-exmenu-label">{copy}</span>
    </button>
    {target && <button type="button" role="menuitem" className="tr-exmenu-item tr-qs-edit" data-testid="exercise-menu-quick-swap-edit"
      tabIndex={menu.live ? 0 : -1} aria-label={t("Change quick swap")} onClick={() => menu.choose(onChoose)}><Icon name="edit" size={16}/></button>}
  </div>;
}

/** B. Both lifts as pictures, and the arrow between them. */
function PairRow(props: RowProps) {
  const { current, target, menu, onSwap, onChoose } = props;
  const t = useT(), copy = useCopy(target);
  if (!target) return <PlainRow {...props}/>;
  return <div className="tr-qs-pair" style={menu.style}>
    <button type="button" role="menuitem" className="tr-exmenu-item" data-testid="exercise-menu-quick-swap" tabIndex={menu.live ? 0 : -1}
      aria-label={copy} onClick={() => menu.choose(() => onSwap(target))}>
      <span className="tr-qs-pics" aria-hidden="true"><ExerciseThumb exerciseId={current} size={48}/><Icon name="arrow" size={20}/><ExerciseThumb exerciseId={target} size={48}/></span>
      <span className="tr-exmenu-label">{copy}</span>
    </button>
    <button type="button" role="menuitem" className="tr-exmenu-item tr-qs-edit" data-testid="exercise-menu-quick-swap-edit"
      tabIndex={menu.live ? 0 : -1} aria-label={t("Change quick swap")} onClick={() => menu.choose(onChoose)}><Icon name="edit" size={16}/></button>
  </div>;
}

/** C. The row folds open inside the menu: the saved lift first, close matches under it. */
function FoldRow({ target, ideas, menu, onSwap, onSave, onChoose }: RowProps) {
  const t = useT(), copy = useCopy(target), id = useId();
  const [open, setOpen] = useState(false);
  const list = target ? [target, ...ideas.filter(i => i !== target).slice(0, 2)] : ideas;
  return <div className="tr-qs-fold" style={menu.style}>
    <button type="button" role="menuitem" className="tr-exmenu-item" data-testid="exercise-menu-quick-swap" tabIndex={menu.live ? 0 : -1}
      aria-expanded={open} aria-controls={id} onClick={() => { haptic("selection"); setOpen(o => !o); }}>
      <span className="tr-exmenu-circle" aria-hidden="true"><Icon name={target ? "swap" : "plus"} size={20}/></span>
      <span className="tr-exmenu-label">{copy}</span>
      <Icon name="chevronDown" size={16} className="tr-qs-caret"/>
    </button>
    <div className="tr-qs-drawer" id={id} data-open={open} {...(!open ? { inert: "" } : {})}><div>
      {list.map((lift, i) => <button key={lift} type="button" role="menuitem" className={open ? "tr-exmenu-item tr-qs-idea" : "tr-qs-idea"} style={{ transitionDelay: `${i * 24}ms` }}
        data-saved={lift === target || undefined} onClick={() => menu.choose(() => target ? onSwap(lift) : onSave(lift))}>
        <ExerciseThumb exerciseId={lift} size={36}/><span>{exerciseLabel(lift)}</span>{lift === target && <Icon name="check" size={16}/>}</button>)}
      <button type="button" role="menuitem" className={open ? "tr-exmenu-item tr-qs-idea" : "tr-qs-idea"} style={{ transitionDelay: `${list.length * 24}ms` }}
        onClick={() => menu.choose(onChoose)}><span className="tr-qs-search" aria-hidden="true"><Icon name="search" size={16}/></span><span>{t("All exercises")}</span></button>
    </div></div>
  </div>;
}
