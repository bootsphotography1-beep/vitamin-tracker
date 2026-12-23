import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../lib/haptics";
import { useDismissOverlays } from "../lib/dismissOverlays";
import { springCss } from "../lib/spring";
import { Icon, type IconName } from "./ui/Icon";
import { useReducedMotion } from "./motion/useReducedMotion";
import { useT } from "../i18n";
import "../styles/log-menu.css";

/* Build 158 · the main + opens a Cronometer-style action menu that melts out of
 * the button (after @visualexplr / @florian_btc's melting menu, blended with
 * @rit3zh's liquid-glass tab bar).
 *
 *  - The + turns 45° into an ×.
 *  - Round action blobs are pulled up out of the button on an elastic spring.
 *    The blobs live in one SVG group under a goo filter (feGaussianBlur, then
 *    an feColorMatrix alpha-contrast threshold), so while a blob is close to
 *    the button, or to its neighbour, the two share one liquid outline that
 *    stretches and snaps apart as it travels.
 *  - Each action's name unrolls beside it on a frosted glass capsule with a
 *    tight, quick stagger; the tab bar shrinks back under a dark frosted scrim.
 *  - Closing reverses it: names roll away first, then the blobs fall back into
 *    the button, squeezed into teardrops, and melt into it.
 *
 * Every moving part animates with transitions on transform and opacity, so a
 * second tap mid-flight retargets from where things are instead of jumping.
 * The icons and names sit in a separate unfiltered layer, so text stays crisp.
 * Reduced motion: no travel and no goo, the menu fades in place. */

export interface LogMenuAction {
  id: string;
  label: string;
  icon: IconName;
  run: (trigger: HTMLButtonElement) => void;
}

type Phase = "closed" | "pre" | "open" | "closing";

/** Blob centres above the button's centre, nearest first. */
const FIRST_OFFSET = 82;
const STEP = 70;
const BLOB_R = 26;
/** Room around the drawing for the blur, so the filter never clips. */
const PAD = 24;

export const LOG_MENU_OPEN_SPRING = springCss(0.5, 0.62);
export const LOG_MENU_ICON_SPRING = springCss(0.42, 0.72);
/** The melt back into the button: strong in-out, quick. */
export const LOG_MENU_CLOSE_MS = 300;
export const LOG_MENU_CLOSE_EASE = "cubic-bezier(0.77, 0, 0.175, 1)";
const STAGGER_MS = 34;
const CLOSE_STAGGER_MS = 24;

interface Anchor { x: number; y: number; r: number }

export function blobOffset(index: number): number {
  return FIRST_OFFSET + index * STEP;
}

/** Per action: where it rests, and its place in the opening and closing staggers.
 *  Opening runs from the + outward; closing pulls the farthest in first. */
function itemVars(index: number, count: number): CSSProperties {
  const reverse = count - 1 - index;
  return {
    "--mlm-lift": `${-blobOffset(index)}px`,
    "--mlm-in": `${index * STAGGER_MS}ms`,
    "--mlm-label-in": `${150 + index * STAGGER_MS}ms`,
    "--mlm-out": `${60 + reverse * CLOSE_STAGGER_MS}ms`,
    "--mlm-label-out": `${reverse * 16}ms`,
  } as CSSProperties;
}

export function LogMenu({ open, anchor, actions, onClose, onToggle, onSettled }: {
  open: boolean;
  /** The real + in the dock: the menu draws its own copy exactly over it. */
  anchor: HTMLButtonElement | null;
  actions: readonly LogMenuAction[];
  onClose: (reason: "dismiss" | "action") => void;
  /** The + copy: closes an open menu, and reopens one that is still melting back. */
  onToggle: () => void;
  /** After the melt back has finished and the menu is gone. */
  onSettled?: () => void;
}) {
  const t = useT();
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("closed");
  const [handoff, setHandoff] = useState(false);
  const [box, setBox] = useState<Anchor | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const raf = useRef(0);
  const layer = useRef<HTMLDivElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const phaseRef = useRef<Phase>("closed");
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;
  phaseRef.current = phase;
  useDismissOverlays(open, () => onClose("dismiss"));

  const measure = useCallback(() => {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    setBox({ x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 });
  }, [anchor]);

  useLayoutEffect(() => {
    window.clearTimeout(timer.current);
    cancelAnimationFrame(raf.current);
    if (open) {
      setHandoff(false);
      measure();
      if (phaseRef.current === "closed") {
        // Mount tucked inside the button; the effect below flushes those styles and opens in the same frame.
        setPhase("pre");
      } else {
        setPhase("open");
      }
      return;
    }
    if (phaseRef.current === "closed") return;
    setPhase("closing");
    const total = handoff ? 150 : reduced ? 180 : LOG_MENU_CLOSE_MS + 60 + actions.length * CLOSE_STAGGER_MS + 40;
    timer.current = window.setTimeout(() => {
      setPhase("closed");
      settledRef.current?.();
    }, total);
  }, [open, measure, reduced, actions.length, handoff]);

  useEffect(() => () => {
    window.clearTimeout(timer.current);
    cancelAnimationFrame(raf.current);
  }, []);

  // "pre" is committed with every part at rest inside the +. Reading layout here
  // makes WebKit compute those styles, so switching to "open" before paint runs
  // real transitions from them: no extra frames between the tap and the motion.
  useLayoutEffect(() => {
    if (phase !== "pre") return;
    void layer.current?.getBoundingClientRect();
    if (layer.current) void getComputedStyle(layer.current.querySelector(".mlm-item") ?? layer.current).transform;
    setPhase("open");
  }, [phase]);

  // Rotating or resizing the window moves the +: close rather than float away from it.
  useEffect(() => {
    if (phase !== "open") return undefined;
    const onResize = () => onClose("dismiss");
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [phase, onClose]);

  // Keyboard and VoiceOver: focus lands on the nearest action once the menu is open.
  useEffect(() => {
    if (phase !== "open") return;
    layer.current?.querySelector<HTMLButtonElement>(".mlm-item")?.focus({ preventScroll: true });
  }, [phase]);

  const dismiss = () => {
    haptic("light");
    onClose("dismiss");
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Tab") return;
    const items = [...(layer.current?.querySelectorAll<HTMLButtonElement>(".mlm-item, .mlm-fab") ?? [])];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    // Items run from the + upward: ArrowUp walks away from the +.
    const forward = event.key === "ArrowUp" || (event.key === "Tab" && !event.shiftKey);
    const next = items[(at + (forward ? 1 : -1) + items.length) % items.length];
    event.preventDefault();
    next.focus({ preventScroll: true });
  };

  if (phase === "closed" || !box || typeof document === "undefined") return null;

  const n = actions.length;
  const top = blobOffset(n - 1) + BLOB_R + PAD;
  const width = (box.r + PAD) * 2;
  const height = top + box.r + PAD;
  const cx = width / 2;
  const cy = height - box.r - PAD;
  const goo = !reduced;
  const style = {
    "--mlm-x": `${box.x}px`,
    "--mlm-y": `${box.y}px`,
    "--mlm-r": `${box.r}px`,
    "--mlm-open-ms": `${LOG_MENU_OPEN_SPRING.durationMs}ms`,
    "--mlm-open-ease": LOG_MENU_OPEN_SPRING.easing,
    "--mlm-icon-ms": `${LOG_MENU_ICON_SPRING.durationMs}ms`,
    "--mlm-icon-ease": LOG_MENU_ICON_SPRING.easing,
    "--mlm-close-ms": `${LOG_MENU_CLOSE_MS}ms`,
    "--mlm-close-ease": LOG_MENU_CLOSE_EASE,
  } as CSSProperties;
  const live = phase === "open";

  return createPortal(
    <div className="mlm" data-state={handoff ? "open" : phase} {...(handoff ? { inert: "", "aria-hidden": true } : {})} data-still={reduced ? "true" : undefined} style={style} data-testid="log-menu">
      <div className="mlm-scrim" aria-hidden="true" onClick={dismiss} data-testid="log-menu-scrim" />
      <svg
        className="mlm-goo"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ left: box.x - cx, top: box.y - cy }}
        aria-hidden="true"
      >
        <defs>
          <filter id="mlm-goo-filter" x="-40%" y="-20%" width="180%" height="140%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur" />
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10" result="goo" />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
        <g filter={goo ? "url(#mlm-goo-filter)" : undefined}>
          <circle className="mlm-blob mlm-blob-fab" cx={cx} cy={cy} r={box.r} />
          {actions.map((action, i) => (
            <circle
              key={action.id}
              className="mlm-blob"
              cx={cx}
              cy={cy}
              r={BLOB_R}
              style={itemVars(i, n)}
            />
          ))}
        </g>
      </svg>
      <div ref={layer} className="mlm-layer" role="menu" aria-label={t("Log")} onKeyDown={onKeyDown}>
        {actions.map((action, i) => (
          <button
            key={action.id}
            type="button"
            role="menuitem"
            className="mlm-item"
            data-testid={`log-menu-${action.id}`}
            tabIndex={live ? 0 : -1}
            style={itemVars(i, n)}
            onClick={(event) => {
              // Out, or still unrolling (the first frames): a melting menu takes no taps.
              if (phaseRef.current === "closing" || phaseRef.current === "closed") return;
              haptic("selection");
              // The portalled + sits above full-screen pages and sheets. Retire it and
              // all of its hit targets together as Quick Log or the supplement sheet
              // slides over it, instead of melting back on top of them.
              if (action.id === "quick-log" || action.id === "supplement") setHandoff(true);
              onClose("action");
              action.run(event.currentTarget);
            }}
          >
            <span className="mlm-label">{action.label}</span>
            <span className="mlm-icon" aria-hidden="true"><Icon name={action.icon} size={24} /></span>
          </button>
        ))}
        <button
          ref={fabRef}
          type="button"
          className="mlm-fab"
          aria-label={t("Close log menu")}
          data-testid="log-menu-close"
          onClick={() => {
            haptic("light");
            onToggle();
          }}
        >
          <span className="mlm-fab-icon" aria-hidden="true"><Icon name="plus" size={24} /></span>
        </button>
      </div>
    </div>,
    document.body,
  );
}
