/* Undo toast (v9.1): "Entry deleted · Undo", "Meal hidden · Undo".
 *
 * Mike deletes, removes and hides at once, with no confirm prompt; this toast
 * is the safety net. It is the one toast Mike shows. Logging food shows none.
 *
 * ── API ────────────────────────────────────────────────────────────────────
 *
 *   // once, near the root (inside any theme/skin wrapper; it portals to <body>)
 *   <UndoToastProvider>
 *     <App />
 *   </UndoToastProvider>
 *
 *   // anywhere below it
 *   const { showUndoToast, dismissUndoToast } = useUndoToast();
 *
 *   const handle = showUndoToast({
 *     message: "Entry deleted",          // sentence case, no trailing dot
 *     onUndo: () => restoreEntry(entry), // runs at most once, only while the toast is up
 *     onDismiss: (reason) => { ... },    // optional: "timeout" | "undo" | "replaced" | "dismissed"
 *     variant: "compact",                // optional: "compact" (Today, I3) | "wide" (Meals manager, 07a/07b)
 *     undoLabel: "Undo",                 // optional
 *     durationMs: 5000,                  // optional
 *   });
 *   handle.dismiss();                    // optional: take it down early (e.g. on route change)
 *   dismissUndoToast();                  // same, for whatever toast is up
 *
 *   Placement: the viewport is fixed to the bottom of the window. "compact"
 *   sits above the tab bar (96 pt from the bottom of a 852 pt frame); "wide"
 *   sits above the home indicator (50 pt). Override with the CSS variables
 *   --mike-undo-toast-bottom-compact / --mike-undo-toast-bottom-wide, or pass
 *   `bottomOffset` (px, added to the safe-area inset) to the provider.
 *
 * ── Behaviour ──────────────────────────────────────────────────────────────
 *  - 5 s auto-dismiss; hover, press, keyboard focus and a backgrounded app
 *    pause it (undoToastController.ts has the exact rules).
 *  - A new toast replaces the current one: the old one drops out (180 ms
 *    ease-in), a 90 ms empty beat, the new one rises in (420 ms settle curve).
 *  - Reduced motion: fade only, in and out.
 *  - role="status" + aria-live="polite" region that is always mounted, so the
 *    message is announced; Undo is a real <button> with a 44 pt hit target;
 *    a leaving toast is inert and hidden from assistive tech.
 *  - Never steals focus.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "./useReducedMotion";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";
import {
  UndoToastController,
  type UndoToastHandle,
  type UndoToastItem,
  type UndoToastOptions,
} from "./undoToastController";
import "../../styles/motion-tokens.css";
import "../../styles/undo-toast.css";

export type {
  UndoToastDismissReason,
  UndoToastHandle,
  UndoToastOptions,
  UndoToastVariant,
} from "./undoToastController";

export interface UndoToastApi {
  showUndoToast: (options: UndoToastOptions) => UndoToastHandle;
  dismissUndoToast: () => void;
}

const UndoToastContext = createContext<UndoToastApi | null>(null);

/** Notice drag: px of travel before the card follows the finger (a tap never moves it). */
const DRAG_SLOP = 4;
/** Released this far down, or flicked down faster than DISMISS_VELOCITY px/ms, the notice goes. */
const DISMISS_DISTANCE = 48;
const DISMISS_VELOCITY = 0.45;

export function useUndoToast(): UndoToastApi {
  const api = useContext(UndoToastContext);
  if (!api) throw new Error("useUndoToast must be used inside <UndoToastProvider>.");
  return api;
}

/** The Undo toast when a provider is mounted, or null (standalone tests and previews). */
export function useUndoToastOptional(): UndoToastApi | null {
  return useContext(UndoToastContext);
}

export interface UndoToastProviderProps {
  children?: ReactNode;
  /** Extra px above the safe-area inset, for both variants. Defaults come from CSS. */
  bottomOffset?: number;
  /** Where the viewport is portalled. Defaults to document.body. */
  container?: HTMLElement | null;
  /** Tests and stories can pass their own controller. */
  controller?: UndoToastController;
}

export function UndoToastProvider({ children, bottomOffset, container, controller: given }: UndoToastProviderProps) {
  const ownRef = useRef<UndoToastController | null>(null);
  if (!given && !ownRef.current) ownRef.current = new UndoToastController();
  const controller = given ?? ownRef.current!;

  const reduced = useReducedMotion();
  controller.setReducedMotion(reduced);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => controller.setPageHidden(document.visibilityState === "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [controller]);

  useEffect(() => () => {
    if (!given) controller.destroy();
  }, [controller, given]);

  const api = useMemo<UndoToastApi>(
    () => ({ showUndoToast: controller.show, dismissUndoToast: () => controller.dismiss() }),
    [controller],
  );

  return (
    <UndoToastContext.Provider value={api}>
      {children}
      <UndoToastViewport controller={controller} reduced={reduced} bottomOffset={bottomOffset} container={container} />
    </UndoToastContext.Provider>
  );
}

function UndoToastViewport({
  controller,
  reduced,
  bottomOffset,
  container,
}: {
  controller: UndoToastController;
  reduced: boolean;
  bottomOffset?: number;
  container?: HTMLElement | null;
}) {
  const items = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const style = bottomOffset == null
    ? undefined
    : ({
        "--mike-undo-toast-bottom-compact": `${bottomOffset}px`,
        "--mike-undo-toast-bottom-wide": `${bottomOffset}px`,
      } as CSSProperties);
  const region = (
    <div
      className="mike-undo-toast-viewport"
      role="status"
      aria-live="polite"
      data-motion={reduced ? "reduced" : "full"}
      style={style}
    >
      {items.map((item) => (
        <UndoToastView key={item.id} item={item} controller={controller} />
      ))}
    </div>
  );
  const target = container ?? (typeof document !== "undefined" ? document.body : null);
  return target ? createPortal(region, target) : region;
}

function UndoToastView({ item, controller }: { item: UndoToastItem; controller: UndoToastController }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const messageId = useId();
  const swipeStart = useRef(0);
  const swipeAt = useRef(0);
  const [entered, setEntered] = useState(false);

  /* Mount in the "pre" pose, flush that style, then switch to "open" before
   * the first paint. The change is a CSS transition, so a toast that has to
   * leave while it is still rising turns around from where it is. */
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) void el.getBoundingClientRect();
    setEntered(true);
  }, []);

  const closing = item.state === "closing";
  const id = item.id;
  const hold = useCallback((reason: Parameters<UndoToastController["hold"]>[1]) => controller.hold(id, reason), [controller, id]);
  const release = useCallback((reason: Parameters<UndoToastController["release"]>[1]) => controller.release(id, reason), [controller, id]);

  const style = item.enterDelayMs > 0 || item.countdownMs != null
    ? ({
        ...(item.enterDelayMs > 0 ? { "--mike-undo-toast-enter-delay": `${item.enterDelayMs}ms` } : {}),
        ...(item.countdownMs != null ? { "--mike-undo-toast-countdown": `${item.countdownMs}ms` } : {}),
      } as CSSProperties)
    : undefined;

  return (
    <div
      ref={ref}
      className={`mike-undo-toast mike-undo-toast--${item.variant}`}
      data-countdown={item.countdownMs != null ? "true" : undefined}
      data-state={closing ? "closing" : entered ? "open" : "pre"}
      data-testid="undo-toast"
      aria-hidden={closing || undefined}
      {...(closing ? { inert: "" } : {})}
      style={style}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") hold("hover");
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") release("hover");
        release("press");
      }}
      onTouchStart={e => {
        swipeStart.current = e.touches[0].clientY;
        swipeAt.current = performance.now();
      }}
      onTouchMove={e => {
        if (item.variant !== "notice" || closing) return;
        const el = ref.current;
        if (!el) return;
        const dy = e.touches[0].clientY - swipeStart.current;
        if (!el.dataset.dragging && Math.abs(dy) < DRAG_SLOP) return;
        el.dataset.dragging = "true";
        // Down follows the finger; up gives a little and stops (the card has nowhere to go).
        el.style.setProperty("--mike-undo-toast-drag", `${dy > 0 ? dy : Math.max(-10, dy * 0.2)}px`);
      }}
      onTouchEnd={e => {
        const dy = e.changedTouches[0].clientY - swipeStart.current;
        if (item.variant === "train" && dy > 28) controller.dismiss(id);
        if (item.variant !== "notice") return;
        const el = ref.current;
        const dragged = el?.dataset.dragging === "true";
        if (el) delete el.dataset.dragging;
        if (!dragged) return;
        const velocity = dy / Math.max(1, performance.now() - swipeAt.current);
        if (dy > DISMISS_DISTANCE || (dy > DRAG_SLOP && velocity > DISMISS_VELOCITY)) controller.dismiss(id);
        else el?.style.setProperty("--mike-undo-toast-drag", "0px");
      }}
      onTouchCancel={() => {
        const el = ref.current;
        if (!el?.dataset.dragging) return;
        delete el.dataset.dragging;
        el.style.setProperty("--mike-undo-toast-drag", "0px");
      }}
      onPointerDown={() => hold("press")}
      onPointerUp={() => release("press")}
      onPointerCancel={() => release("press")}
      onFocus={() => hold("focus")}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) release("focus");
      }}
    >
      {item.detail ? (
        <div className="mike-undo-toast__copy" id={messageId}>
          <p className="mike-undo-toast__message">{item.message}</p>
          <p className="mike-undo-toast__detail">{item.detail}</p>
        </div>
      ) : (
        <p className="mike-undo-toast__message" id={messageId}>
          {item.message}
        </p>
      )}
      {item.variant === "compact" ? (
        <span className="mike-undo-toast__dot" aria-hidden="true">
          ·
        </span>
      ) : null}
      <button
        type="button"
        className="mike-undo-toast__action"
        aria-describedby={messageId}
        data-testid="undo-toast-action"
        disabled={closing}
        onClick={() => controller.undo(id)}
      >
        {item.undoLabel}
      </button>
      {item.closable ? (
        <button
          type="button"
          className="mike-undo-toast__close"
          aria-label={t("Dismiss")}
          data-testid="undo-toast-close"
          disabled={closing}
          onClick={() => controller.dismiss(id)}
        >
          <Icon name="close" size={16} />
        </button>
      ) : null}
      {item.countdownMs != null ? (
        <span
          className="mike-undo-toast__countdown"
          data-testid="undo-toast-countdown"
          data-held={item.held ? "true" : undefined}
          aria-hidden="true"
        />
      ) : null}
    </div>
  );
}
