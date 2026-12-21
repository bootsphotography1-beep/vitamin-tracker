import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MikeWordmark } from "./motion/MikeWordmark";
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { useAppState, type View } from "../state/AppStateContext";
import { NAV_ADD_LABEL, NAV_ITEMS, type NavItem, type NavItemId } from "./navItems";
import { useAppModuleVisible } from "../lib/todayWidgets";
import "../styles/today-widgets.css";
import { haptic } from "../lib/haptics";

import { useMascotMood } from "./motion/useMascotMood";
import type { MikePose } from "./motion/motionModel";
import { Icon } from "./ui/Icon";
import { TrackingStreaks } from "./TrackingStreaks";
import { AppDepthLayer } from "./AppDepthLayer";
import { LogMenu, type LogMenuAction } from "./LogMenu";
import { useTrainingOptional } from "./train/TrainingContext";
import { quickLogEnabled } from "../lib/mikeFeatures";
import { useQuickLogGate } from "../lib/useQuickLogGate";
import { openSupplementSheet } from "../lib/supplements/sheetStore";
import {
  STREAKS_VISIBLE_KEY,
  STREAK_PREFS_EVENT,
  isStreaksVisible,
} from "../lib/streakPreferences";
import {
  DOCK_TAP_SLOP_PX,
  clampPillX,
  isTap,
  pillWidthFor,
  restingPillX,
  scrubDestination,
  type DockCell,
} from "./motion/dockPillModel";
import { clearDockSwipe, isDockSwiping } from "./motion/dockSwipeFollow";
import { useT } from "../i18n";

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

/* The compact title for the minimal bar. Today's large title owns the page; when
 * it scrolls past the top edge, DiaryScreen publishes its label here and the bar
 * fades it in. One screen at a time owns it, and its unmount clears it. */
export type CompactHeaderTitle = {
  text: string;
  scrolled: boolean;
  /** More and its pages: a "Back" link takes the avatar's place and fades in with the title. */
  back?: { label: string; onBack: () => void };
  /** Who published it, so a page leaving after its replacement arrived does not clear the new title. */
  owner?: symbol;
} | null;

let compactHeaderTitle: CompactHeaderTitle = null;
const compactHeaderTitleListeners = new Set<() => void>();

function subscribeCompactHeaderTitle(listener: () => void) {
  compactHeaderTitleListeners.add(listener);
  return () => {
    compactHeaderTitleListeners.delete(listener);
  };
}

function readCompactHeaderTitle(): CompactHeaderTitle {
  return compactHeaderTitle;
}

export function setCompactHeaderTitle(next: CompactHeaderTitle) {
  const current = compactHeaderTitle;
  if (current === next) return;
  if (
    current && next && current.text === next.text && current.scrolled === next.scrolled &&
    current.owner === next.owner && Boolean(current.back) === Boolean(next.back) && current.back?.label === next.back?.label
  ) return;
  compactHeaderTitle = next;
  compactHeaderTitleListeners.forEach((listener) => listener());
}

/** Clears the compact title only if `owner` still holds it. */
export function clearCompactHeaderTitle(owner: symbol) {
  if (compactHeaderTitle?.owner === owner) setCompactHeaderTitle(null);
}

/* The phone's top bar carries one control: the profile avatar at top right
 * (`minimal`). The Mike wordmark, the section context beside it and the streak
 * counter were removed on the owner's feedback. The desktop rail keeps the
 * full brand header. Streak data and logic are untouched elsewhere. */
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
  suppressStreakPopups = false,
  minimal = false,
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
  suppressStreakPopups?: boolean;
  /** Avatar only: no wordmark, no section context, no streak counter. */
  minimal?: boolean;
}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  // Isolate mascot mood inside the header leaf so scrolling never re-renders
  // MobileApp or the active screen below it. The minimal bar has no mascot.
  const mood = useMascotMood({
    logRewardId: logRewardId ?? null,
    dayRewardDismissals: dayRewardDismissals ?? 0,
    scroller: mascotPose || minimal ? null : (scroller ?? null),
    active: mascotPose || minimal ? false : (active ?? true),
  });
  const effectivePose = mascotPose ?? mood.mood;
  const effectiveKey = mascotReactionKey ?? mood.reactionKey;
  const compactTitle = useSyncExternalStore(subscribeCompactHeaderTitle, readCompactHeaderTitle, readCompactHeaderTitle);
  const compactShown = minimal ? compactTitle : null;
  return (
    <header
      ref={headerRef}
      className="app-header ms-header"
      data-scrolled={compactShown?.scrolled ? "true" : "false"}
      data-compact-back={compactShown?.back ? "true" : undefined}
      data-mascot-pose={minimal ? undefined : effectivePose}
      style={scrollDir != null ? ({ "--mike-scroll-dir": scrollDir } as CSSProperties) : undefined}
    >
      {compactShown ? (
        <span className="mike-header-compact" aria-hidden="true" data-testid="header-compact-title">
          <span>{compactShown.text}</span>
        </span>
      ) : null}
      {minimal ? null : (
        <div className="mike-brand">
          <MikeWordmark
            className="app-title"
            size={30}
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
      )}
      {/* Phone: pushed to the trailing edge, since the bar has no brand block to its left. */}
      <div className="mike-header-stats" style={minimal ? { marginInlineStart: "auto" } : undefined}>
        {minimal ? null : <HeaderStreaks suppressAutomaticPopup={suppressStreakPopups} />}
        {compactShown?.back ? (
          <button
            type="button"
            className="mike-header-back"
            data-testid="header-back"
            data-shown={compactShown.scrolled ? "true" : "false"}
            tabIndex={compactShown.scrolled ? undefined : -1}
            aria-hidden={compactShown.scrolled ? undefined : true}
            onClick={compactShown.back.onBack}
          >
            {compactShown.back.label}
          </button>
        ) : (
        <button
          type="button"
          className="mike-header-avatar"
          data-testid="header-profile-avatar"
          aria-label={t("Profile and settings")}
          onClick={() => {
            rememberTabScroll(state.view);
            if (onNavigate) onNavigate("preferences");
            else dispatch({ type: "navigate", view: "preferences" });
          }}
        >
          <Icon name="account" size={20} />
        </button>
        )}
      </div>
    </header>
  );
}

/** Header streak counter, hidden completely when the user turns streaks off in Settings. */
function HeaderStreaks({ suppressAutomaticPopup = false }: { suppressAutomaticPopup?: boolean }) {
  const [visible, setVisible] = useState(isStreaksVisible);
  // The Streak widget carries the header streak: removing it from Today hides this too.
  const widgetOn = useAppModuleVisible("streaks");

  useEffect(() => {
    const sync = () => setVisible(isStreaksVisible());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STREAKS_VISIBLE_KEY) sync();
    };
    window.addEventListener(STREAK_PREFS_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(STREAK_PREFS_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  if (!visible || !widgetOn) return null;
  return <TrackingStreaks compact suppressAutomaticPopup={suppressAutomaticPopup} />;
}

/** The single accessible content panel. A dock tap fades in the new contents. */
export function TabPanel({ label, animate, children }: { label: string; animate: boolean; children: ReactNode }) {
  return (
    <div className="tab-panel" data-enter={animate} role="group" aria-label={label} tabIndex={-1}>
      {children}
    </div>
  );
}

/* ---------- the dock ---------- */

type DockLayout = {
  activeId: NavItemId | null;
  boneMono: boolean;
  cells: DockCell<NavItemId>[];
  direction: "left" | "right";
};

export function BottomNav({ onNavigate, onAdd }: {
  onNavigate?: (view: View, animate: boolean) => void;
  /** Opens food search from the floating "+". */
  onAdd?: (trigger: HTMLButtonElement) => void;
}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [layout, setLayout] = useState<DockLayout>({
    activeId: null, boneMono: false, cells: [], direction: "right",
  });
  const drag = useRef<{
    pointerId: number;
    startX: number;
    navLeft: number;
    grab: number;
    center: number;
    moved: boolean;
    boneMono: boolean;
    pillWidth: number;
    restX: number;
    minX: number;
    maxX: number;
    cells: DockCell<NavItemId>[];
  } | null>(null);
  const settlingTo = useRef<NavItemId | null>(null);
  const settleTimer = useRef<number | null>(null);
  const dragRaf = useRef<number | null>(null);
  const pendingDragCenter = useRef<number | null>(null);
  /** When the click that follows a drag may no longer open anything. */
  const suppressClick = useRef(0);
  const selected = useRef<NavItemId | null>(activeNavId(state.view));

  const activeId = activeNavId(state.view);
  const measure = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const boneMono = document.documentElement.dataset.skin === "bone-mono";
    const navRect = nav.getBoundingClientRect();
    const left = navRect.left + nav.clientLeft;
    const cells: DockCell<NavItemId>[] = [];
    let measuredActive: NavItemId | null = null;
    NAV_ITEMS.forEach((item, index) => {
      const el = itemRefs.current[index];
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      if (el.getAttribute("aria-current") === "page") measuredActive = item.id;
      const cell: DockCell<NavItemId> = { id: item.id, left: rect.left - left, width: rect.width };
      if (!boneMono) {
        const labelWidth = el.querySelector<HTMLElement>(".nav-label")?.getBoundingClientRect().width ?? 0;
        const iconWidth = el.querySelector<HTMLElement>(".nav-icon")?.getBoundingClientRect().width ?? 0;
        cell.contentWidth = Math.max(labelWidth, iconWidth);
      }
      cells.push(cell);
    });
    setLayout((previous) => {
      const activeId = measuredActive;
      if (previous.activeId === activeId && previous.boneMono === boneMono &&
        previous.cells.length === cells.length && cells.every((cell, index) => {
          const other = previous.cells[index];
          return cell.id === other.id && cell.left === other.left &&
            cell.width === other.width && cell.contentWidth === other.contentWidth;
        })
      ) return previous;

      const from = NAV_ITEMS.findIndex((item) => item.id === previous.activeId);
      const to = NAV_ITEMS.findIndex((item) => item.id === activeId);
      const direction = from === to ? previous.direction : to < from ? "left" : "right";
      return { activeId, boneMono, cells, direction };
    });
  }, []);

  // A page swipe that just committed left the dock part way to this tab:
  // settle it from there, in this same frame, before the dock is measured.
  useLayoutEffect(() => {
    if (isDockSwiping(navRef.current)) clearDockSwipe(navRef.current, "commit");
  }, [activeId]);
  useLayoutEffect(measure, [activeId, measure]);
  useLayoutEffect(() => {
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
  }, [measure]);

  useEffect(() => () => {
    if (settleTimer.current != null) window.clearTimeout(settleTimer.current);
    if (dragRaf.current != null) cancelAnimationFrame(dragRaf.current);
  }, []);

  useLayoutEffect(() => {
    if (drag.current) return;
    if (!settlingTo.current || settlingTo.current === activeId) {
      settlingTo.current = null;
      selected.current = activeId;
      pillRef.current?.style.removeProperty("transform");
    }
  }, [activeId]);

  const { cells, boneMono } = layout;
  const widthForCell = (cell: DockCell<NavItemId> | null): number => {
    if (!cell) return 0;
    return boneMono ? cell.width : pillWidthFor(cell.width, cell.contentWidth);
  };
  const activeCell = cells.find((cell) => cell.id === layout.activeId) ?? null;
  const pillWidth = widthForCell(activeCell);
  const restX = activeCell ? restingPillX(activeCell, pillWidth) : 0;
  const pillStyle: CSSProperties & { "--mike-rest-x": string; "--mike-pill-scale"?: number } = {
    width: boneMono ? undefined : `${pillWidth}px`,
    "--mike-rest-x": `${restX}px`,
    "--mike-pill-scale": boneMono ? pillWidth / 100 : undefined,
  };
  const firstCell = cells[0] ?? null;
  const lastCell = cells[cells.length - 1] ?? null;
  const minX = firstCell ? boneMono ? firstCell.left : restingPillX(firstCell, pillWidth) : 0;
  const maxX = lastCell ? boneMono ? lastCell.left + lastCell.width - pillWidth : restingPillX(lastCell, pillWidth) : 0;

  const paintDragAt = useCallback((center: number, geom: { boneMono: boolean; pillWidth: number; restX: number; minX: number; maxX: number }) => {
    const x = clampPillX(center - geom.pillWidth / 2, geom.minX, geom.maxX);
    const scale = geom.boneMono ? ` scaleX(${geom.pillWidth / 100})` : "";
    pillRef.current?.style.setProperty("transform", `translate3d(${x.toFixed(2)}px, 0, 0)${scale}`);
  }, []);

  const setScrubTargetVisual = useCallback((targetId: NavItemId | null) => {
    NAV_ITEMS.forEach((item, index) => {
      const el = itemRefs.current[index];
      if (!el) return;
      if (targetId && item.id === targetId) el.dataset.scrubTarget = "true";
      else delete el.dataset.scrubTarget;
    });
  }, []);

  const selectTab = useCallback(
    (id: NavItemId, animate: boolean) => {
      const item = NAV_ITEMS.find((i) => i.id === id);
      if (!item) return;
      // Tab switches carry no haptic (motion spec: "Never: tab switches").
      // The scroll position of the view we leave is kept, exactly as it is
      // for a tap.
      rememberTabScroll(state.view);
      if (onNavigate) onNavigate(item.view, animate);
      else dispatch({ type: "navigate", view: item.view, immediate: true });
    },
    [state.view, dispatch, onNavigate],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const nav = navRef.current;
    if (!nav || drag.current || document.documentElement.hasAttribute("data-mike-voice-over")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (settleTimer.current != null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
      pillRef.current?.classList.remove("ms-dock-pill--settling");
    }
    const rect = nav.getBoundingClientRect();
    const navLeft = rect.left + nav.clientLeft;
    const x = event.clientX - navLeft;
    // Preserve the grab point when starting on the pill. A touch that starts
    // on another tab picks up the centre when it becomes a scrub.
    const paintedPill = pillRef.current?.getBoundingClientRect();
    const centre = paintedPill && paintedPill.width > 0 ? paintedPill.left - navLeft + paintedPill.width / 2 : restX + pillWidth / 2;
    const grab = x - centre;
    const hitWidth = paintedPill && paintedPill.width > 0 ? paintedPill.width : pillWidth;
    selected.current = activeId;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      navLeft,
      grab: Math.abs(grab) <= hitWidth / 2 ? grab : 0,
      center: centre,
      moved: false,
      boneMono,
      pillWidth,
      restX,
      minX,
      maxX,
      cells,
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
      pillRef.current?.classList.remove("ms-dock-pill--settling");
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
    d.center = x - d.grab;
    // Paint directly at display refresh rate without triggering React re-renders or tab remounts mid-scrub.
    pendingDragCenter.current = d.center;
    if (dragRaf.current == null && typeof requestAnimationFrame === "function") {
      dragRaf.current = requestAnimationFrame(() => {
        dragRaf.current = null;
        const activeDrag = drag.current;
        const nextCenter = pendingDragCenter.current;
        if (activeDrag?.moved && nextCenter != null) {
          paintDragAt(nextCenter, activeDrag);
        }
      });
    } else if (typeof requestAnimationFrame !== "function") {
      paintDragAt(d.center, d);
    }
    // Highlight the closest destination tab smoothly without shifting dock widths or remounting screens mid-drag.
    const destination = scrubDestination(d.cells, x);
    if (destination && destination !== selected.current) {
      selected.current = destination;
      setScrubTargetVisual(destination);
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>, cancelled = false) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    if (dragRaf.current != null) {
      cancelAnimationFrame(dragRaf.current);
      dragRaf.current = null;
    }
    pendingDragCenter.current = null;
    setScrubTargetVisual(null);
    if (!d.moved) return;
    // The click that follows a drag is never a second activation. The
    // window is short, and a KEYBOARD activation (detail 0) is never that
    // click — so a following Enter is never swallowed.
    suppressClick.current = Date.now() + 400;
    const pill = pillRef.current;
    const destination = cancelled ? activeId : selected.current;
    pill?.classList.remove("ms-dock-pill--dragging");
    pill?.classList.add("ms-dock-pill--settling");
    if (settleTimer.current != null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      pillRef.current?.classList.remove("ms-dock-pill--settling");
    }, 240);

    if (destination && destination !== activeId) {
      settlingTo.current = destination;
      selectTab(destination, false);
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
    selectTab(item.id, true);
  };

  /** The floating "+" opens the log menu (Search food, Scan barcode,
   *  Custom food). It is outside the pill, so a scrub across the tabs can
   *  never reach it. A second tap closes it, or catches it mid-melt and
   *  pulls it back out: nothing queues. */
  const [logMenuOpen, setLogMenuOpen] = useState(false);
  const [logMenuOut, setLogMenuOut] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const toggleLogMenu = useCallback(() => {
    setLogMenuOpen((open) => {
      if (!open) setLogMenuOut(true);
      return !open;
    });
  }, []);
  const openLog = () => {
    haptic("medium");
    toggleLogMenu();
  };
  const closeLogMenu = useCallback((reason: "dismiss" | "action") => {
    setLogMenuOpen(false);
    if (reason === "dismiss") addRef.current?.focus({ preventScroll: true });
  }, []);
  const settleLogMenu = useCallback(() => setLogMenuOut(false), []);
  const showTraining = useTrainingOptional()?.show;
  // Quick Log is Premium: mike_pro and grandfathered founding members only (Fin, 2026-12-20).
  // The entry stays visible; a tap by anyone else goes through the quick_log gate, which shows the
  // calm founding-members note while paywall_enabled is off and the Mike Pro upgrade flow when on.
  const quickLogAllowed = quickLogEnabled();
  const gateQuickLog = useQuickLogGate();
  const openQuickLog = () => {
    void gateQuickLog({ feedback: showTraining ? "caller" : "toast" }).then(({ allowed, result }) => {
      if (allowed) {
        if (showTraining) showTraining("quick", activeId ?? "diary");
        else dispatch({ type: "openQuickLog" });
        return;
      }
      // Phone: the Train overlay already has the calm "not available" screen for Quick Log
      // (paywall_enabled off). When the paywall is on, the gate has presented the upgrade flow.
      if (showTraining && !result.allowed && result.reason === "unavailable") showTraining("quick", activeId ?? "diary");
      else if (!result.allowed && result.webMessage && showTraining) {
        dispatch({ type: "toast", toast: { kind: "info", message: result.webMessage } });
      }
    });
  };
  const logActions = useMemo<LogMenuAction[]>(() => {
    const actions: LogMenuAction[] = [
      {
        id: "search",
        label: t("Search food"),
        icon: "search",
        run: () => {
          const trigger = addRef.current;
          if (onAdd && trigger) onAdd(trigger);
          else dispatch({ type: "openDockSearch" });
        },
      },
      {
        id: "scan",
        label: t("Scan barcode"),
        icon: "barcode",
        run: () => dispatch({ type: "openDockSearch", autoScan: true }),
      },
      {
        id: "custom",
        label: t("Custom food"),
        icon: "custom",
        run: () => dispatch({ type: "openCustom" }),
      },
    ];
    if (quickLogAllowed) {
      actions.push({ id: "quick-log", label: t("Quick Log"), icon: "quickLog", run: openQuickLog });
    }
    // One bubble above Quick Log. Free for everyone, so it stays when Quick Log is hidden.
    actions.push({
      id: "supplement",
      label: t("Log Supplements"),
      icon: "pill",
      run: () => openSupplementSheet({ source: "menu" }),
    });
    return actions;
  }, [dispatch, onAdd, showTraining, quickLogAllowed, gateQuickLog, activeId, t]);
  // Leaving the screen behind the menu (a tab swipe, a pushed page) closes it.
  const viewRef = useRef(state.view);
  useEffect(() => {
    if (viewRef.current === state.view) return;
    viewRef.current = state.view;
    setLogMenuOpen(false);
  }, [state.view]);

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
    <div className="ms-tabbar" data-log-menu={logMenuOpen ? "open" : logMenuOut ? "closing" : undefined}>
    <AppDepthLayer />
    <nav
      ref={navRef}
      className="bottom-nav ms-dock"
      aria-label={t("Main")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(event, false)}
      onPointerCancel={(event) => endDrag(event, true)}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget) endDrag(event, false);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && !drag.current?.moved) endDrag(event, true);
      }}
      onClick={onNavClick}
    >
      {pillWidth > 0 ? (
        <span
          ref={pillRef}
          className="ms-dock-pill"
          data-testid="ms-dock-pill"
          data-travel={layout.direction}
          aria-hidden="true"
          style={pillStyle}
        />
      ) : null}
      {NAV_ITEMS.map((item, index) => (
        <NavTab
          key={item.id}
          item={item}
          active={item.id === activeId}
          register={(el) => {
            itemRefs.current[index] = el;
          }}
          onActivate={onActivate}
        />
      ))}
    </nav>
    <button
      ref={addRef}
      type="button"
      className="ms-add-button"
      aria-label={t(NAV_ADD_LABEL)}
      aria-haspopup="menu"
      aria-expanded={logMenuOpen}
      data-testid="ms-add-button"
      data-tour="log-plus"
      onClick={openLog}
    >
      <Icon name="plus" size={24} />
    </button>
    <LogMenu
      open={logMenuOpen}
      anchor={addRef.current}
      actions={logActions}
      onClose={closeLogMenu}
      onToggle={toggleLogMenu}
      onSettled={settleLogMenu}
    />
    </div>
  );
}

/** The v4 screens that live under a tab: the day plan and the food idea
 *  belong to Mike. Settings, rhythm, reminders and help are reached from the
 *  avatar, so they light no tab. */
function isActive(item: NavItem, view: View): boolean {
  if (item.view === view) return true;
  if (item.id === "recommendations") return view === "dailyPlan" || view === "mealIdea";
  return false;
}

/** The tab the pill shows, or null on a page with no tab (Settings and
 *  the pages under it). */
export function activeNavId(view: View): NavItemId | null {
  const item = NAV_ITEMS.find((i) => isActive(i, view));
  return item ? item.id : null;
}

const NAV_TAB_ICON: Record<NavItemId, "today" | "trends" | "train"> = {
  diary: "today",
  nutrients: "trends",
  recommendations: "train",
};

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
  useT();
  const label = item.label;
  return (
    <button
      ref={register}
      type="button"
      className={`nav-item${active ? " nav-item-active" : ""}`}
      data-testid={`nav-tab-${item.id}`}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      onClick={(event) => onActivate(event, item)}
    >
      <span className="nav-icon field-nav-icon" aria-hidden="true">
        <Icon name={NAV_TAB_ICON[item.id]} />
      </span>
      <span className="nav-label-slot" data-label={label} aria-hidden="true">
        <span className="nav-label">{label}</span>
      </span>
    </button>
  );
}

/** Phone frame content area: header + scroll viewport + bottom nav. */
export function PhoneShell({ children }: { children: ReactNode }) {
  return (
    <div className="phone-shell">
      <AppHeader minimal />
      <div className="scroll-viewport">
        <div className="page-content">{children}</div>
      </div>
      <BottomNav />
    </div>
  );
}
