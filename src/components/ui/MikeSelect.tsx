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
import { FieldIcon } from "./FieldIcon";
import "../../styles/mike-select.css";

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
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "bottom" | "top";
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
  placeholder = "Choose an option",
  compact = false,
}: MikeSelectProps) {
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
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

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

    const maxHeight = Math.max(
      120,
      Math.min(300, placement === "bottom" ? spaceBelow : spaceAbove),
    );
    const width = Math.max(rect.width, compact ? 156 : rect.width);
    const clampedWidth = Math.min(width, viewportW - 24);
    const left = Math.max(12, Math.min(rect.left, viewportW - clampedWidth - 12));
    const top = placement === "bottom" ? rect.bottom + gap : Math.max(topReserve, rect.top - gap);

    return { top, left, width: clampedWidth, maxHeight, placement };
  }, [options.length, compact]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const currentIdx = options.findIndex((o) => o.value === value);
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
    setCoords(computeCoords());
    setOpen(true);
  }, [disabled, options, value, computeCoords]);

  const selectIndex = useCallback(
    (index: number) => {
      const opt = options[index];
      if (!opt) return;
      onChange(opt.value);
      closeMenu(true);
    },
    [options, onChange, closeMenu],
  );

  useLayoutEffect(() => {
    if (!open) return;
    setCoords(computeCoords());
    const idx = options.findIndex((o) => o.value === value);
    const target = optionRefs.current[idx >= 0 ? idx : 0];
    target?.scrollIntoView?.({ block: "nearest" });
  }, [open, computeCoords, options, value]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlightedIndex((prev) => {
          const next = (prev + 1) % options.length;
          optionRefs.current[next]?.focus({ preventScroll: true });
          return next;
        });
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlightedIndex((prev) => {
          const next = (prev - 1 + options.length) % options.length;
          optionRefs.current[next]?.focus({ preventScroll: true });
          return next;
        });
      } else if (event.key === "Home") {
        event.preventDefault();
        setHighlightedIndex(0);
        optionRefs.current[0]?.focus({ preventScroll: true });
      } else if (event.key === "End") {
        event.preventDefault();
        const last = options.length - 1;
        setHighlightedIndex(last);
        optionRefs.current[last]?.focus({ preventScroll: true });
      }
    };
    const onResize = () => setCoords(computeCoords());
    const onScroll = (event: Event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) {
        return;
      }
      closeMenu(false);
    };

    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, options.length, closeMenu, computeCoords]);

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) closeMenu(true);
      else openMenu();
    }
  };

  const portalHost =
    typeof document !== "undefined"
      ? (triggerRef.current?.closest("dialog") ?? document.body)
      : null;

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
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.detail ? (
            <span className="mike-dropdown-detail">{selectedOption.detail}</span>
          ) : null}
        </span>
        <span className={`mike-dropdown-chevron${open ? " is-open" : ""}`} aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {open && portalHost
        ? createPortal(
            <div className="mike-dropdown-layer" data-placement={coords?.placement ?? "bottom"}>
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
                className="mike-dropdown-menu"
                style={
                  coords
                    ? {
                        top: `${coords.top}px`,
                        left: `${coords.left}px`,
                        width: `${coords.width}px`,
                        maxHeight: `${coords.maxHeight}px`,
                      }
                    : undefined
                }
              >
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
                        {selected ? <FieldIcon name="check" size={14} /> : null}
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
