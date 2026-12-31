import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { haptic } from "../../lib/haptics";
import { useT } from "../../i18n";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { STAR } from "./Row";
import type { SearchActions, SearchChip, SearchTopProps, SearchVariant } from "./slot";

const CHIPS: readonly SearchChip[] = ["all", "favorites", "my", "meals", "protein"];

/** The header and the field stay put, opaque, while the list scrolls under them: "Add to Breakfast" says where + logs. */
export function Top({ variant, chip, onChip, hasQuery, head, field, actions }: SearchTopProps & { variant: SearchVariant }) {
  const fold = useRef<HTMLDivElement>(null);
  useEffect(() => { if (fold.current) fold.current.inert = hasQuery; }, [hasQuery]);
  return (
    <>
      <div className="fsv fsv-pinned" data-variant={variant}>{head}{field}</div>
      {variant === "b" ? null : (
        <div ref={fold} className="fsv fsv-fold fsv-actions-fold" data-variant={variant} data-open={!hasQuery} aria-hidden={hasQuery || undefined}>
          <div><QuickActions actions={actions} onFavorites={() => onChip("favorites")} /></div>
        </div>
      )}
      <Chips variant={variant} chip={chip} onChip={onChip} />
    </>
  );
}

/** Scan barcode ("Barcode" to stay on one line), Create food, Create meal, Favorites. Squares in A, one quiet row in B and C. */
export function QuickActions({ actions, onFavorites }: { actions: SearchActions; onFavorites: () => void }) {
  const t = useT();
  const item = (id: string, icon: ReactNode, label: string, run: () => void, preload?: () => void, name?: string) => (
    <button type="button" className="fsv-action" aria-label={name} data-testid={`search-action-${id}`} onPointerDown={preload} onFocus={preload} onClick={run}>
      {icon}<span>{label}</span>
    </button>
  );
  return (
    <div className="fsv-actions" data-testid="search-actions">
      {item("scan", <Icon name="barcode" size={24} />, "Barcode", actions.scan, actions.preloadScan, t("Scan barcode"))}
      {item("food", <Icon name="edit" size={24} />, "Create food", actions.createFood)}
      {item("meal", <Icon name="mealGeneric" size={24} />, "Create meal", actions.createMeal)}
      {item("favorites", <svg className="ui-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={STAR} /></svg>, t("Favorites"), onFavorites)}
    </div>
  );
}

function Chips({ variant, chip, onChip }: { variant: SearchVariant; chip: SearchChip; onChip: (chip: SearchChip) => void }) {
  const t = useT();
  const reduced = useReducedMotion();
  const row = useRef<HTMLDivElement>(null);
  const labels: Record<SearchChip, string> = { all: t("All"), favorites: t("Favorites"), my: "Mine", meals: t("Meals"), protein: t("Protein") };
  // A chip near the edge comes to the middle, as the row scrolls.
  useEffect(() => {
    const el = row.current;
    const picked = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !picked || el.scrollWidth <= el.clientWidth) return;
    el.scrollTo?.({ left: picked.offsetLeft - (el.clientWidth - picked.offsetWidth) / 2, behavior: reduced ? "auto" : "smooth" });
  }, [chip, reduced]);
  const select = (next: SearchChip) => {
    if (next === chip) return;
    haptic("selection");
    onChip(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = CHIPS.indexOf(chip);
    const next = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? CHIPS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const to = CHIPS[(next + CHIPS.length) % CHIPS.length]!;
    select(to);
    event.currentTarget.querySelector<HTMLElement>(`[data-chip="${to}"]`)?.focus();
  };
  return (
    <div ref={row} className="fsv fsv-chips" data-variant={variant} role="tablist" aria-label={t("Food search results")} data-testid="search-chips" onKeyDown={onKeyDown}>
      {CHIPS.map((id) => (
        <button key={id} type="button" role="tab" className="fsv-chip" data-chip={id} data-testid={`search-chip-${id}`} aria-selected={id === chip} tabIndex={id === chip ? 0 : -1} onClick={() => select(id)}>
          <span>{labels[id]}</span>
        </button>
      ))}
    </div>
  );
}
