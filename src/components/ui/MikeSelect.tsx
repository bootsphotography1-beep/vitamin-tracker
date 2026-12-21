import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { usePresence } from "../motion/usePresence";
import { useReducedMotion } from "../motion/useReducedMotion";
import { useT } from "../../i18n";

export interface MikeSelectOption {
  value: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
}

export interface MikeSelectProps {
  id?: string;
  value: string;
  options: readonly MikeSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  testId?: string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  compact?: boolean;
  /** Compact pills pinned above the options (e.g. 18 / 25 / 35…). Tapping one
   *  scrolls that option to the top of the listbox without closing the menu. */
  quickJumps?: ReadonlyArray<{ label: string; value: string }>;
  /** When a value is chosen, shows a Clear control in the sticky menu header. */
  clearLabel?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "bottom" | "top";
  /** Horizontal transform origin, in px from the menu's left edge: the trigger's centre, so the menu grows out of it. */
  originX: number;
}

/**
 * Custom app-matched dropdown replacing generic native `<select>` popovers.
 * Renders its listbox via portal (inside the nearest `<dialog>` if open in a
 * top-layer modal, else `document.body`), supports full keyboard navigation,
 * safe-area/dock-aware placement, optional leading icons, and Mike's Light &
 * Dark Ocean-Blue design system.
 */
export function MikeSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  testId,
  disabled = false,
  className = "",
  placeholder,
  compact = false,
  quickJumps,
  clearLabel,
}: MikeSelectProps) {
  const t = useT();
  const effectivePlaceholder = placeholder ?? t("Choose an option");
  const autoId = useId();
  const triggerId = id ?? `mike-select-${autoId}`;
  const listboxId = `${triggerId}-listbox`;

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(() => {
    const idx = options.findIndex((o) => o.value === value);
    return idx >= 0 ? idx : 0;
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  // The menu stays mounted through its exit (usePresence); menuRef is the animated panel.
  const presence = usePresence<HTMLDivElement>(open);
  const menuRef = presence.panelRef;
  const quickHeaderRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openedAtRef = useRef(0);
  const reducedMotion = useReducedMotion();
  // Latest-value mirrors: the native document listeners below must never read
  // stale state, and no focus call may hide inside a setState updater.
  const openRef = useRef(open);
  openRef.current = open;
  const highlightedRef = useRef(highlightedIndex);
  highlightedRef.current = highlightedIndex;

  const selectedOption = options.find((o) => o.value === value) ?? null;

  const computeCoords = useCallback((): MenuCoords | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth || 390;
    const viewportH = window.innerHeight || 844;
    const insideDialog = Boolean(trigger.closest("dialog"));
    const bottomReserve = insideDialog ? 16 : 92;
    const topReserve = 16;
    const gap = 6;
    const estimatedHeight = Math.min(280, Math.max(56, options.length * 46 + 14));

    const spaceBelow = viewportH - rect.bottom - bottomReserve - gap;
    const spaceAbove = rect.top - topReserve - gap;
    const placement: "bottom" | "top" =
      spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove ? "bottom" : "top";

    const width = Math.max(rect.width, compact ? 156 : rect.width);
    const clampedWidth = Math.min(width, viewportW - 24);
    const left = Math.max(12, Math.min(rect.left, viewportW - clampedWidth - 12));
    const originX = Math.max(16, Math.min(clampedWidth - 16, rect.left + rect.width / 2 - left));

    if (placement === "bottom") {
      const top = rect.bottom + gap;
      const maxHeight = Math.max(120, Math.min(300, spaceBelow));
      return { top, left, width: clampedWidth, maxHeight, placement, originX };
    }

    // Use layout-native `bottom` positioning instead of `transform: translateY(-100%)`
    // so WebKit accessibility & touch hitboxes stay 1:1 with the rendered listbox.
    const bottom = Math.max(12, viewportH - rect.top + gap);
    const availableAbove = Math.max(120, viewportH - bottom - topReserve);
    const maxHeight = Math.min(300, availableAbove);
    return { bottom, left, width: clampedWidth, maxHeight, placement, originX };
  }, [options.length, compact]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) {
      requestAnimationFrame(() => {
        // Rapid close → reopen: a stale frame must not pull focus back to the trigger.
        if (openRef.current) return;
        triggerRef.current?.focus({ preventScroll: true });
      });
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const currentIdx = options.findIndex((o) => o.value === value);
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
    openedAtRef.current = performance.now();
    setCoords(computeCoords());
    setOpen(true);
  }, [disabled, options, value, computeCoords]);

  /** Scroll the menu itself just enough to reveal an option — never the page.
   *  `smooth` glides, unless Reduce Motion is on, in which case it jumps. */
  const revealInMenu = useCallback(
    (index: number, smooth: boolean) => {
      const menu = menuRef.current;
      const option = optionRefs.current[index];
      if (!menu || !option) return;
      const menuRect = menu.getBoundingClientRect();
      const optionRect = option.getBoundingClientRect();
      // The sticky quick header overlays the top of the scroll area.
      const viewTop = menuRect.top + (quickHeaderRef.current?.offsetHeight ?? 0);
      let delta = 0;
      if (optionRect.top < viewTop) delta = optionRect.top - viewTop;
      else if (optionRect.bottom > menuRect.bottom) delta = optionRect.bottom - menuRect.bottom;
      if (delta === 0) return;
      const top = menu.scrollTop + delta;
      if (smooth && !reducedMotion && typeof menu.scrollTo === "function") {
        menu.scrollTo({ top, behavior: "smooth" });
      } else {
        menu.scrollTop = top;
      }
    },
    [reducedMotion],
  );

  /** Focus an option without scrolling the page, then reveal it inside the menu. */
  const focusOption = useCallback(
    (index: number, smooth: boolean) => {
      optionRefs.current[index]?.focus({ preventScroll: true });
      revealInMenu(index, smooth);
    },
    [revealInMenu],
  );

  /** Keyboard highlight move: state first, focus after — never inside an updater. */
  const highlightOption = useCallback(
    (index: number) => {
      highlightedRef.current = index;
      setHighlightedIndex(index);
      focusOption(index, true);
    },
    [focusOption],
  );

  const selectIndex = useCallback(
    (index: number) => {
      const opt = options[index];
      if (!opt) return;
      onChange(opt.value);
      closeMenu(true);
    },
    [options, onChange, closeMenu],
  );

  /** Jump to a matching option at the top of the scrollable list, keeping the
   *  dropdown open so a person can keep browsing neighbouring ages. */
  const jumpToValue = useCallback(
    (targetValue: string) => {
      const idx = options.findIndex((o) => o.value === targetValue);
      if (idx < 0) return;
      highlightedRef.current = idx;
      setHighlightedIndex(idx);
      const option = optionRefs.current[idx];
      const menu = menuRef.current;
      if (option && menu) {
        const headerHeight = quickHeaderRef.current?.offsetHeight ?? 0;
        const top = Math.max(0, option.offsetTop - headerHeight - 4);
        // Reduce Motion: land on the option instantly instead of gliding.
        if (!reducedMotion && typeof menu.scrollTo === "function") {
          menu.scrollTo({ top, behavior: "smooth" });
        } else {
          menu.scrollTop = top;
        }
      }
      option?.focus({ preventScroll: true });
    },
    [options, reducedMotion],
  );

  // Runs again once the menu is in the DOM (it mounts a commit after `open`, in its starting pose).
  useLayoutEffect(() => {
    if (!open || !presence.mounted) return;
    setCoords(computeCoords());
    const idx = options.findIndex((o) => o.value === value);
    // Reveal inside the menu only: scrollIntoView would scroll the page behind the portal too.
    revealInMenu(idx >= 0 ? idx : 0, false);
  }, [open, presence.mounted, computeCoords, options, value, revealInMenu]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      } else if (event.key === "Tab") {
        closeMenu(false);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length === 0) return;
        highlightOption((highlightedRef.current + 1) % options.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length === 0) return;
        highlightOption((highlightedRef.current - 1 + options.length) % options.length);
      } else if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length === 0) return;
        highlightOption(0);
      } else if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length === 0) return;
        highlightOption(options.length - 1);
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const onResize = () => setCoords(computeCoords());
    const onScroll = (event: Event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) {
        return;
      }
      if (performance.now() - openedAtRef.current < 180) {
        setCoords(computeCoords());
        return;
      }
      closeMenu(false);
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, options.length, closeMenu, computeCoords, highlightOption]);

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        focusOption(highlightedRef.current, true);
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) closeMenu(true);
      else openMenu();
    }
  };

  const portalHost =
    typeof document !== "undefined"
      ? (triggerRef.current?.closest("dialog") ?? document.body)
      : null;

  // The menu stays mounted through its exit animation; while closing it must not
  // take focus (or taps) even though it is still in the DOM.
  const closingInert = presence.phase === "closing" ? { inert: "" } : {};

  return (
    <div className={`mike-dropdown${compact ? " mike-dropdown--compact" : ""}${className ? ` ${className}` : ""}`}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        data-testid={testId}
        data-value={value}
        data-open={open ? "true" : undefined}
        disabled={disabled}
        className={`mike-dropdown-trigger${open ? " is-open" : ""}${!selectedOption ? " is-placeholder" : ""}`}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="mike-dropdown-trigger-content">
          {selectedOption?.icon ? (
            <span className="mike-dropdown-icon" aria-hidden="true">
              {selectedOption.icon}
            </span>
          ) : null}
          <span className="mike-dropdown-label">
            {selectedOption ? selectedOption.label : effectivePlaceholder}
          </span>
          {selectedOption?.detail ? (
            <span className="mike-dropdown-detail">{selectedOption.detail}</span>
          ) : null}
        </span>
        <span className={`mike-dropdown-chevron${open ? " is-open" : ""}`} aria-hidden="true">
          <Icon name="chevronDown" size={16} />
        </span>
      </button>

      {presence.mounted && portalHost
        ? createPortal(
            <div className="mike-dropdown-layer" data-placement={coords?.placement ?? "bottom"} data-state={presence.phase}>
              <div
                className="mike-dropdown-backdrop"
                aria-hidden="true"
                onMouseDown={(event) => {
                  event.preventDefault();
                  closeMenu(true);
                }}
                onClick={() => closeMenu(true)}
              />
              <div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                data-testid={testId ? `${testId}-listbox` : undefined}
                data-placement={coords?.placement ?? "bottom"}
                className="mike-dropdown-menu mike-pop"
                data-state={presence.phase}
                aria-hidden={presence.phase === "closing" ? true : undefined}
                {...closingInert}
                style={
                  coords
                    ? {
                        ...(coords.placement === "bottom"
                          ? { top: `${coords.top}px` }
                          : { bottom: `${coords.bottom}px` }),
                        left: `${coords.left}px`,
                        width: `${coords.width}px`,
                        maxHeight: `${coords.maxHeight}px`,
                        ["--mike-pop-origin" as string]: `${coords.originX}px ${coords.placement === "bottom" ? "0px" : "100%"}`,
                        ["--mike-pop-dy" as string]: coords.placement === "bottom" ? "-4px" : "4px",
                      }
                    : undefined
                }
              >
                {quickJumps?.length || (clearLabel && value !== "") ? (
                  <div ref={quickHeaderRef} className="mike-dropdown-quick-header">
                    {quickJumps?.length ? (
                      <div className="mike-dropdown-quick-jumps" role="group" aria-label={t("Quick picks")}>
                        {quickJumps.map((jump) => (
                          <button
                            key={jump.value}
                            type="button"
                            className="mike-dropdown-quick-pill"
                            data-value={jump.value}
                            onClick={() => jumpToValue(jump.value)}
                          >
                            {jump.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {clearLabel && value !== "" ? (
                      <button
                        type="button"
                        className="mike-dropdown-clear"
                        data-testid={testId ? `${testId}-clear` : undefined}
                        onClick={() => {
                          onChange("");
                          closeMenu(true);
                        }}
                      >
                        {clearLabel}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {options.map((opt, index) => {
                  const selected = opt.value === value;
                  const active = index === highlightedIndex;
                  return (
                    <button
                      key={opt.value}
                      ref={(el) => {
                        optionRefs.current[index] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-value={opt.value}
                      className={`mike-dropdown-option${selected ? " is-selected" : ""}${active ? " is-active" : ""}`}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onClick={() => selectIndex(index)}
                    >
                      <span className="mike-dropdown-option-main">
                        {opt.icon ? (
                          <span className="mike-dropdown-icon" aria-hidden="true">
                            {opt.icon}
                          </span>
                        ) : null}
                        <span className="mike-dropdown-option-text">{opt.label}</span>
                        {opt.detail ? (
                          <span className="mike-dropdown-option-detail">{opt.detail}</span>
                        ) : null}
                      </span>
                      <span className={`mike-dropdown-check${selected ? " is-visible" : ""}`} aria-hidden="true">
                        {selected ? <Icon name="check" size={16} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>,
            portalHost,
          )
        : null}
    </div>
  );
}
