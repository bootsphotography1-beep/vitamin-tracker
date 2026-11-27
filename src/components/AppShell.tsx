import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { useAppState, type View } from "../state/AppStateContext";
import { NAV_ACTION_ID, NAV_ITEMS, isNavAction, type NavItem, type NavItemId } from "./navItems";
import { DiaryActions, QuickLogActions } from "./StickyActions";
import { MikeWordmark } from "./motion/MikeWordmark";
import { useMascotMood } from "./motion/useMascotMood";
import type { MikePose } from "./motion/motionModel";
import { FieldIcon } from "./ui/FieldIcon";
import {
  DOCK_TAP_SLOP_PX,
  clampPillX,
  isTap,
  pillWidthFor,
  restingPillX,
  scrubDestination,
  type DockCell,
} from "./motion/dockPillModel";
import "./motion/shell-motion.css";

/* ---------- tab scroll memory ----------
 *
 * Each tab keeps its own scroll position across tab switches. The position
 * is read BEFORE the view changes (the dock's own activation) and written
 * back when the new view is mounted, so a long diary is not thrown away
 * by a glance at the nutrients. */

const scrollMemory = new Map<string, number>();

function activeScroller(): HTMLElement | null {
  const phone = document.querySelector(".scroll-viewport");
  if (phone) return phone as HTMLElement;
  const desktop = document.querySelector(".desktop-main-inner");
  return desktop ? (desktop as HTMLElement) : null;
}

/** Remember where a view was scrolled to, before it is left. */
export function rememberTabScroll(key: string): void {
  const scroller = activeScroller();
  if (scroller) scrollMemory.set(key, scroller.scrollTop);
}

/** Forget a saved tab scroll position so the next navigation starts at the top. */
export function clearTabScroll(key: string): void {
  scrollMemory.delete(key);
}

export function savedTabScroll(key: string): number {
  return scrollMemory.get(key) ?? 0;
}

/** Put a view back where the person left it. Unknown views start at the
 *  top. */
export function restoreTabScroll(key: string): void {
  const scroller = activeScroller();
  if (!scroller) return;
  scroller.scrollTop = savedTabScroll(key);
}

/* ---------- allocated route footer ----------
 *
 * The phone shell reserves a real, content-sized region between its scroller
 * and the dock for the single route-level commit (ordinary Add / Save
 * changes). It is a normal flex child, NOT a fixed overlay: the scroller's
 * measured bottom therefore ends at the footer's top edge, so no scrolled
 * content can peek through beneath the action. The container is published
 * through context so a screen can portal its commit into this region while
 * keeping its own state and logic. On desktop and in the first-meal
 * walkthrough there is no phone footer (the value is null), so the commit
 * stays inline exactly as before. */

export const RouteFooterContext = createContext<HTMLElement | null>(null);

/** The live footer container, or null where the commit must stay inline. */
export function useRouteFooterTarget(): HTMLElement | null {
  return useContext(RouteFooterContext);
}

export function AppHeader({
  headerRef,
  scrollTitle,
  onNavigate,
  mascotPose,
  mascotReactionKey,
  scrollDir,
  scroller,
  logRewardId,
  dayRewardDismissals,
  active,
}: {
  headerRef?: (node: HTMLElement | null) => void;
  scrollTitle?: string;
  onNavigate?: (view: View) => void;
  mascotPose?: MikePose;
  mascotReactionKey?: number;
  scrollDir?: -1 | 0 | 1;
  scroller?: HTMLElement | null;
  logRewardId?: string | null;
  dayRewardDismissals?: number;
  active?: boolean;
}) {
  const { state, dispatch } = useAppState();
  // Isolate mascot mood inside the header leaf so scrolling never re-renders
  // MobileApp or the active screen below it.
  const mood = useMascotMood({
    logRewardId: logRewardId ?? null,
    dayRewardDismissals: dayRewardDismissals ?? 0,
    scroller: mascotPose ? null : (scroller ?? null),
    active: mascotPose ? false : (active ?? true),
  });
  const effectivePose = mascotPose ?? mood.mood;
  const effectiveKey = mascotReactionKey ?? mood.reactionKey;
  return (
    <header
      ref={headerRef}
      className="app-header ms-header"
      data-scrolled="false"
      data-mascot-pose={effectivePose}
      style={scrollDir != null ? ({ "--mike-scroll-dir": scrollDir } as CSSProperties) : undefined}
    >
      <div className="mike-brand">
        <MikeWordmark
          className="app-title"
          size={32}
          testId="ms-header-mascot"
          pose={effectivePose}
          reactionKey={effectiveKey}
        />
        {scrollTitle ? (
          <span className="mike-header-context" aria-hidden="true">
            <span className="mike-header-sep">·</span>
            <span className="mike-header-section">{scrollTitle}</span>
          </span>
        ) : null}
      </div>
      <button type="button" className="mike-profile-link" aria-label="Your profile" onClick={() => {
        rememberTabScroll(state.view);
        if (onNavigate) onNavigate("preferences");
        else dispatch({ type: "navigate", view: "preferences" });
      }}>
        <span className="mike-profile-bubble" aria-hidden="true">
          <FieldIcon name="user" size={18} />
        </span>
      </button>
    </header>
  );
}

/** The single accessible content panel. A dock tap fades in the new contents. */
export function TabPanel({ label, animate, children }: { label: string; animate: boolean; children: ReactNode }) {
  return (
    <div className="tab-panel" data-enter={animate} role="group" aria-label={label} tabIndex={-1}>
      {children}
    </div>
  );
}

/* ---------- the glass dock ----------
 *
 * One dock, one selection pill. The pill is 66 px wide at the 390 px
 * reference, it follows a horizontal finger drag, and it settles into the
 * selected cell over 200 ms when the finger lifts.
 *
 * The centre **Add food** action is NOT a destination. A scrub across it
 * keeps the last real tab selected and never opens search; only a
 * deliberate tap opens it. A tap that moved less than the slop is a tap;
 * anything further is a drag, and the click that follows a drag is never a
 * second activation.
 *
 * The dock and the pill never move for a content change: the dock is
 * anchored to the shell and the pill is its own layer. */

export function BottomNav({ onNavigate, onSearch }: {
  onNavigate?: (view: View, animate: boolean) => void;
  onSearch?: () => void;
}) {
  const { state, dispatch } = useAppState();
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [cells, setCells] = useState<DockCell<NavItemId>[]>([]);
  const drag = useRef<{ pointerId: number; startX: number; navLeft: number; grab: number; moved: boolean } | null>(null);
  const settlingTo = useRef<NavItemId | null>(null);
  /** When the click that follows a drag may no longer open anything. */
  const suppressClick = useRef(0);
  const selected = useRef<NavItemId>(activeNavId(state.view));

  // The cells and their label/icon content widths are measured once the dock
  // lays out, and again on resize, font load, or Dynamic Type changes.
  useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      if (!nav) return;
      const navRect = nav.getBoundingClientRect();
      const next: DockCell<NavItemId>[] = [];
      NAV_ITEMS.forEach((item, index) => {
        const el = itemRefs.current[index];
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) return;
        const labelWidth = el.querySelector<HTMLElement>(".nav-label")?.getBoundingClientRect().width ?? 0;
        const iconWidth = el.querySelector<HTMLElement>(".nav-icon")?.getBoundingClientRect().width ?? 0;
        const contentWidth = Math.max(labelWidth, iconWidth);
        next.push({
          id: item.id,
          left: rect.left - navRect.left,
          width: rect.width,
          ...(contentWidth > 0 ? { contentWidth } : {}),
        });
      });
      setCells(next);
    };
    measure();
    window.addEventListener("resize", measure);
    const nav = navRef.current;
    const ro = typeof ResizeObserver !== "undefined" && nav ? new ResizeObserver(measure) : null;
    if (ro && nav) ro.observe(nav);
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, []);

  const activeId = activeNavId(state.view);
  useLayoutEffect(() => {
    if (drag.current) return;
    if (!settlingTo.current || settlingTo.current === activeId) {
      settlingTo.current = null;
      selected.current = activeId;
      pillRef.current?.style.removeProperty("transform");
    }
  }, [activeId]);

  const widthForCell = (cell: DockCell<NavItemId> | null): number =>
    cell ? pillWidthFor(cell.width, cell.contentWidth) : 0;

  const activeCell = cells.find((cell) => cell.id === activeId) ?? null;
  const pillWidth = widthForCell(activeCell);
  const restX = activeCell ? restingPillX(activeCell, pillWidth) : 0;
  const firstCell = cells[0] ?? null;
  const lastCell = cells[cells.length - 1] ?? null;
  const minX = firstCell && pillWidth ? restingPillX(firstCell, pillWidth) : 0;
  const maxX = lastCell && pillWidth ? restingPillX(lastCell, pillWidth) : 0;

  const selectTab = useCallback(
    (id: NavItemId, animate: boolean) => {
      const item = NAV_ITEMS.find((i) => i.id === id);
      if (!item || !item.view) return;
      // The scroll position of the view we leave is kept, exactly as it is
      // for a tap.
      rememberTabScroll(state.view);
      if (onNavigate) onNavigate(item.view, animate);
      else dispatch({ type: "navigate", view: item.view });
    },
    [state.view, dispatch, onNavigate],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const nav = navRef.current;
    if (!nav || drag.current || document.documentElement.hasAttribute("data-mike-voice-over")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = nav.getBoundingClientRect();
    const x = event.clientX - rect.left;
    // Preserve the grab point when starting on the pill. A touch that starts
    // on another tab picks up the centre when it becomes a scrub.
    const paintedPill = pillRef.current?.getBoundingClientRect();
    const centre = paintedPill ? paintedPill.left - rect.left + pillWidth / 2 : restX + pillWidth / 2;
    const grab = x - centre;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      navLeft: rect.left,
      grab: Math.abs(grab) <= pillWidth / 2 ? grab : 0,
      moved: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    const nav = navRef.current;
    if (!d || !nav || d.pointerId !== event.pointerId) return;
    if (!d.moved) {
      // Below the slop this is still a tap, not a drag.
      if (isTap(Math.abs(event.clientX - d.startX), DOCK_TAP_SLOP_PX)) return;
      d.moved = true;
      pillRef.current?.classList.add("ms-dock-pill--dragging");
      // The dock owns the gesture from here: the pointer is captured, so the
      // release is handled cleanly even if the finger leaves the dock.
      try {
        nav.setPointerCapture(event.pointerId);
      } catch {
        // A browser without pointer capture still tracks the drag.
      }
    }
    const x = event.clientX - d.navLeft;
    const centre = x - d.grab;
    const xOffset = clampPillX(centre - pillWidth / 2, minX, maxX);
    pillRef.current?.style.setProperty("transform", `translateX(${xOffset}px)`);
    // The closest destination updates as the drag crosses it. The centre
    // action is not a destination: crossing it keeps the last real tab.
    const destination = scrubDestination(cells, x, selected.current, NAV_ACTION_ID);
    if (destination && destination !== selected.current) {
      selected.current = destination;
      selectTab(destination, false);
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!d.moved) return;
    // The click that follows a drag is never a second activation. The
    // window is short, and a KEYBOARD activation (detail 0) is never that
    // click — so a following Enter is never swallowed.
    suppressClick.current = Date.now() + 400;
    const pill = pillRef.current;
    const target = cells.find((cell) => cell.id === selected.current);
    pill?.classList.remove("ms-dock-pill--dragging");
    if (target && selected.current !== activeId) {
      settlingTo.current = selected.current;
      const targetWidth = widthForCell(target);
      pill?.style.setProperty("transform", `translateX(${restingPillX(target, targetWidth)}px)`);
    } else {
      settlingTo.current = null;
      pill?.style.removeProperty("transform");
    }
  };

  const onActivate = (event: ReactMouseEvent<HTMLButtonElement>, item: NavItem) => {
    // A keyboard activation has no pointer detail: it is never the click a
    // drag generated, so it is never suppressed.
    if (event.detail > 0 && suppressClick.current > Date.now()) {
      suppressClick.current = 0;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    suppressClick.current = 0;
    if (settlingTo.current) {
      settlingTo.current = null;
      pillRef.current?.style.removeProperty("transform");
    }
    if (isNavAction(item)) {
      // A deliberate tap opens search. A scrub never reaches here.
      if (onSearch) onSearch();
      else dispatch({ type: "openSearch" });
      return;
    }
    selectTab(item.id, true);
  };

  /** The click a drag generates lands on the dock itself, because the
   *  pointer was captured. It is consumed here: it never opens anything,
   *  and it never leaves a suppression behind for the next activation. */
  const onNavClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.detail > 0 && suppressClick.current > Date.now()) {
      suppressClick.current = 0;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <nav
      ref={navRef}
      className="bottom-nav ms-dock"
      aria-label="Main"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget) endDrag(event);
      }}
      onPointerLeave={(event) => {
        if (!drag.current?.moved) endDrag(event);
      }}
      onClick={onNavClick}
    >
      {pillWidth > 0 ? (
        <span
          ref={pillRef}
          className="ms-dock-pill"
          data-testid="ms-dock-pill"
          aria-hidden="true"
          style={{ width: `${pillWidth}px`, "--mike-rest-x": `${restX}px` } as CSSProperties}
        />
      ) : null}
      {NAV_ITEMS.map((item, index) =>
        item.id === "add" ? (
          <NavAdd
            key={item.id}
            item={item}
            register={(el) => {
              itemRefs.current[index] = el;
            }}
            onActivate={onActivate}
          />
        ) : (
          <NavTab
            key={item.id}
            item={item}
            active={isActive(item, state.view)}
            register={(el) => {
              itemRefs.current[index] = el;
            }}
            onActivate={onActivate}
          />
        ),
      )}
    </nav>
  );
}

/** The v5 screens live under the two existing tabs: the day plan and the
 *  food idea under "Eat better", the rhythm, reminders and education under
 *  "You". No new dock target is introduced. */
function isActive(item: NavItem, view: View): boolean {
  if (item.view === view) return true;
  if (item.id === "eat") return view === "dailyPlan" || view === "mealIdea";
  if (item.id === "you") return view === "rhythm" || view === "reminders" || view === "timing" || view === "help";
  return false;
}

/** The real tab the dock currently shows. The centre action is never a
 *  destination, so it is never the selected tab. */
function activeNavId(view: View): NavItemId {
  const item = NAV_ITEMS.find((i) => i.view != null && isActive(i, view));
  return item ? item.id : "diary";
}

function NavTab({
  item,
  active,
  register,
  onActivate,
}: {
  item: NavItem;
  active: boolean;
  register: (el: HTMLButtonElement | null) => void;
  onActivate: (event: ReactMouseEvent<HTMLButtonElement>, item: NavItem) => void;
}) {
  return (
    <button
      ref={register}
      type="button"
      className={`nav-item${active ? " nav-item-active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={(event) => onActivate(event, item)}
    >
      <span className="nav-icon field-nav-icon" aria-hidden="true">
        <FieldIcon name={item.id === "diary" ? "book" : item.id === "nutrients" ? "chart" : item.id === "eat" ? "leaf" : "user"} />
      </span>
      <span className="nav-label">{item.label}</span>
    </button>
  );
}

function NavAdd({
  item,
  register,
  onActivate,
}: {
  item: NavItem;
  register: (el: HTMLButtonElement | null) => void;
  onActivate: (event: ReactMouseEvent<HTMLButtonElement>, item: NavItem) => void;
}) {
  return (
    <button
      ref={register}
      type="button"
      className="nav-item nav-item-add"
      aria-label={item.label}
      onClick={(event) => onActivate(event, item)}
    >
      <span className="nav-add-circle" aria-hidden="true">
        <FieldIcon name="plus" />
      </span>
      <span className="nav-label">{item.label}</span>
    </button>
  );
}

/** The sticky action layer above the dock. It is mounted once for the whole
 * phone shell, so there is never a duplicate action bar when a screen
 * re-renders or the keyboard opens. Each action keeps its own component
 * instance (and therefore its own duplicate-commit gate). */
export function BottomActionLayer() {
  const { state } = useAppState();
  if (state.search.open || state.portion != null || state.customOpen || (state.quickLog.open && state.quickLog.reviewingMeal)) return null;
  if (state.quickLog.open) {
    return (
      <div className="sticky-actions">
        <QuickLogActions />
      </div>
    );
  }
  if (state.view !== "diary") return null;
  return (
    <div className="sticky-actions">
      <DiaryActions />
    </div>
  );
}

/** Phone frame content area: header + scroll viewport + bottom nav. */
export function PhoneShell({ children }: { children: ReactNode }) {
  return (
    <div className="phone-shell">
      <AppHeader />
      <div className="scroll-viewport">
        <div className="page-content">{children}</div>
      </div>
      <BottomNav />
    </div>
  );
}
