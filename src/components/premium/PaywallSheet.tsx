import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type TouchEvent,
} from "react";
import {
  formatOfferCountdown,
  type CountdownParts,
  type PaywallDismissMethod,
  type PaywallVariant,
  type PremiumBenefit,
} from "../../lib/premiumOffer";
import { setVisibleInterval } from "../../lib/visibleInterval";
import "../../styles/premium-paywall.css";
import { useExitGhost, useMergedRefs } from "../motion/exitGhost";
import { useT } from "../../i18n";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest("[inert], [aria-hidden='true']"),
  );
}

/** Restore focus to the opener, or to Today's main container for an auto-shown sheet. */
function restoreFocus(opener: HTMLElement | null): void {
  if (opener?.isConnected) {
    opener.focus({ preventScroll: true });
    return;
  }
  const fallback = document.querySelector<HTMLElement>("main, [role='main'], .today-view, .diary-screen");
  if (!fallback?.isConnected) return;
  if (!fallback.hasAttribute("tabindex")) fallback.tabIndex = -1;
  fallback.focus({ preventScroll: true });
}

/** Returns live offer countdown parts, ticking every second unless `nowOverride` is given. */
export function useOfferCountdown(nowOverride?: number | Date): CountdownParts {
  const [countdown, setCountdown] = useState<CountdownParts>(() => formatOfferCountdown(nowOverride));

  useEffect(() => {
    if (nowOverride !== undefined) {
      setCountdown(formatOfferCountdown(nowOverride));
      return undefined;
    }
    setCountdown(formatOfferCountdown());
    // The countdown rests while the page is hidden and reads once on return.
    return setVisibleInterval(() => {
      setCountdown(formatOfferCountdown());
    }, 1000);
  }, [nowOverride]);

  return countdown;
}

/** Renders one of the paywall benefit icons (Round 11 spec, plus log and MCP). */
export function BenefitIcon({ id, size = 16 }: { id: PremiumBenefit["id"]; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {id === "log" && (
        <>
          <path d="M3 13l.8-3L10.6 3.2l2.2 2.2L6 12.2z" />
          <path d="M9.4 4.4l2.2 2.2" />
        </>
      )}
      {id === "mcp" && (
        <>
          <path d="M6.6 9.4l2.8-2.8" />
          <path d="M5.2 7.6L4 8.8a2.3 2.3 0 0 0 3.2 3.2l1.2-1.2" />
          <path d="M10.8 8.4L12 7.2A2.3 2.3 0 0 0 8.8 4L7.6 5.2" />
        </>
      )}
      {id === "coach" && <path d="M2 8h12M3.5 5v6M6 3v10M10 3v10M12.5 5v6" />}
      {id === "future" && (
        <path d="M8 2.5l1.6 3.4 3.7.4-2.8 2.5.8 3.7L8 10.6l-3.3 1.9.8-3.7-2.8-2.5 3.7-.4z" />
      )}
      {id === "nopaywall" && <path d="M4 8.5l2.5 2.5L12 5" />}
    </svg>
  );
}

export interface PaywallSheetProps {
  open: boolean;
  variant: PaywallVariant | "claimed";
  ariaLabel: string;
  onDismiss?: (method: PaywallDismissMethod) => void;
  showCloseButton?: boolean;
  auraClassName?: string;
  className?: string;
  /** Mounted inside the sheet, behind the copy (e.g. the full-screen 3D ring canvas). */
  backdrop?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

const SWIPE_DISMISS_PX = 80;

/**
 * Shared accessible modal sheet for the Round 11 paywall variants and claimed screen.
 * Provides focus trapping, focus restoration, Escape and swipe-down dismissal, and a pinned footer.
 */
export function PaywallSheet({
  open,
  variant,
  ariaLabel,
  onDismiss,
  showCloseButton = true,
  auraClassName,
  className,
  backdrop,
  footer,
  children,
}: PaywallSheetProps) {
  const t = useT();
  const sheetRef = useRef<HTMLDivElement>(null);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet");
  const sheetNodeRef = useMergedRefs<HTMLDivElement>(sheetRef, exitRef);
  const scrollRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const swipeRef = useRef<{ startY: number; startX: number; dy: number; active: boolean } | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      const active = document.activeElement;
      openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      const sheet = sheetRef.current;
      if (sheet && (!active || !sheet.contains(active))) {
        sheet.focus({ preventScroll: true });
      }
      return;
    }

    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const opener = openerRef.current;
      openerRef.current = null;
      restoreFocus(opener);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const opener = openerRef.current;
        openerRef.current = null;
        restoreFocus(opener);
      }
    };
  }, []);

  if (!open) return null;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (!event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault();
        onDismiss?.("escape");
      }
      return;
    }

    if (event.key !== "Tab") return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const items = getFocusableElements(sheet);
    if (items.length === 0) {
      event.preventDefault();
      sheet.focus({ preventScroll: true });
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    const idx = active ? items.indexOf(active) : -1;
    if (event.shiftKey) {
      if (idx <= 0) {
        event.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      }
    } else if (idx === -1 || idx === items.length - 1) {
      event.preventDefault();
      items[0].focus({ preventScroll: true });
    }
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (!onDismiss || event.touches.length !== 1) return;
    const scroller = scrollRef.current;
    if (scroller && scroller.scrollTop > 2) return;
    const touch = event.touches[0];
    swipeRef.current = {
      startY: touch.clientY,
      startX: touch.clientX,
      dy: 0,
      active: true,
    };
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || !swipe.active || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dy = touch.clientY - swipe.startY;
    const dx = touch.clientX - swipe.startX;
    if (dy < -8 || (Math.abs(dx) > Math.abs(dy) * 1.2 && dy < 16)) {
      swipeRef.current = null;
      if (sheetRef.current) sheetRef.current.style.removeProperty("transform");
      return;
    }
    swipe.dy = Math.max(0, dy);
    if (sheetRef.current && swipe.dy > 0) {
      sheetRef.current.style.transform = `translate3d(0, ${swipe.dy.toFixed(1)}px, 0)`;
    }
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    swipeRef.current = null;
    if (sheetRef.current) {
      sheetRef.current.style.removeProperty("transform");
    }
    if (!swipe || !swipe.active) return;

    const touch = event.changedTouches[0];
    const finalDy = touch ? Math.max(swipe.dy, touch.clientY - swipe.startY) : swipe.dy;
    if (finalDy >= SWIPE_DISMISS_PX) {
      onDismiss?.("swipe");
    }
  };

  const handleTouchCancel = () => {
    swipeRef.current = null;
    if (sheetRef.current) {
      sheetRef.current.style.removeProperty("transform");
    }
  };

  return (
    <div
      ref={sheetNodeRef}
      className={`pw-sheet${showCloseButton ? "" : " pw-sheet-bare"}${className ? ` ${className}` : ""}`}
      data-variant={variant}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      <div className={`pw-aura${auraClassName ? ` ${auraClassName}` : ""}`} aria-hidden="true" />
      {backdrop}
      {showCloseButton && (
        <div className="pw-top">
          <button
            type="button"
            className="pw-close"
            aria-label={t("Close")}
            onClick={() => onDismiss?.("close")}
          >
            ✕
          </button>
        </div>
      )}
      <div ref={scrollRef} className="pw-scroll">
        <div className="pw-pad">{children}</div>
      </div>
      {footer ? <div className="pw-foot">{footer}</div> : null}
    </div>
  );
}
