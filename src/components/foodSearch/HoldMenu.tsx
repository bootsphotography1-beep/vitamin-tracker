import { useEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Food } from "../../data/foodTypes";
import { useDismissOverlays } from "../../lib/dismissOverlays";
import { useT } from "../../i18n";
import { usePresence } from "../motion/usePresence";
import { Icon } from "../ui/Icon";
import { STAR } from "./Row";

export interface HeldRow { food: Food; row: HTMLElement }

const MENU_HEIGHT = 104;

/** Favorite and delete for the row that was held. It grows from the row over the app's own dim. */
export function HoldMenu({ held, open, starred, onStar, onDelete, onClose }: {
  held: HeldRow | null;
  open: boolean;
  starred: boolean;
  onStar: (food: Food) => void;
  onDelete: (food: Food, row: HTMLElement) => void;
  onClose: () => void;
}) {
  const t = useT();
  const presence = usePresence<HTMLDivElement>(open);
  useDismissOverlays(open, onClose);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open || !presence.mounted) return;
    opener.current = held?.row.querySelector<HTMLElement>("[data-result-row]") ?? null;
    presence.panelRef.current?.querySelector<HTMLElement>("[role^='menuitem']")?.focus({ preventScroll: true });
    return () => {
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    };
  }, [open, presence.mounted, held, presence.panelRef]);
  if (!presence.mounted || !held) return null;

  const rect = held.row.getBoundingClientRect();
  const above = rect.bottom + MENU_HEIGHT + 24 > window.innerHeight;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role^='menuitem']")];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };
  return createPortal(
    <div className="afs-menu-layer">
      <div className="search-filter-scrim mike-pop-scrim" data-state={presence.phase} aria-hidden="true" onClick={onClose} />
      <div
        ref={presence.panelRef}
        className="afs-menu mike-pop"
        data-state={presence.phase}
        data-above={above ? "true" : undefined}
        role="menu"
        aria-label={held.food.name}
        style={above ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }}
        onKeyDown={onKeyDown}
      >
        <button type="button" role="menuitemcheckbox" aria-checked={starred} className="search-filter-item" data-testid="search-hold-star" onClick={() => { onStar(held.food); onClose(); }}>
          <svg className="afs-menu-star" data-on={starred ? "true" : undefined} viewBox="0 0 24 24" aria-hidden="true"><path d={STAR} /></svg>
          <span>{starred ? t("Remove from favorites") : t("Add to favorites")}</span>
        </button>
        {held.food.custom ? (
          <button type="button" role="menuitem" className="search-filter-item afs-menu-delete" data-testid="search-hold-delete" onClick={() => { onClose(); onDelete(held.food, held.row); }}>
            <Icon name="trash" size={20} />
            <span>{held.food.customMeal ? t("Delete meal") : t("Delete food")}</span>
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
