import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type TouchEvent } from "react";
import { useAppState } from "../state/AppStateContext";
import { RouteFooterContext } from "./AppShell";
import { SearchScreen } from "./SearchScreen";
import { PortionScreen } from "./PortionScreen";
import { DeferredScreen, deferredScreen } from "./DeferredScreen";
import { QuickLogActions } from "./StickyActions";
import { useReducedMotion } from "./motion/useReducedMotion";

const CustomFoodScreen = deferredScreen(async () => (await import("./CustomFoodScreen")).CustomFoodScreen);
const QuickLogScreen = deferredScreen(async () => (await import("./QuickLogScreen")).QuickLogScreen);

type SheetSubRoute = "search" | "quick-log" | "repeat-meal" | "portion" | "custom";

const SUBROUTE_DEPTH: Record<SheetSubRoute, number> = {
  search: 0,
  "quick-log": 0,
  "repeat-meal": 1,
  portion: 1,
  custom: 1,
};

/** Controls Tab can reach inside a container (disabled and hidden ones are left out). */
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function focusablesIn(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => !el.closest("[inert]") && el.getClientRects().length > 0);
}

export interface AddFoodSheetProps {
  open: boolean;
  /** Called right as the sheet starts closing so the bottom dock springs back up. */
  onClosing?: () => void;
}

/**
 * Full-screen iOS-style slide-up modal sheet for Add food (`+`), Search,
 * Barcode scan, Snap meal photo, Quick Log, Custom food, and new-entry Portion.
 *
 * - Rises smoothly from the bottom over the dock with a subtle spring overshoot.
 * - A modal dialog (`role="dialog"`, `aria-modal`): focus moves into it on open,
 *   Tab and Shift+Tab cycle inside it, and focus returns to the opening control
 *   on close. While open, the page and dock behind it are `inert` (the caller
 *   sets that); a dialog opened from inside the sheet is trapped the same way.
 * - Slides smoothly back down on close (marked `aria-hidden` while exiting so
 *   underlying Diary is immediately interactive and accessible).
 * - Supports interactive pull-down-to-dismiss when scrolled at the top.
 * - Steps inside the sheet (Search → Portion, Search → Custom food) push
 *   right-to-left and pop left-to-right cleanly.
 */
export function AddFoodSheet({ open, onClosing }: AddFoodSheetProps) {
  const { state, dispatch } = useAppState();
  const reduced = useReducedMotion();
  const [rendered, setRendered] = useState(open);
  const [phase, setPhase] = useState<"entering" | "open" | "exiting">(open ? "entering" : "exiting");
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);

  const sheetRef = useRef<HTMLDivElement>(null);
  /** The control that had focus when the sheet opened; focus returns there on close. */
  const openerRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const onClosingRef = useRef(onClosing);
  onClosingRef.current = onClosing;
  const logMotionStarting = state.pendingLogMotion != null;
  const logMotionStartingRef = useRef(logMotionStarting);
  logMotionStartingRef.current = logMotionStarting;

  const subRoute: SheetSubRoute = state.search.open
    ? "search"
    : state.portion && !state.portion.entryId
      ? "portion"
      : state.customOpen
        ? "custom"
        : state.quickLog.reviewingMeal
          ? "repeat-meal"
          : "quick-log";

  const prevSubRoute = useRef<SheetSubRoute>(subRoute);
  const lastContentRef = useRef<ReactNode>(null);

  // Pull-down gesture state (zero React state updates during drag)
  const pull = useRef<{
    id: number;
    startY: number;
    startX: number;
    lastY: number;
    lastTime: number;
    vy: number;
    dy: number;
    active: boolean;
  } | null>(null);

  // Lifecycle: enter with spring overshoot on open, smooth drop on close.
  useEffect(() => {
    if (open && !wasOpen.current) {
      wasOpen.current = true;
      const active = document.activeElement;
      openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setRendered(true);
      setPhase("entering");
      const timer = window.setTimeout(() => setPhase("open"), reduced ? 16 : 590);
      return () => window.clearTimeout(timer);
    }
    if (!open && wasOpen.current) {
      wasOpen.current = false;
      onClosingRef.current?.();
      // Hand focus back to the control that opened the sheet. The caller releases
      // `inert` in the same commit, so the opener is reachable again.
      const opener = openerRef.current;
      openerRef.current = null;
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body || sheetRef.current?.contains(active))) {
        opener.focus({ preventScroll: true });
      }
      // A new log starts the log-to-ring motion on Today: the sheet must not stay
      // on screen over the entering food card, so it goes at once. A manual close
      // keeps the smooth slide-down.
      if (reduced || logMotionStartingRef.current) {
        setRendered(false);
        setPhase("exiting");
        return;
      }
      setPhase("exiting");
      const timer = window.setTimeout(() => setRendered(false), 440);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open, reduced]);

  // Focus moves into the dialog when it opens and when its content changes, unless
  // something inside it already has focus (a dialog opened from inside keeps its own).
  useEffect(() => {
    if (!open || !rendered) return;
    const el = sheetRef.current;
    if (!el) return;
    const active = document.activeElement;
    if (active && el.contains(active)) return;
    el.focus({ preventScroll: true });
  }, [open, rendered, subRoute]);

  // Directional horizontal push/pop between screens INSIDE the sheet
  useLayoutEffect(() => {
    const from = prevSubRoute.current;
    prevSubRoute.current = subRoute;
    if (!open || reduced || from === subRoute) return;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;

    const el = bodyRef.current;
    if (!el) return;
    const pushing = SUBROUTE_DEPTH[subRoute] > SUBROUTE_DEPTH[from];
    const keyframes: Keyframe[] = pushing
      ? [
          { opacity: 0.9, transform: "translate3d(92%, 0, 0)" },
          { opacity: 1, transform: "translate3d(-5px, 0, 0)", offset: 0.76 },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ]
      : [
          { opacity: 0.88, transform: "translate3d(-38%, 0, 0)" },
          { opacity: 1, transform: "translate3d(4px, 0, 0)", offset: 0.78 },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ];
    const anim = el.animate?.(keyframes, {
      duration: pushing ? 420 : 380,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
    return () => anim?.cancel();
  }, [subRoute, open, reduced]);

  const dismissSheet = () => {
    if (state.search.open) {
      dispatch({ type: "closeSearch" });
    } else if (state.portion && !state.portion.entryId) {
      dispatch({ type: "closePortion" });
    } else if (state.customOpen) {
      dispatch({ type: "closeCustom" });
    } else if (state.quickLog.open) {
      dispatch({ type: "closeQuickLog" });
    }
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (!open || reduced || event.touches.length !== 1) return;
    if (document.documentElement.hasAttribute("data-mike-voice-over")) return;
    const target = event.target as Element | null;
    // The sheet is itself role="dialog", so only a dialog nested inside it stops the pull.
    const nestedDialog = target?.closest("[role='dialog']");
    if (nestedDialog && nestedDialog !== sheetRef.current) return;
    if (target?.closest("input, textarea, [role='listbox'], [role='slider']")) return;
    const scroller = scrollRef.current;
    const onGrabBar = Boolean(target?.closest(".mike-add-sheet-grab-bar"));
    if (!onGrabBar && scroller && scroller.scrollTop > 2) return;

    const t = event.touches[0];
    pull.current = {
      id: t.identifier,
      startY: t.clientY,
      startX: t.clientX,
      lastY: t.clientY,
      lastTime: performance.now(),
      vy: 0,
      dy: 0,
      active: false,
    };
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const p = pull.current;
    if (!p || event.touches.length !== 1) return;
    const t = event.touches[0];
    if (t.identifier !== p.id) return;

    const dy = t.clientY - p.startY;
    const dx = t.clientX - p.startX;
    if (!p.active) {
      if (dy < -8 || Math.abs(dx) > Math.abs(dy) * 1.1) {
        pull.current = null;
        return;
      }
      if (dy > 14 && dy > Math.abs(dx) * 1.3) {
        p.active = true;
      } else {
        return;
      }
    }

    const now = performance.now();
    p.vy = (t.clientY - p.lastY) / Math.max(1, now - p.lastTime);
    p.lastY = t.clientY;
    p.lastTime = now;
    p.dy = Math.max(0, dy);
    if (sheetRef.current) {
      sheetRef.current.style.transform = `translate3d(0, ${p.dy.toFixed(1)}px, 0)`;
    }
  };

  const finishPull = () => {
    const p = pull.current;
    pull.current = null;
    const el = sheetRef.current;
    if (!p || !p.active || !el) return;

    const shouldClose = p.dy >= 110 || (p.vy > 0.55 && p.dy >= 48);
    if (shouldClose) {
      el.style.removeProperty("transform");
      dismissSheet();
    } else {
      const anim = el.animate?.(
        [
          { transform: `translate3d(0, ${p.dy}px, 0)` },
          { transform: "translate3d(0, -5px, 0)", offset: 0.76 },
          { transform: "translate3d(0, 0, 0)" },
        ],
        { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      if (anim) anim.onfinish = () => el.style.removeProperty("transform");
      else el.style.removeProperty("transform");
    }
  };

  /**
   * Escape closes the sheet the way its Close control does (WAI-ARIA dialog pattern). A nested
   * dialog that holds focus (scanner, exit alert, discard alert) owns Escape and closes first,
   * and an IME composition in the search field keeps its Escape.
   */
  const onSheetEscape = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const sheetEl = sheetRef.current;
    const active = document.activeElement as HTMLElement | null;
    if (!sheetEl || !active || !sheetEl.contains(active)) return;
    const nested = active.closest<HTMLElement>("dialog, [role='dialog'], [role='alertdialog']");
    if (nested && nested !== sheetEl) return;
    event.preventDefault();
    const close = sheetEl.querySelector<HTMLButtonElement>(".mike-add-sheet-scroll .mike-close-btn:not([disabled])");
    if (close) close.click();
    else dismissSheet();
  };

  /** Tab and Shift+Tab cycle inside the sheet, or inside the nested dialog that holds focus. */
  const onSheetKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (open && phase !== "exiting") onSheetEscape(event);
      return;
    }
    if (event.key !== "Tab" || !open) return;
    const sheetEl = sheetRef.current;
    const active = document.activeElement as HTMLElement | null;
    // Focus outside the sheet (the page, or a dialog portalled to the body) is not ours to move.
    if (!sheetEl || !active || !sheetEl.contains(active)) return;
    const nested = active.closest<HTMLElement>("dialog, [role='dialog'], [role='alertdialog']");
    const scope = nested && nested !== sheetEl && sheetEl.contains(nested) ? nested : sheetEl;
    const items = focusablesIn(scope);
    if (items.length === 0) {
      event.preventDefault();
      sheetEl.focus({ preventScroll: true });
      return;
    }
    const index = items.indexOf(active);
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      }
    } else if (index === -1 || index === items.length - 1) {
      event.preventDefault();
      items[0].focus({ preventScroll: true });
    }
  };

  if (!rendered) return null;

  const activeContent = open ? (
    state.search.open ? (
      <SearchScreen />
    ) : state.portion && !state.portion.entryId ? (
      <PortionScreen />
    ) : state.customOpen ? (
      <CustomFoodScreen />
    ) : state.quickLog.open ? (
      <QuickLogScreen />
    ) : null
  ) : null;

  if (open && activeContent) {
    lastContentRef.current = activeContent;
  }

  const isExiting = !open || phase === "exiting";
  const showQuickLogSticky = open && state.quickLog.open && !state.quickLog.reviewingMeal && !state.search.open && !state.portion && !state.customOpen;

  return (
    <RouteFooterContext.Provider value={footerEl}>
      <div
        className={`mike-add-sheet-backdrop${open ? " is-open" : ""}`}
        aria-hidden="true"
      />
      <div
        ref={sheetRef}
        className={`mike-add-sheet${phase === "entering" ? " is-entering" : ""}${isExiting ? " is-exiting" : ""}`}
        data-testid="mike-add-sheet"
        data-sheet-route={subRoute}
        role="dialog"
        aria-modal="true"
        aria-label="Add food"
        tabIndex={-1}
        style={{ outline: "none" }}
        aria-hidden={isExiting || undefined}
        onKeyDown={onSheetKeyDown}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={finishPull}
        onTouchCancel={finishPull}
      >
        <div className="mike-add-sheet-grab-bar" aria-hidden="true">
          <span className="mike-add-sheet-grab-pill" />
        </div>
        <div ref={scrollRef} className="mike-add-sheet-scroll scroll-viewport">
          <div ref={bodyRef} className="mike-add-sheet-body">
            <DeferredScreen>
              <div className="tab-panel" data-enter={false}>
                {open ? activeContent : lastContentRef.current}
              </div>
            </DeferredScreen>
          </div>
        </div>
        <div
          ref={setFooterEl}
          className="mike-add-sheet-footer"
          data-testid="mike-add-sheet-footer"
        >
          {showQuickLogSticky ? <QuickLogActions /> : null}
        </div>
      </div>
    </RouteFooterContext.Provider>
  );
}
