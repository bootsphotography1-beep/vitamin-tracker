import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { usePresence } from "../motion/usePresence";
import { useReducedMotion } from "../motion/useReducedMotion";
import { useT } from "../../i18n";

export interface MikeMultiSelectOption {
  value: string;
  label: string;
  detail?: string;
}

export interface MikeMultiSelectProps {
  id?: string;
  values: readonly string[];
  options: readonly MikeMultiSelectOption[];
  onChange: (nextValues: string[]) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  testId?: string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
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
 * Custom app-matched multi-select dropdown menu sharing MikeSelect's exact
 * Light & Dark design language. Tapping rows toggles items in place without
 * dismissing the menu, with a clean Clear / Done action bar at the bottom.
 */
export function MikeMultiSelect({
  id,
  values,
  options,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  testId,
  disabled = false,
  className = "",
  placeholder,
}: MikeMultiSelectProps) {
  const t = useT();
  const effectivePlaceholder = placeholder ?? t("None selected");
  const autoId = useId();
  const triggerId = id ?? `mike-multiselect-${autoId}`;
  const listboxId = `${triggerId}-listbox`;

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const triggerRef = useRef<HTMLButtonElement>(null);
  // The menu stays mounted through its exit (usePresence); menuRef is the animated panel.
  const presence = usePresence<HTMLDivElement>(open);
  const menuRef = presence.panelRef;
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openedAtRef = useRef(0);
  // The options scroll in their own area inside the menu; the footer stays pinned.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  // Latest-value mirrors: the native document listeners below must never read
  // stale state, and no focus call may hide inside a setState updater.
  const openRef = useRef(open);
  openRef.current = open;
  const highlightedRef = useRef(highlightedIndex);
  highlightedRef.current = highlightedIndex;

  const selectedSet = new Set(values);
  const selectedLabels = options
    .filter((o) => selectedSet.has(o.value))
    .map((o) => o.label);

  const summaryText =
    selectedLabels.length === 0
      ? effectivePlaceholder
      : selectedLabels.length <= 2
        ? selectedLabels.join(", ")
        : `${selectedLabels.slice(0, 2).join(", ")} +${selectedLabels.length - 2}`;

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
    const estimatedHeight = Math.min(340, Math.max(108, options.length * 46 + 60));

    const spaceBelow = viewportH - rect.bottom - bottomReserve - gap;
    const spaceAbove = rect.top - topReserve - gap;
    const placement: "bottom" | "top" =
      spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove ? "bottom" : "top";

    const clampedWidth = Math.min(rect.width, viewportW - 24);
    const left = Math.max(12, Math.min(rect.left, viewportW - clampedWidth - 12));
    const originX = Math.max(16, Math.min(clampedWidth - 16, rect.left + rect.width / 2 - left));

    if (placement === "bottom") {
      const top = rect.bottom + gap;
      const maxHeight = Math.max(140, Math.min(340, spaceBelow));
      return { top, left, width: clampedWidth, maxHeight, placement, originX };
    }

    // Use layout-native `bottom` positioning instead of `transform: translateY(-100%)`
    // so WebKit accessibility & touch hitboxes stay 1:1 with the rendered listbox.
    const bottom = Math.max(12, viewportH - rect.top + gap);
    const availableAbove = Math.max(140, viewportH - bottom - topReserve);
    const maxHeight = Math.min(340, availableAbove);
    return { bottom, left, width: clampedWidth, maxHeight, placement, originX };
  }, [options.length]);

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
    setHighlightedIndex(0);
    openedAtRef.current = performance.now();
    setCoords(computeCoords());
    setOpen(true);
  }, [disabled, options.length, computeCoords]);

  /** Scroll the options area just enough to reveal an option — never the page.
   *  `smooth` glides, unless Reduce Motion is on, in which case it jumps. */
  const revealInMenu = useCallback(
    (index: number, smooth: boolean) => {
      const scroller = scrollerRef.current;
      const option = optionRefs.current[index];
      if (!scroller || !option) return;
      const viewRect = scroller.getBoundingClientRect();
      const optionRect = option.getBoundingClientRect();
      let delta = 0;
      if (optionRect.top < viewRect.top) delta = optionRect.top - viewRect.top;
      else if (optionRect.bottom > viewRect.bottom) delta = optionRect.bottom - viewRect.bottom;
      if (delta === 0) return;
      const top = scroller.scrollTop + delta;
      if (smooth && !reducedMotion && typeof scroller.scrollTo === "function") {
        scroller.scrollTo({ top, behavior: "smooth" });
      } else {
        scroller.scrollTop = top;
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

  const toggleValue = useCallback(
    (optionValue: string) => {
      const next = values.includes(optionValue)
        ? values.filter((v) => v !== optionValue)
        : [...values, optionValue];
      onChange(next);
    },
    [values, onChange],
  );

  useLayoutEffect(() => {
    if (!open) return;
    setCoords(computeCoords());
  }, [open, computeCoords]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      } else if (event.key === "Tab") {
        // Keep Tab clean: move between inside menu actions, or close when
        // leaving the menu so an open listbox never floats over other controls.
        const focusables = menuRef.current
          ? Array.from(menuRef.current.querySelectorAll<HTMLElement>("button:not(:disabled)"))
          : [];
        const active = document.activeElement as HTMLElement | null;
        if (focusables.length === 0) {
          closeMenu(false);
          return;
        }
        if (active === triggerRef.current && !event.shiftKey) {
          event.preventDefault();
          focusables[0]?.focus({ preventScroll: true });
          return;
        }
        const inside = Boolean(active && menuRef.current?.contains(active));
        if (!inside) {
          closeMenu(false);
          return;
        }
        const idx = focusables.indexOf(active!);
        if ((event.shiftKey && idx <= 0) || (!event.shiftKey && idx >= focusables.length - 1)) {
          closeMenu(false);
        }
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length === 0) return;
        const fromTrigger = document.activeElement === triggerRef.current;
        highlightOption(fromTrigger ? 0 : (highlightedRef.current + 1) % options.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length === 0) return;
        const fromTrigger = document.activeElement === triggerRef.current;
        highlightOption(fromTrigger ? options.length - 1 : (highlightedRef.current - 1 + options.length) % options.length);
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
      if (options.length === 0) return;
      if (!open) {
        openMenu();
      } else {
        highlightOption(event.key === "ArrowUp" ? options.length - 1 : 0);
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
    <div className={`mike-dropdown${className ? ` ${className}` : ""}`}>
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
        data-count={selectedLabels.length}
        data-open={open ? "true" : undefined}
        disabled={disabled}
        className={`mike-dropdown-trigger${open ? " is-open" : ""}${selectedLabels.length === 0 ? " is-placeholder" : ""}`}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="mike-dropdown-trigger-content">
          <span className="mike-dropdown-label">{summaryText}</span>
          {selectedLabels.length > 0 ? (
            <span className="mike-dropdown-count">{selectedLabels.length}</span>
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
                aria-multiselectable="true"
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                data-testid={testId ? `${testId}-listbox` : undefined}
                data-placement={coords?.placement ?? "bottom"}
                className="mike-dropdown-menu mike-dropdown-menu--multi mike-pop"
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
                <div ref={scrollerRef} className="mike-dropdown-options-scroll">
                  {options.map((opt, index) => {
                    const selected = selectedSet.has(opt.value);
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
                        onClick={() => toggleValue(opt.value)}
                      >
                        <span className="mike-dropdown-option-main">
                          <span className={`mike-dropdown-box${selected ? " is-checked" : ""}`} aria-hidden="true">
                            {selected ? <Icon name="check" size={16} /> : null}
                          </span>
                          <span className="mike-dropdown-option-text">{opt.label}</span>
                          {opt.detail ? (
                            <span className="mike-dropdown-option-detail">{opt.detail}</span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mike-dropdown-multi-footer">
                  <button
                    type="button"
                    className="mike-dropdown-multi-clear"
                    disabled={values.length === 0}
                    onClick={() => onChange([])}
                  >
                    {t("Clear all")}
                  </button>
                  <button
                    type="button"
                    className="mike-dropdown-multi-done"
                    onClick={() => closeMenu(true)}
                  >
                    {t("Done")}
                  </button>
                </div>
              </div>
            </div>,
            portalHost,
          )
        : null}
    </div>
  );
}
