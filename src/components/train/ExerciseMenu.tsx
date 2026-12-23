import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../../lib/haptics";
import { Icon, type IconName } from "../ui/Icon";
import { useReducedMotion } from "../motion/useReducedMotion";
import "./ExerciseMenu.css";

/* A compact floating menu that grows out of an exercise card's "..." button.
 *
 *  - The panel's top-right corner tucks just under the button, right edges
 *    aligned, and scales up from that corner on the app's S-curve.
 *  - When the panel would cross the bottom safe area it flips to grow upward
 *    from the button's top instead (transform-origin bottom right).
 *  - Rows stagger in from the anchor outward: circles scale up, labels slide
 *    in from the right. Closing reverses back into the button.
 *  - Content is snapshotted on open, so a parent re-render mid-close (actions
 *    emptying, label changing) never blanks the panel while it animates out.
 *
 * Every moving part uses a transition on transform and opacity, so a tap
 * mid-flight retargets from where things are. Reduced motion: opacity only. */

export interface ExerciseMenuAction {
  id: string;
  label: string;
  icon: IconName;
  danger?: boolean;
  run: () => void;
  /** A row that draws itself. Its buttons use `tr-exmenu-item` and call `choose` to close the menu and act. */
  render?: (menu: ExerciseMenuRow) => ReactNode;
  /** The tallest a drawn row gets, so the menu opens toward the side with room for it. */
  height?: number;
}
export interface ExerciseMenuRow {
  live: boolean;
  /** Place in the stagger, for `--exmenu-i`. */
  style: CSSProperties;
  choose: (run: () => void) => void;
}

type Phase = "closed" | "pre" | "open" | "closing";

const EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
const OPEN_MS = 260;
const CLOSE_MS = 200;
const REDUCED_MS = 120;
const STAGGER_MS = 24;
const GAP = 6;
const EDGE = 12;
const BOTTOM_CLEARANCE = 16;

interface Snapshot {
  label: string;
  actions: readonly ExerciseMenuAction[];
  anchorRect: { top: number; right: number; bottom: number; left: number; width: number; height: number };
  upward: boolean;
  /** CSS `right` value (px from viewport right) for the panel. */
  cssRight: number;
  /** CSS `top` value when opening downward, else 0. */
  cssTop: number;
  /** CSS `bottom` value when opening upward, else 0. */
  cssBottom: number;
}

/** Room drawn rows can take beyond a plain 48 px row. */
const extraHeight = (actions: readonly ExerciseMenuAction[]) => actions.reduce((sum, a) => sum + Math.max(0, (a.height ?? 48) - 48), 0);

function readSafeBottom(): number {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue("--safe-bottom");
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function readVisibleHeight(): number {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue("--vv-visible");
    const n = parseFloat(v);
    if (Number.isFinite(n) && n > 0) return n;
  } catch {
    // fall through
  }
  return window.innerHeight;
}

export function ExerciseMenu({ open, anchor, label, actions, onClose }: {
  open: boolean;
  anchor: HTMLElement | null;
  label: string;
  actions: readonly ExerciseMenuAction[];
  onClose: () => void;
}): JSX.Element | null {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("closed");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>("closed");
  const anchorRef = useRef<HTMLElement | null>(null);
  const refinedRef = useRef(false);
  const snapRef = useRef<Snapshot | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  phaseRef.current = phase;
  snapRef.current = snap;

  const computeSnapshot = useCallback((): Snapshot | null => {
    if (!anchor) return null;
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = readVisibleHeight();
    const safeBottom = readSafeBottom();
    const bottomLimit = vh - BOTTOM_CLEARANCE - safeBottom;

    // Estimate panel height to decide direction before mount.
    const rowCount = actions.length;
    const dangerCount = actions.filter(a => a.danger).length;
    const estHeight = 12 + rowCount * 48 + extraHeight(actions) + (dangerCount > 0 ? 4 + Math.max(0, dangerCount - 1) * 4 : 0);

    const fitsBelow = r.bottom + GAP + estHeight <= bottomLimit;
    const upward = !fitsBelow && (!extraHeight(actions) || r.top - EDGE > bottomLimit - r.bottom);

    // Horizontal: right edge aligned with the button, clamped 12px from the
    // right edge. Left-edge clamping is refined once after mount.
    const cssRight = Math.max(EDGE, vw - r.right);

    return {
      label,
      actions,
      anchorRect: { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height },
      upward,
      cssRight,
      cssTop: upward ? 0 : r.bottom + GAP,
      cssBottom: upward ? vh - r.top + GAP : 0,
    };
  }, [anchor, label, actions]);

  useLayoutEffect(() => {
    window.clearTimeout(timer.current);
    if (open) {
      const s = computeSnapshot();
      if (!s) return;
      anchorRef.current = anchor;
      refinedRef.current = false;
      setSnap(s);
      if (phaseRef.current === "closed") {
        setPhase("pre");
      } else {
        setPhase("open");
      }
      return;
    }
    if (phaseRef.current === "closed") return;
    setPhase("closing");
    const total = reduced ? REDUCED_MS + 20 : CLOSE_MS + (snapRef.current?.actions.length ?? 0) * STAGGER_MS + 40;
    timer.current = window.setTimeout(() => {
      setPhase("closed");
      setSnap(null);
      // Back to the "..." button, unless the chosen action has already moved focus into its own sheet.
      const at = document.activeElement;
      if (!at || at === document.body || rootRef.current?.contains(at)) anchorRef.current?.focus({ preventScroll: true });
    }, total);
  }, [open, computeSnapshot, reduced, anchor]);

  useEffect(() => () => {
    window.clearTimeout(timer.current);
  }, []);

  // "pre" is committed with the panel at scale(.82) opacity 0. Reading layout
  // here makes WebKit compute those styles, so switching to "open" before paint
  // runs real transitions from them.
  useLayoutEffect(() => {
    if (phase !== "pre") return;
    void rootRef.current?.getBoundingClientRect();
    if (panelRef.current) void getComputedStyle(panelRef.current).transform;
    setPhase("open");
  }, [phase]);

  // After the panel first mounts, refine direction and left-edge clamp using
  // its real measured size. Runs once per open; never loops.
  useLayoutEffect(() => {
    if (phase !== "open" || refinedRef.current) return;
    const panel = panelRef.current;
    if (!panel || !snap) return;
    const rect = panel.getBoundingClientRect();
    // happy-dom and hidden WebViews report zeros; skip refinement then.
    if (rect.width === 0 && rect.height === 0) {
      refinedRef.current = true;
      return;
    }
    refinedRef.current = true;
    const vw = window.innerWidth;
    const vh = readVisibleHeight();
    const safeBottom = readSafeBottom();
    const bottomLimit = vh - BOTTOM_CLEARANCE - safeBottom;
    const r = snap.anchorRect;

    const tallest = Math.max(rect.height, 12 + snap.actions.length * 48 + extraHeight(snap.actions));
    const fitsBelow = r.bottom + GAP + (extraHeight(snap.actions) ? tallest : rect.height) <= bottomLimit;
    const upward = !fitsBelow && (!extraHeight(snap.actions) || r.top - EDGE > bottomLimit - r.bottom);
    let cssRight = snap.cssRight;
    if (rect.left < EDGE) {
      cssRight = Math.max(EDGE, vw - EDGE - rect.width);
    }
    if (upward !== snap.upward || cssRight !== snap.cssRight) {
      setSnap(s => s ? {
        ...s,
        upward,
        cssRight,
        cssTop: upward ? 0 : r.bottom + GAP,
        cssBottom: upward ? vh - r.top + GAP : 0,
      } : s);
    }
  }, [phase, snap]);

  // Window resize closes rather than float away from the anchor.
  useEffect(() => {
    if (phase !== "open") return undefined;
    const onResize = () => onCloseRef.current();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [phase]);

  // Focus the first item once open.
  useEffect(() => {
    if (phase !== "open") return;
    panelRef.current?.querySelector<HTMLButtonElement>(".tr-exmenu-item")?.focus({ preventScroll: true });
  }, [phase]);

  const dismiss = useCallback(() => {
    haptic("light");
    onCloseRef.current();
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return;
    }
    const keys = ["ArrowUp", "ArrowDown", "Home", "End", "Tab"];
    if (!keys.includes(event.key)) return;
    const items = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>(".tr-exmenu-item") ?? [])];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement;
    if (event.key === "Home") {
      next = items[0];
    } else if (event.key === "End") {
      next = items[items.length - 1];
    } else {
      const forward = event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey);
      next = items[(at + (forward ? 1 : -1) + items.length) % items.length];
    }
    event.preventDefault();
    next.focus({ preventScroll: true });
    if (panelRef.current && panelRef.current.scrollHeight > panelRef.current.clientHeight) next.scrollIntoView?.({ block: "nearest" });
  };

  if (phase === "closed" || !snap || typeof document === "undefined") return null;

  const live = phase === "open";
  const closeMs = reduced ? REDUCED_MS : CLOSE_MS;
  const openMs = reduced ? REDUCED_MS : OPEN_MS;

  const rootStyle = {
    "--exmenu-ease": EASE,
    "--exmenu-open-ms": `${openMs}ms`,
    "--exmenu-close-ms": `${closeMs}ms`,
  } as CSSProperties;

  const panelStyle: CSSProperties = {
    right: `${snap.cssRight}px`,
    maxHeight: snap.upward ? snap.anchorRect.top - GAP - EDGE
      : readVisibleHeight() - snap.anchorRect.bottom - GAP - BOTTOM_CLEARANCE - readSafeBottom(),
    overflowY: "auto",
    ...(snap.upward
      ? { bottom: `${snap.cssBottom}px` }
      : { top: `${snap.cssTop}px` }),
  };

  return createPortal(
    <div
      ref={rootRef}
      className="tr-exmenu"
      data-state={phase}
      data-still={reduced ? "true" : undefined}
      data-upward={snap.upward ? "true" : undefined}
      style={rootStyle}
      data-testid="exercise-menu"
    >
      <div className="tr-exmenu-scrim" aria-hidden="true" onClick={dismiss} data-testid="exercise-menu-scrim" />
      <div
        ref={panelRef}
        className="tr-exmenu-panel"
        role="menu"
        aria-label={snap.label}
        style={panelStyle}
        onKeyDown={onKeyDown}
      >
        {snap.actions.map((action, i) => action.render ? <Fragment key={action.id}>{action.render({
          live, style: { "--exmenu-i": i } as CSSProperties, choose: run => {
            if (phaseRef.current === "closing" || phaseRef.current === "closed") return;
            haptic("selection");
            onCloseRef.current();
            run();
          } })}</Fragment> : (
          <button
            key={action.id}
            type="button"
            role="menuitem"
            className={`tr-exmenu-item${action.danger ? " tr-exmenu-item-danger" : ""}`}
            data-testid={`exercise-menu-${action.id}`}
            tabIndex={live ? 0 : -1}
            style={{ "--exmenu-i": i } as CSSProperties}
            onClick={() => {
              if (phaseRef.current === "closing" || phaseRef.current === "closed") return;
              haptic(action.danger ? "light" : "selection");
              onCloseRef.current();
              action.run();
            }}
          >
            <span className="tr-exmenu-circle" aria-hidden="true">
              <Icon name={action.icon} size={20} />
            </span>
            <span className="tr-exmenu-label">{action.label}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
