import { readTranslateX } from "../motion/swipeMotion";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";
import { haptic } from "../../lib/haptics";
import { useDismissOverlays } from "../../lib/dismissOverlays";
import "../../styles/pushed-page.css";

/** The one push/pop storyboard (round 10 "Motion spec"). Values are exported so
 *  callers and tests can point at the same numbers the motion uses. */
export const PUSHED_PAGE_MOTION = {
  /** Open: page from translateX(100%) to 0, shell to -24%, scrim to 0.28. */
  pushMs: 300,
  /** Close: page from 0 (or wherever the swipe left it) back out. */
  popMs: 260,
  /** Unmount backstop when `transitionend` never arrives. */
  backstopMs: 320,
  /** A released swipe that did not commit springs back over this. */
  springMs: 220,
  /** Reduced motion: a crossfade, no translation. */
  reducedMs: 160,
  /** A pan must start this close to the left edge. */
  edgePx: 24,
  /** Commit at this share of the width... */
  commitRatio: 0.35,
  /** ...or at this speed (px/ms). */
  commitVelocity: 0.5,
  /** The shell's resting offset behind a pushed page. */
  shellShiftPercent: -24,
  /** The scrim's colour. */
  scrimRgb: "rgba(0, 0, 0, 0.28)",
  easePush: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  easePop: "cubic-bezier(0.4, 0, 0.2, 1)",
} as const;

const {
  pushMs,
  popMs,
  backstopMs,
  springMs,
  reducedMs,
  edgePx,
  commitRatio,
  commitVelocity,
  shellShiftPercent,
  easePush,
  easePop,
} = PUSHED_PAGE_MOTION;

type Phase = "closed" | "entering" | "open" | "exiting";

/** Calls a pushed page's close. `null` when the page is rendered on its own
 *  (a unit test, or a desktop route), so the page falls back to its own onClose. */
const PushedPageCloseContext = createContext<(() => void) | null>(null);

/** Ask the enclosing `PushedPage` to play its pop and tell the parent to close. */
export function usePushedPageClose(): (() => void) | null {
  return useContext(PushedPageCloseContext);
}

/** Every mounted page, bottom first. The top one answers Escape; the lowest one that is not on its way
 *  out owns the shell. */
const pageStack: { id: number; exiting: boolean }[] = [];
let pageSeq = 0;

function isTopPage(id: number): boolean {
  return pageStack[pageStack.length - 1]?.id === id;
}

/** Pages can nest (Micros > a nutrient) but there is one shell behind them, so exactly one page moves it.
 *  When each page moved it, the inner page saved the outer page's −24% as "rest" and put it back after
 *  both had closed, leaving Trends stuck off to the left with a black strip on the right. */
function ownsShell(id: number): boolean {
  const owner = pageStack.find((page) => !page.exiting) ?? pageStack[pageStack.length - 1];
  return owner?.id === id;
}

function markExiting(id: number, exiting: boolean): void {
  const page = pageStack.find((entry) => entry.id === id);
  if (page) page.exiting = exiting;
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

function now(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") return performance.now();
  return Date.now();
}

function viewportWidth(): number {
  if (typeof window === "undefined") return 390;
  const width =
    document.documentElement?.clientWidth ||
    window.innerWidth ||
    window.innerHeight ||
    390;
  return width > 0 ? width : 390;
}

function requestFrame(callback: FrameRequestCallback): number {
  if (typeof window === "undefined") return 0;
  if (typeof window.requestAnimationFrame === "function") return window.requestAnimationFrame(callback);
  return window.setTimeout(() => callback(now()), 16);
}

function cancelFrame(id: number): void {
  if (typeof window === "undefined" || id === 0) return;
  if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readOpacity(el: HTMLElement): number {
  const raw = (typeof getComputedStyle === "function" ? getComputedStyle(el).opacity : "") || el.style.opacity;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? clamp(value, 0, 1) : 1;
}

export interface PushedPageProps {
  /** Controlled visibility. `true` pushes the page; `false` pops it and keeps the
   *  children mounted for the pop before unmounting on `transitionend` (or the
   *  320 ms backstop). */
  open: boolean;
  /** Called when the page asks to close (Escape, a committed swipe) so the
   *  parent can set `open` to false; callers may also pass their own back button
   *  straight to `onClose`. */
  onClose: () => void;
  /** Fired once the pop has finished and the page has unmounted. Clear any
   *  detail state the page was rendered from here. */
  onExited?: () => void;
  children?: ReactNode;
}

const keepTouch = (event: ReactTouchEvent) => event.stopPropagation();

/** The shared push/pop layer for every page opened over another screen.
 *  Renders on `<body>` (the Today pager's CSS containment would otherwise pin a
 *  fixed layer to the page), owns the page's slide, the underlying shell's
 *  −24% parallax with its scrim, the left-edge back swipe, Escape and reduced
 *  motion. The page child keeps its own full-screen styles and test hooks. */
export function PushedPage({ open, onClose, onExited, children }: PushedPageProps) {
  const idRef = useRef(0);
  if (idRef.current === 0) idRef.current = ++pageSeq;

  const [present, setPresent] = useState(open);
  const [phase, setPhaseState] = useState<Phase>(open ? "entering" : "closed");
  const phaseRef = useRef<Phase>(open ? "entering" : "closed");
  const presentRef = useRef(open);
  const contentRef = useRef<ReactNode>(children);
  if (children != null) contentRef.current = children;

  const screenRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLElement | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  const tokenRef = useRef(0);
  const timersRef = useRef<number[]>([]);
  const framesRef = useRef<number[]>([]);
  /** The last drag's start, used to compute the release velocity. */
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startedAt: number;
    width: number;
    baseDx: number;
    active: boolean;
    ticked: boolean;
  } | null>(null);

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const clearScheduled = useCallback(() => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current = [];
    for (const frame of framesRef.current) cancelFrame(frame);
    framesRef.current = [];
  }, []);

  const schedule = useCallback((callback: () => void, ms: number): number => {
    const timer = window.setTimeout(callback, ms);
    timersRef.current.push(timer);
    return timer;
  }, []);

  const frame = useCallback((callback: () => void): number => {
    const frameId = requestFrame(() => {
      framesRef.current = framesRef.current.filter((entry) => entry !== frameId);
      callback();
    });
    framesRef.current.push(frameId);
    return frameId;
  }, []);

  /** A page element must exist even while the parent already cleared the state
   *  its children were built from (ChartDetailPage's metric turning null). */
  const content = children ?? contentRef.current;

  /* ---------------------------------------------------------------- shell ---- */

  /* The shell's resting state is no inline transform at all, never "whatever it was when this page
   * opened". The last page out clears it; a page that leaves others behind does not touch it. */
  useLayoutEffect(() => {
    if (!present) return undefined;
    const id = idRef.current;
    shellRef.current = document.querySelector<HTMLElement>(".phone-shell");
    pageStack.push({ id, exiting: false });
    document.body.classList.add("mike-pushed-page");
    return () => {
      const at = pageStack.findIndex((page) => page.id === id);
      if (at >= 0) pageStack.splice(at, 1);
      shellRef.current = null;
      if (pageStack.length > 0) return;
      const shell = document.querySelector<HTMLElement>(".phone-shell");
      shell?.style.removeProperty("transform");
      shell?.style.removeProperty("transition");
      document.body.classList.remove("mike-pushed-page");
    };
  }, [present]);

  /** The shell, only while this page is the one that moves it. */
  const ownedShell = useCallback(() => (ownsShell(idRef.current) ? shellRef.current : null), []);

  /* ------------------------------------------------------------------ open ---- */

  const runEnter = useCallback(() => {
    const screen = screenRef.current;
    const scrim = scrimRef.current;
    markExiting(idRef.current, false);
    const shell = ownedShell();
    if (!screen) return;
    const token = ++tokenRef.current;
    clearScheduled();
    const reduced = prefersReducedMotion();
    setPhase("entering");

    if (reduced) {
      screen.style.transition = "none";
      screen.style.transform = "none";
      screen.style.opacity = "0";
      if (scrim) {
        scrim.style.transition = "none";
        scrim.style.opacity = "0";
      }
      if (shell) {
        shell.style.transition = "none";
        shell.style.transform = "translateX(0%)";
      }
      // Two frames so the initial styles paint before the crossfade starts.
      frame(() =>
        frame(() => {
          if (token !== tokenRef.current) return;
          screen.style.transition = `opacity ${reducedMs}ms ease`;
          screen.style.opacity = "1";
          if (scrim) {
            scrim.style.transition = `opacity ${reducedMs}ms ease`;
            scrim.style.opacity = "1";
          }
          schedule(() => {
            if (token === tokenRef.current && phaseRef.current === "entering") setPhase("open");
          }, reducedMs + 20);
        }),
      );
      return;
    }

    screen.style.transition = "none";
    screen.style.transform = "translateX(100%)";
    screen.style.opacity = "1";
    if (scrim) {
      scrim.style.transition = "none";
      scrim.style.opacity = "0";
    }
    // Only page on the stack: start from rest. Another one still sliding out: carry on from where it is.
    if (shell && pageStack.length === 1) {
      shell.style.transition = "none";
      shell.style.transform = "translateX(0%)";
    }
    frame(() =>
      frame(() => {
        if (token !== tokenRef.current) return;
        screen.style.transition = `transform ${pushMs}ms ${easePush}`;
        screen.style.transform = "translateX(0%)";
        if (scrim) {
          scrim.style.transition = `opacity ${pushMs}ms ${easePush}`;
          scrim.style.opacity = "1";
        }
        if (shell) {
          shell.style.transition = `transform ${pushMs}ms ${easePush}`;
          shell.style.transform = `translateX(${shellShiftPercent}%)`;
        }
        schedule(() => {
          if (token === tokenRef.current && phaseRef.current === "entering") setPhase("open");
        }, pushMs + 20);
      }),
    );
  }, [clearScheduled, frame, ownedShell, schedule, setPhase]);

  useLayoutEffect(() => {
    if (present && phase === "entering") runEnter();
  }, [present, phase, runEnter]);

  const finish = useCallback(() => {
    ++tokenRef.current;
    clearScheduled();
    dragRef.current = null;
    phaseRef.current = "closed";
    presentRef.current = false;
    setPhaseState("closed");
    setPresent(false);
    onExitedRef.current?.();
  }, [clearScheduled]);

  const beginExit = useCallback(
    (from?: { dx: number }) => {
      if (phaseRef.current === "exiting" || !presentRef.current) return;
      const screen = screenRef.current;
      const scrim = scrimRef.current;
      if (!screen) {
        finish();
        return;
      }
      markExiting(idRef.current, true);
      // Back to rest only when no other page stays open over the shell.
      const shell = pageStack.some((page) => !page.exiting) ? null : shellRef.current;
      ++tokenRef.current;
      clearScheduled();
      setPhase("exiting");
      const reduced = prefersReducedMotion();

      let duration: number = popMs;
      if (from) {
        const width = screen.getBoundingClientRect?.().width || viewportWidth();
        const start = clamp(from.dx / width, 0, 1);
        duration = Math.max(140, Math.round((1 - start) * popMs));
      }

      if (reduced) {
        screen.style.transition = `opacity ${reducedMs}ms ease`;
        screen.style.transform = "none";
        screen.style.opacity = "0";
        if (scrim) {
          scrim.style.transition = `opacity ${reducedMs}ms ease`;
          scrim.style.opacity = "0";
        }
        if (shell) {
          shell.style.transition = "none";
          shell.style.transform = "translateX(0%)";
        }
        return;
      }

      screen.style.transition = `transform ${duration}ms ${easePop}`;
      screen.style.transform = "translateX(100%)";
      if (scrim) {
        scrim.style.transition = `opacity ${duration}ms ${easePop}`;
        scrim.style.opacity = "0";
      }
      if (shell) {
        shell.style.transition = `transform ${duration}ms ${easePop}`;
        shell.style.transform = "translateX(0%)";
      }
    },
    [clearScheduled, finish, setPhase],
  );

  const requestClose = useCallback(
    (from?: { dx: number }) => {
      if (phaseRef.current === "exiting" || !presentRef.current) return;
      beginExit(from);
      onCloseRef.current();
    },
    [beginExit],
  );

  const closeWithSwipe = useCallback(
    (dx: number) => {
      requestClose({ dx });
    },
    [requestClose],
  );

  /* The parent setting `open` to false is the other way in. */
  useEffect(() => {
    if (open) {
      if (!presentRef.current) {
        presentRef.current = true;
        setPresent(true);
        setPhase("entering");
      } else if (phaseRef.current === "exiting" || phaseRef.current === "closed") {
        setPhase("entering");
      }
      return;
    }
    if (presentRef.current && phaseRef.current !== "exiting") beginExit();
  }, [open, beginExit, setPhase]);

  /* The page unmounts only when its transform actually lands (or the backstop). */
  useEffect(() => {
    if (phase !== "exiting") return undefined;
    const screen = screenRef.current;
    if (!screen) {
      finish();
      return undefined;
    }
    let done = false;
    const complete = () => {
      if (done) return;
      done = true;
      finish();
    };
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target !== screen) return;
      if (event.propertyName && event.propertyName !== "transform" && event.propertyName !== "opacity") return;
      complete();
    };
    screen.addEventListener("transitionend", onTransitionEnd);
    const backstop = window.setTimeout(complete, backstopMs);
    return () => {
      screen.removeEventListener("transitionend", onTransitionEnd);
      window.clearTimeout(backstop);
    };
  }, [phase, finish]);

  /* Escape: the top page only. Inner controls (an open date wheel) claim it
   * first with preventDefault + stopPropagation. */
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useDismissOverlays(present, () => requestCloseRef.current());
  useEffect(() => {
    if (!present) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!isTopPage(idRef.current)) return;
      event.preventDefault();
      requestCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [present]);

  /* Cancel every pending frame/timer if the whole page unmounts mid-flight. */
  useEffect(
    () => () => {
      ++tokenRef.current;
      clearScheduled();
    },
    [clearScheduled],
  );

  /* ---------------------------------------------------------------- swipe ---- */

  const applyDrag = (progress: number, dx: number, width: number) => {
    const screen = screenRef.current;
    const scrim = scrimRef.current;
    const shell = ownedShell();
    const reduced = prefersReducedMotion();
    const clampedProgress = clamp(progress, 0, 1);
    const remaining = 1 - clampedProgress;
    const clampedDx = clamp(dx, 0, width);
    if (screen) {
      if (reduced) {
        screen.style.transform = "none";
        screen.style.opacity = String(remaining);
      } else {
        screen.style.transform = `translateX(${clampedDx}px)`;
        screen.style.opacity = "1";
      }
    }
    if (scrim) scrim.style.opacity = String(remaining);
    if (shell) {
      if (reduced) shell.style.transform = "translateX(0%)";
      else shell.style.transform = `translateX(${(shellShiftPercent * remaining).toFixed(4)}%)`;
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (phaseRef.current === "exiting" || phaseRef.current === "closed") return;
    if (dragRef.current) return;
    // React bubbles events through portals: a swipe on a page (or sheet) opened over this one arrives here
    // too, and used to pop both at once.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.clientX > edgePx) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startedAt: now(),
      width: screenRef.current?.getBoundingClientRect?.().width || viewportWidth(),
      baseDx: 0,
      active: false,
      ticked: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (!drag.active) {
      // A vertical scroll that starts in the edge strip belongs to the page.
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        dragRef.current = null;
        return;
      }
      if (Math.abs(dx) < 6) return;
      if (dx <= 0 || Math.abs(dx) <= Math.abs(dy)) return;
      if (phaseRef.current === "exiting") {
        dragRef.current = null;
        return;
      }
      const screen = screenRef.current;
      const scrim = scrimRef.current;
      const shell = ownedShell();
      const reduced = prefersReducedMotion();
      if (screen) {
        drag.baseDx = reduced
          ? clamp(1 - readOpacity(screen), 0, 1) * drag.width
          : clamp(readTranslateX(screen, drag.width), 0, drag.width);
        drag.ticked = clamp(drag.baseDx / drag.width, 0, 1) >= commitRatio;
      }
      // Cancel any pending enter frames/timers so they cannot snap the active drag back.
      ++tokenRef.current;
      clearScheduled();
      if (phaseRef.current === "entering") setPhase("open");
      drag.active = true;
      if (screen) screen.style.transition = "none";
      if (scrim) scrim.style.transition = "none";
      if (shell) shell.style.transition = "none";
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        /* capture is best effort */
      }
    }

    const totalDx = clamp(drag.baseDx + dx, 0, drag.width);
    const progress = clamp(totalDx / drag.width, 0, 1);
    applyDrag(progress, totalDx, drag.width);
    if (!drag.ticked && progress >= commitRatio) {
      drag.ticked = true;
      haptic("selection");
    }
  };

  const springBack = useCallback(() => {
    const screen = screenRef.current;
    const scrim = scrimRef.current;
    const shell = ownedShell();
    const reduced = prefersReducedMotion();
    const duration = reduced ? reducedMs : springMs;
    const easing = reduced ? "ease" : easePush;
    if (screen) {
      screen.style.transition = reduced ? `opacity ${duration}ms ease` : `transform ${duration}ms ${easePush}`;
      screen.style.transform = reduced ? "none" : "translateX(0%)";
      screen.style.opacity = "1";
    }
    if (scrim) {
      scrim.style.transition = `opacity ${duration}ms ${easing}`;
      scrim.style.opacity = "1";
    }
    if (shell) {
      shell.style.transition = reduced ? "none" : `transform ${duration}ms ${easePush}`;
      shell.style.transform = reduced ? "translateX(0%)" : `translateX(${shellShiftPercent}%)`;
    }
  }, [ownedShell]);

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    if (!drag.active) return;
    const rawDx = event.clientX - drag.startX;
    const totalDx = clamp(drag.baseDx + rawDx, 0, drag.width);
    const elapsed = Math.max(1, now() - drag.startedAt);
    const progress = clamp(totalDx / drag.width, 0, 1);
    const velocity = rawDx / elapsed;
    if (progress >= commitRatio || velocity > commitVelocity) {
      closeWithSwipe(totalDx);
    } else {
      springBack();
    }
  };

  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    if (drag.active) springBack();
  };

  /* The page's own scroller would otherwise take an edge pan: the browser then cancels the pointer and the
   * swipe never happens (`touch-action` on the screen stops at that scroller). Claiming the touch keeps it. */
  useEffect(() => {
    const screen = screenRef.current;
    if (!present || !screen) return undefined;
    let from: { x: number; y: number } | null = null;
    const onStart = (event: TouchEvent) => {
      const touch = event.touches.length === 1 ? event.touches[0] : null;
      from = touch && touch.clientX <= edgePx ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!from || !touch) return;
      const dx = touch.clientX - from.x;
      const dy = Math.abs(touch.clientY - from.y);
      if (dx > 0 && dx >= dy) {
        if (event.cancelable) event.preventDefault();
      } else if (dy > Math.abs(dx)) {
        from = null;
      }
    };
    screen.addEventListener("touchstart", onStart, { passive: true });
    screen.addEventListener("touchmove", onMove, { passive: false });
    return () => {
      screen.removeEventListener("touchstart", onStart);
      screen.removeEventListener("touchmove", onMove);
    };
  }, [present]);

  if (!present || typeof document === "undefined") return null;

  return createPortal(
    <PushedPageCloseContext.Provider value={requestClose}>
      <div ref={scrimRef} className="pushed-page-scrim" data-testid="pushed-page-scrim" aria-hidden="true" />
      {/* React bubbles events through portals: a touch on this page must not reach the screen behind it, whose
          tab swipe would change tab under the page while the page's own edge swipe closes it. */}
      <div className="pushed-page" data-phase={phase} data-testid="pushed-page"
        onTouchStart={keepTouch} onTouchMove={keepTouch} onTouchEnd={keepTouch} onTouchCancel={keepTouch}>
        <div
          ref={screenRef}
          className="pushed-page-screen"
          data-testid="pushed-page-screen"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          {content}
        </div>
      </div>
    </PushedPageCloseContext.Provider>,
    document.body,
  );
}
