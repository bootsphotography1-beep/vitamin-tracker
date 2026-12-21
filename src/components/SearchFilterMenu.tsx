import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { FoodSearchTab } from "../lib/search";
import { Icon } from "./ui/Icon";
import "../styles/motion-tokens.css";
import { usePresence } from "./motion/usePresence";
import { msg, useT } from "../i18n";

const OPTIONS: ReadonlyArray<{ value: FoodSearchTab; label: string }> = [
  { value: "all", label: msg("All foods") },
  { value: "favorites", label: msg("My favorites") },
  { value: "my", label: msg("Custom foods") },
  { value: "meals", label: msg("Custom meals") },
];

/**
 * The Log food catalogue filter: one quiet text + chevron trigger that opens an
 * iOS pull-down style menu (All foods, My favorites, Custom foods, Custom meals). The app has no native
 * menu bridge, so this is an in-app popover; a true UIMenu would need a native
 * Capacitor plugin. The trigger sits above a dimming scrim while open.
 */
export function SearchFilterMenu({ value, onChange, className = "" }: { value: FoodSearchTab; onChange: (value: FoodSearchTab) => void; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const current = OPTIONS.find((o) => o.value === value) ?? OPTIONS[0]!;
  // Mounted through its exit; the popover grows from the trigger (top right) and shrinks back into it.
  const presence = usePresence<HTMLDivElement>(open);

  useEffect(() => {
    if (!open || !presence.mounted) return;
    const idx = Math.max(0, OPTIONS.findIndex((o) => o.value === value));
    itemRefs.current[idx]?.focus({ preventScroll: true });
  }, [open, presence.mounted, value]);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    const items = itemRefs.current.filter((el): el is HTMLButtonElement => el !== null);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => { e.preventDefault(); items[(i + items.length) % items.length]?.focus(); };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Tab") close(false);
  }

  return (
    <div className={`search-filter-menu ${className}`.trim()} data-open={open ? "true" : "false"}>
      <button
        ref={triggerRef}
        type="button"
        className="search-filter-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("Food catalogue: {label}", { label: t(current.label) })}
        data-testid="search-filter-trigger"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); }
        }}
      >
        <span>{t(current.label)}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {presence.mounted ? (
        <>
          <div className="search-filter-scrim mike-pop-scrim" data-state={presence.phase} data-testid={open ? "search-filter-scrim" : undefined} aria-hidden="true" onClick={() => close(true)} />
          <div
            ref={presence.panelRef}
            id={open ? menuId : undefined}
            className="search-filter-popover mike-pop"
            data-state={presence.phase}
            role="menu"
            aria-label={t("Food catalogue")}
            aria-hidden={open ? undefined : true}
            onKeyDown={onMenuKey}
          >
            {OPTIONS.map((o, i) => (
              <button
                key={o.value}
                ref={(el) => { itemRefs.current[i] = el; }}
                type="button"
                role="menuitemradio"
                aria-checked={o.value === value}
                tabIndex={o.value === value ? 0 : -1}
                className="search-filter-item"
                data-value={o.value}
                onClick={() => { onChange(o.value); close(true); }}
              >
                <span className="search-filter-check" aria-hidden="true">{o.value === value ? <Icon name="check" size={16} /> : null}</span>
                <span>{t(o.label)}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
