import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { useDismissOverlays } from "../../lib/dismissOverlays";
import { useOverlayScreen } from "../../lib/useScreenAnalytics";
import { useSwipeDownClose } from "./useSwipeDownClose";
import { Icon } from "../ui/Icon";
import "./trendTile.css";

/**
 * A square card on Trends that grows out of its own spot into a full card over frosted glass
 * (Build 180 round 2).
 *
 * The full card is laid out once, at its final place and size, then shown through a window: `clip-path`
 * opens from the tile's rectangle to the whole card while a translate carries it from the tile's corner.
 * Nothing is scaled, so text and lines never stretch, and nothing but transform, clip-path and opacity moves.
 * They are CSS transitions, so closing half way through an opening turns round from where it is.
 *
 * Closing has nothing to swap at the end: the real square comes back underneath as the card starts to leave.
 * The card's content gives way to the square's own face inside the shrinking window, and once the window is
 * nearly home the whole card fades off the real square. The last frame is the page itself. A swipe down on
 * the card (from the top of its content) closes it the same way, from where the finger let go.
 *
 * The overlay sits on <body> under the pushed pages (75/80), so a page opened from an expanded card slides
 * over it and comes back to it.
 */

/** Matches --tt-open / --tt-close in trendTile.css. */
const OPEN_MS = 460, CLOSE_MS = 380, FADE_MS = 120, SLACK_MS = 60;
type Phase = "closed" | "start" | "open" | "closing";

const CloseContext = createContext<(() => void) | null>(null);
/** Closes the expanded card this is rendered in; null outside one. */
export function useTrendTileClose(): (() => void) | null {
  return useContext(CloseContext);
}

/** Draws the square another way, for a layout that is not made of squares. What opens stays the same card. */
export interface TileSkin {
  className: string;
  label?: string;
  /** In place of the square's own drawing. */
  face?: ReactNode;
  /** The face again, dressed for outside the page, while the card opens and closes. */
  ghost: (face: ReactNode) => ReactNode;
  /** Above what the card says. */
  above?: ReactNode;
}
export const TileSkinContext = createContext<TileSkin | null>(null);

export interface TrendTileProps {
  /** Analytics screen while it is open: `charts_<id>`. */
  id: string;
  testId: string;
  title: string;
  /** What a screen reader hears for the square: the title and its headline number. */
  label: string;
  /** Tokens the overlay needs because it lives outside the page ("tr trends-focus" for training). */
  scope?: string;
  /** The square's own drawing, under its title. Never interactive, and never carries a test id: it is drawn
   *  a second time while the card opens. */
  children: ReactNode;
  /** The full card's content. Rendered only while the card is open. */
  expanded: () => ReactNode;
  onOpen?: () => void;
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function TrendTile({ id, testId, title, label, scope, children, expanded, onOpen }: TrendTileProps) {
  const tile = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<Phase>("closed");
  const present = phase !== "closed";
  /** Tapped again on the way back: the square then leaves only as the card becomes solid over it. */
  const again = useRef(false);
  const skin = useContext(TileSkinContext);
  const face = skin?.face ?? <TileFace title={title}>{children}</TileFace>;
  return <>
    <button ref={tile} type="button" className={skin?.className ?? "tt-tile"} data-testid={testId} data-away={present && phase !== "closing" ? (again.current ? "late" : "now") : undefined}
      aria-haspopup="dialog" aria-expanded={present && phase !== "closing"} aria-label={skin?.label ?? label}
      onClick={() => {
        haptic("light");
        if (!present) onOpen?.();
        again.current = present;
        setPhase(present ? "open" : "start");
      }}>
      {face}
    </button>
    {present && <Expanded id={id} testId={testId} title={title} scope={scope} tile={tile} phase={phase} setPhase={setPhase}
      face={skin ? skin.ghost(face) : face}>{() => <>{skin?.above}{expanded()}</>}</Expanded>}
  </>;
}

function TileFace({ title, children }: { title: string; children: ReactNode }) {
  return <span className="tt-face" aria-hidden="true"><span className="tt-title">{title}</span><span className="tt-body">{children}</span></span>;
}

interface Box { left: number; top: number; width: number; height: number }
const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };

function Expanded({ id, testId, title, scope, tile, phase, setPhase, face, children }: {
  id: string; testId: string; title: string; scope?: string; tile: React.RefObject<HTMLButtonElement>;
  phase: Phase; setPhase: (phase: Phase) => void; face: ReactNode; children: () => ReactNode;
}) {
  const t = useT();
  const card = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  /** How far down the allowed area the open card rests, so it grows around the square it came from. */
  const rest = useRef(0);
  const [settled, setSettled] = useState(false);
  useOverlayScreen(`charts_${id}`);

  /** Where the open card rests: centred on its square, kept inside the safe area. */
  const place = useCallback(() => {
    const el = card.current, room = area.current, from = tile.current;
    if (!el || !room || !from) return;
    const a = boxOf(room), f = boxOf(from), h = el.offsetHeight;
    rest.current = Math.round(Math.min(Math.max(0, f.top + f.height / 2 - h / 2 - a.top), Math.max(0, a.height - h)));
    el.style.setProperty("--tt-y", `${rest.current}px`);
  }, [tile]);

  /** The closed pose: the card's corner on the square's, and a window exactly the square's size. */
  const aim = useCallback(() => {
    const el = card.current, room = area.current, from = tile.current;
    if (!el || !room || !from) return;
    const a = boxOf(room), f = boxOf(from), w = el.offsetWidth, h = el.offsetHeight;
    const left = a.left + (a.width - w) / 2;
    el.style.setProperty("--tt-from-x", `${f.left - left}px`);
    el.style.setProperty("--tt-from-y", `${f.top - a.top}px`);
    el.style.setProperty("--tt-from-right", `${Math.max(0, w - f.width)}px`);
    el.style.setProperty("--tt-from-bottom", `${Math.max(0, h - f.height)}px`);
    el.style.setProperty("--tt-face-w", `${f.width}px`);
    el.style.setProperty("--tt-face-h", `${f.height}px`);
  }, [tile]);

  const close = useCallback(() => { haptic("light"); setPhase("closing"); }, [setPhase]);

  useDismissOverlays(phase !== "closing", close);
  useSwipeDownClose(card, phase !== "closing", close);

  // Opening: draw the closed pose, then let go of it on the next frame.
  useLayoutEffect(() => {
    if (phase !== "start") return;
    place(); aim();
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setPhase("open")); });
    return () => cancelAnimationFrame(frame);
  }, [phase, place, aim, setPhase]);

  // The square may have moved (rotation, a card above it changing), so aim again before going back.
  // A swipe leaves the card where the finger had it; dropping that here lets the transition start from there.
  useLayoutEffect(() => { if (phase === "closing") { aim(); card.current?.style.removeProperty("transform"); card.current?.style.removeProperty("transition"); } }, [phase, aim]);

  useEffect(() => {
    if (phase !== "open" && phase !== "closing") return;
    const ms = (reducedMotion() ? FADE_MS : phase === "open" ? OPEN_MS : CLOSE_MS) + SLACK_MS;
    const timer = window.setTimeout(() => {
      if (phase === "open") { setSettled(true); return; }
      setPhase("closed");
    }, ms);
    return () => window.clearTimeout(timer);
  }, [phase, setPhase]);

  // Content that grows or shrinks (a longer list, another view) keeps the card centred and inside the screen.
  useEffect(() => {
    const el = card.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); };
  }, [place]);

  // Everything behind the glass is out of reach while the card is open.
  useEffect(() => {
    if (phase === "closing") return;
    const shell = document.querySelector<HTMLElement>(".phone-shell");
    if (!shell || shell.hasAttribute("inert")) return;
    shell.setAttribute("inert", "");
    return () => shell.removeAttribute("inert");
  }, [phase === "closing"]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus moves in with the card and goes back to the square once that is visible again.
  useEffect(() => {
    const from = tile.current;
    card.current?.focus({ preventScroll: true });
    return () => from?.focus({ preventScroll: true });
  }, [tile]);

  useEffect(() => {
    if (phase === "closing") return;
    const onKey = (event: KeyboardEvent) => {
      // A page pushed over the card answers first.
      if (event.defaultPrevented || document.body.classList.contains("mike-pushed-page")) return;
      if (event.key === "Escape") { event.preventDefault(); close(); return; }
      if (event.key !== "Tab" || !card.current) return;
      const stops = [...card.current.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input, [tabindex='0']")].filter(el => !el.closest("[inert]"));
      const at = document.activeElement, first = stops[0], last = stops[stops.length - 1];
      if (!first) return;
      if (event.shiftKey ? at === first || at === card.current : at === last || !card.current.contains(at)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, close]);

  return createPortal(<CloseContext.Provider value={close}>
    <div className={`tt-overlay mike-trends-v91${scope ? ` ${scope}` : ""}`} data-pose={phase === "open" ? "open" : "closed"} data-phase={phase} data-page-swipe-ignore data-testid={`${testId}-overlay`}>
      <div className="tt-glass" onClick={close} data-testid={`${testId}-glass`}/>
      <div ref={area} className="tt-area">
        <div ref={card} className="tt-card" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-testid={`${testId}-expanded`}>
          <header className="tt-head"><h2>{title}</h2>
            <button type="button" className="tt-close" aria-label={t("Close")} onClick={close}><Icon name="close" size={16}/></button></header>
          <div className="tt-scroll"><div className="tt-clip">{children()}</div></div>
          {/* Under the square's own column rules, so it is drawn exactly as the square is. */}
          <div className="tt-grid tt-grid--ghost" data-columns={tile.current?.closest<HTMLElement>(".tt-grid")?.dataset.columns}>
            <div className="tt-ghost" data-done={settled && phase !== "closing" ? "" : undefined}>{face}</div></div>
        </div>
      </div>
    </div>
  </CloseContext.Provider>, document.body);
}

/** A row that opens the full page behind a card. */
export function TrendTileLink({ children, testId, onClick }: { children: ReactNode; testId?: string; onClick: (from: HTMLButtonElement) => void }) {
  return <button type="button" className="tt-link" data-testid={testId} onClick={(e) => { haptic("light"); onClick(e.currentTarget); }}>
    {children}<Icon name="chevronRight" size={16}/></button>;
}

/** A square grid row. `columns` squares sit side by side. */
export function TrendGrid({ columns, children, testId }: { columns: 1 | 2 | 3; children: ReactNode; testId?: string }) {
  return <div className="tt-grid" data-columns={columns} style={{ "--tt-columns": columns } as CSSProperties} data-testid={testId}>{children}</div>;
}
