import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { orderedFoods } from "../lib/diaryFoodOrder";
import { haptic } from "../lib/haptics";
import { OTHER_MEAL_ID, type MealId } from "../lib/diaryMeals";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { springCss } from "../lib/spring";
import type { DiaryEntry } from "../lib/storage";
import { useReducedMotion } from "./motion/useReducedMotion";
import { t, useT } from "../i18n";
import { displayMealName } from "../lib/mealDisplay";
import "../styles/diary-meal-drag.css";

export { displayMealName };

const HOLD_MS = 350;
const SLOP = 8;
const LIFT_OFFSET = 12;
const EDGE = 72;
const MAX_SCROLL_SPEED = 480;
const GAP_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const SLOT_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
const LIFT_SPRING = springCss(0.30, 0.78).easing;
const DROP_SPRING = springCss(0.32, 0.82).easing;

type Point = { x: number; y: number };
type Preview = { entry: DiaryEntry; target: MealId | null; height: number; slot: number };
type Arrival = { id: string; meal: MealId };
type MealZone = { meal: MealId; rect: DOMRect };
type TouchHold = {
  id: number;
  source: HTMLElement;
  entry: DiaryEntry;
  start: Point;
  point: Point;
  timer: number;
};
type Lift = {
  layer: HTMLElement;
  ghost: HTMLElement;
  card: HTMLElement;
  origin: DOMRect;
  zones: MealZone[];
  viewport: { top: number; bottom: number };
  measuredScroll: number;
  paintedScroll: number;
  paintedPoint: Point | null;
  target: MealId | null;
  follow: boolean;
  ids: string[];
  boundaries: number[];
  startSlot: number;
  slot: number;
};

const DragContext = createContext<{
  preview: Preview | null;
  arriving: Arrival | null;
  landedId: string | null;
  reduced: boolean;
  move: (entry: DiaryEntry, meal: MealId) => void;
} | null>(null);

export function useDiaryMealDrag() {
  return useContext(DragContext);
}

function touchPoint(touch: Touch): Point {
  return { x: touch.clientX, y: touch.clientY };
}

function translate(x: number, y: number) {
  return `translate3d(${x}px, ${y}px, 0)`;
}

function liftPose(scale: number) {
  return `${translate(0, -LIFT_OFFSET)} scale(${scale})`;
}

/** One controller for all of the person's meals. The grab offset, hit testing and edge
 *  scrolling live outside React. Only pickup, a new target and release
 *  change the list; motion between those commits uses transforms and opacity. */
export function DiaryMealDrag({
  date, enabled, entries, children,
}: {
  date: string;
  enabled: boolean;
  entries: DiaryEntry[];
  children: ReactNode;
}) {
  const { dispatch, state } = useAppState();
  const reduced = useReducedMotion();
  const listRef = useRef<HTMLDivElement>(null);
  const liveEntries = useRef(entries);
  const orders = useRef(state.foodOrders);
  const moveRef = useRef<(entry: DiaryEntry, meal: MealId) => void>(() => {});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [arriving, setArriving] = useState<Arrival | null>(null);
  const [landedId, setLandedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  useLayoutEffect(() => {
    liveEntries.current = entries;
    orders.current = state.foodOrders;
  }, [entries, state.foodOrders]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !enabled) return;
    const supportsSpring = CSS.supports("animation-timing-function", "linear(0, 1)");
    const liftEasing = supportsSpring ? LIFT_SPRING : GAP_EASE;
    const dropEasing = supportsSpring ? DROP_SPRING : GAP_EASE;
    const scroller = list.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner") ?? document.scrollingElement;
    const shell = list.closest(".phone-shell");
    const dock = shell?.querySelector<HTMLElement>(".ms-tabbar");
    const pin = shell?.querySelector<HTMLElement>(".mike-today-pin-bar");
    let hold: TouchHold | null = null;
    let lift: Lift | null = null;
    let frame = 0;
    let previousTime = 0;
    let settle: Animation | null = null;
    let revealRow: (() => void) | null = null;
    let layer: HTMLElement | null = null;
    let highlightTimer = 0;
    let suppressClickUntil = 0;
    const layoutMotion = new Map<HTMLElement, Animation>();

    const rowFor = (id: string) => list.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(id)}"] .mike-food-swipe-fg`);
    const groupFor = (node: Element) => node.closest<HTMLElement>("[data-diary-meal]")?.dataset.diaryMeal;
    // Only visible meals are drop targets: an archived meal ("Hidden"/"Removed") or the "Other meal" group can be dragged OUT of,
    // never into (their sections carry data-log-target="false").
    const groups = () => Array.from(list.querySelectorAll<HTMLElement>("[data-diary-meal]:not([data-log-target=\"false\"])"));
    const scrollTop = () => scroller?.scrollTop ?? 0;

    const measureZones = () => {
      if (!lift) return;
      const rect = scroller?.getBoundingClientRect();
      const top = Math.max(0, rect?.top ?? 0, pin?.classList.contains("is-visible") ? pin.getBoundingClientRect().bottom : 0);
      const bottom = Math.min(window.innerHeight, rect?.bottom ?? window.innerHeight, dock?.getBoundingClientRect().top ?? window.innerHeight);
      lift.viewport = { top, bottom };
      lift.measuredScroll = scrollTop();
      lift.zones = groups().map((group) => ({
        meal: group.dataset.diaryMeal as MealId,
        rect: group.getBoundingClientRect(),
      }));
      lift.layer.style.clipPath = `inset(${top}px 0 ${Math.max(0, window.innerHeight - bottom)}px)`;
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureZones);
    observer?.observe(list);
    groups().forEach((group) => observer?.observe(group));

    const captureLayout = () => new Map(
      Array.from(list.querySelectorAll<HTMLElement>("[data-entry-id], .mike-meal-head, .diary-drop-empty"))
        .map((node) => [node, node.getBoundingClientRect()] as const)
        .filter(([, rect]) => rect.height > 0),
    );
    const stopLayoutMotion = () => {
      for (const animation of layoutMotion.values()) animation.cancel();
      layoutMotion.clear();
    };
    const animateLayout = (before: Map<HTMLElement, DOMRect>, duration: number, easing = GAP_EASE) => {
      if (reduced) return;
      const shifts = Array.from(before, ([node, old]) => ({
        node, old, next: node.getBoundingClientRect(),
      }));
      for (const { node, old, next } of shifts) {
        if (!node.isConnected || !next.height || Math.abs(old.top - next.top) < 0.5) continue;
        const animation = node.animate?.([
          { transform: translate(0, old.top - next.top) }, { transform: translate(0, 0) },
        ], { duration, easing });
        if (!animation) continue;
        layoutMotion.set(node, animation);
        animation.onfinish = () => layoutMotion.delete(node);
      }
    };

    // Empty meals above the origin grow dashed drop zones on pickup.
    // Keep the source card under the finger as those zones open and close.
    const anchorMeal = (source: HTMLElement | null) => {
      const group = source?.closest<HTMLElement>("[data-diary-meal]");
      const top = group?.getBoundingClientRect().top;
      return () => {
        if (scroller && group?.isConnected && top !== undefined) {
          scroller.scrollTop += group.getBoundingClientRect().top - top;
        }
      };
    };

    const showPreview = (active: TouchHold, picked: Lift, target: MealId | null, pickup = false) => {
      const restore = pickup ? anchorMeal(active.source) : null;
      const before = captureLayout();
      stopLayoutMotion();
      // A cross-meal arrival uses the same insertion rule as the saved list,
      // including when the row was previously in that meal.
      const slot = target ? orderedFoods(liveEntries.current
        .filter((row) => row.meal === target || row.id === active.entry.id)
        .map((row) => row.id === active.entry.id ? { ...row, meal: target } : row), orders.current)
        .findIndex((row) => row.id === active.entry.id) : picked.slot;
      flushSync(() => setPreview({ entry: active.entry, target, height: picked.origin.height, slot }));
      restore?.();
      animateLayout(before, target ? 180 : 220, target ? GAP_EASE : SLOT_EASE);
      measureZones();
    };

    const removeLayer = () => {
      revealRow?.();
      revealRow = null;
      settle?.cancel();
      settle = null;
      layer?.remove();
      layer = null;
    };

    const makeLayer = (source: HTMLElement, origin: DOMRect) => {
      removeLayer();
      layer = document.createElement("div");
      layer.className = "diary-drag-layer mike-today v7";
      layer.setAttribute("aria-hidden", "true");
      layer.setAttribute("inert", "");
      const ghost = document.createElement("div");
      ghost.className = "diary-drag-ghost";
      ghost.style.width = `${origin.width}px`;
      ghost.style.transform = translate(origin.left, origin.top);
      const card = source.cloneNode(true) as HTMLElement;
      card.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
      card.querySelectorAll("button").forEach((button) => { button.tabIndex = -1; });
      // The original tile is already visible. Its copy needs the cached
      // image on the lift frame, before a lazy-load intersection fires.
      card.querySelectorAll("img").forEach((image) => { image.loading = "eager"; });
      card.removeAttribute("style");
      card.classList.add("diary-drag-card");
      ghost.append(card);
      layer.append(ghost);
      document.body.append(layer);
      return { layer, ghost, card };
    };

    const position = (active: TouchHold, picked: Lift) => ({
      x: picked.origin.left + active.point.x - active.start.x,
      y: picked.origin.top + active.point.y - active.start.y,
    });
    const targetAt = (active: TouchHold, picked: Lift, offset: number) => {
      const { x, y } = position(active, picked);
      const cx = x + picked.origin.width / 2;
      const cy = y + picked.origin.height / 2 - (reduced ? 0 : LIFT_OFFSET);
      const outside = { target: null, slot: picked.startSlot };
      if (active.point.y < picked.viewport.top || active.point.y >= picked.viewport.bottom) return outside;
      const shift = offset - picked.measuredScroll;
      const zone = picked.zones.find(({ rect }) =>
        cx >= rect.left - 8 && cx <= rect.right + 8 &&
        cy >= rect.top - shift && cy <= rect.bottom - shift
      );
      if (!zone) return outside;
      if (zone.meal !== active.entry.meal) return { target: zone.meal, slot: picked.startSlot };
      // Measure against the pickup layout, never against animated siblings.
      // Keep the grab offset and account for both edge scrolling and cards
      // above the source expanding as the drag crosses meal boundaries.
      const center = y + picked.origin.height / 2 - zone.rect.top + shift;
      const slot = picked.boundaries.filter((boundary) => center >= boundary).length;
      return { target: null, slot };
    };

    const paint = (now: number) => {
      const active = hold;
      const picked = lift;
      if (!active || !picked) return;
      const elapsed = Math.min(34, previousTime ? now - previousTime : 0);
      previousTime = now;
      const { top, bottom } = picked.viewport;
      const above = Math.max(0, 1 - Math.max(0, active.point.y - top) / EDGE);
      const below = Math.max(0, 1 - Math.max(0, bottom - active.point.y) / EDGE);
      const offset = scrollTop();
      let scrolled = offset;
      if (scroller && elapsed && above !== below) {
        scroller.scrollTop = offset + (below ** 2 - above ** 2) * MAX_SCROLL_SPEED * elapsed / 1000;
        scrolled = scrollTop();
      }
      if (picked.paintedPoint !== active.point || picked.paintedScroll !== scrolled) {
        picked.paintedPoint = active.point;
        picked.paintedScroll = scrolled;
        if (!reduced) {
          const { x, y } = position(active, picked);
          picked.ghost.style.transform = translate(x, y);
          if (!picked.follow && Math.hypot(active.point.x - active.start.x, active.point.y - active.start.y) >= SLOP) {
            picked.follow = true;
            picked.card.classList.add("is-following");
            const from = getComputedStyle(picked.card).transform;
            picked.card.getAnimations().forEach((motion) => motion.cancel());
            picked.card.style.transform = liftPose(1.04);
            picked.card.animate?.([{ transform: from }, { transform: liftPose(1.04) }], { duration: 120, easing: GAP_EASE });
          }
        }
        const { target, slot } = targetAt(active, picked, scrolled);
        if (target !== picked.target || slot !== picked.slot) {
          const swapped = slot !== picked.slot;
          picked.target = target;
          picked.slot = slot;
          showPreview(active, picked, target);
          if (target || swapped) haptic("selection", { allowWithReducedMotion: true });
        }
      }
      frame = requestAnimationFrame(paint);
    };

    const pickUp = () => {
      const active = hold;
      if (!active?.source.isConnected || active.source.closest(".is-open, .is-removing, [aria-hidden='true']")) return;
      const source = rowFor(active.entry.id);
      if (!source || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      const origin = source.getBoundingClientRect();
      if (!origin.height) return;
      const group = source.closest<HTMLElement>("[data-diary-meal]");
      if (!group) return;
      const top = group.getBoundingClientRect().top;
      const rows = Array.from(group.querySelectorAll<HTMLElement>("[data-entry-id]"));
      const ids = rows.map((row) => row.dataset.entryId!);
      const startSlot = ids.indexOf(active.entry.id);
      const boundaries = rows.slice(1).map((row) => row.getBoundingClientRect().top - top);
      const visual = makeLayer(source, origin);
      lift = {
        ...visual, origin, ids, boundaries, startSlot, slot: startSlot, zones: [], viewport: { top: 0, bottom: window.innerHeight },
        measuredScroll: 0, paintedScroll: 0, paintedPoint: null, target: null, follow: false,
      };
      if (reduced) visual.layer.hidden = true;
      else {
        visual.card.style.transform = liftPose(1.03);
        visual.card.animate?.([{ transform: "scale(1)" }, { transform: liftPose(1.03) }], { duration: 180, easing: liftEasing });
      }
      haptic("medium", { allowWithReducedMotion: true });
      showPreview(active, lift, null, true);
      previousTime = 0;
      frame = requestAnimationFrame(paint);
    };

    const clearHold = () => {
      if (hold) window.clearTimeout(hold.timer);
      hold = null;
    };

    const release = (entry: DiaryEntry, target: MealId | null, picked: Lift | null, focus: boolean) => {
      window.clearTimeout(highlightTimer);
      const from = rowFor(entry.id);
      const sourceGroup = from ? groupFor(from) : undefined;
      const wasInSource = from && (sourceGroup === entry.meal || sourceGroup === OTHER_MEAL_ID);
      const reorder = picked && !target && wasInSource && picked.slot !== picked.startSlot;
      const restore = picked && !target ? anchorMeal(from) : null;
      const fromRect = from?.getBoundingClientRect();
      const visual = picked ?? (reduced && from && fromRect?.height ? makeLayer(from, fromRect) : null);
      const before = captureLayout();
      stopLayoutMotion();
      flushSync(() => {
        setPreview(null);
        setLandedId(null);
        setAnnouncement("");
        setArriving(target && wasInSource ? { id: entry.id, meal: target } : null);
        if (reorder && picked) dispatch({
          type: "reorderFood", entryId: entry.id, date, meal: entry.meal, ids: picked.ids, slot: picked.slot,
        });
        if (target && wasInSource) dispatch({ type: "moveEntry", entryId: entry.id, date, from: entry.meal, meal: target });
      });
      restore?.();
      const row = rowFor(entry.id);
      const landing = row?.getBoundingClientRect();
      const moved = Boolean(target && wasInSource && row && groupFor(row) === target);
      animateLayout(before, 180, target ? GAP_EASE : SLOT_EASE);
      if (focus) row?.querySelector<HTMLElement>(".mike-food-row")?.focus();

      const complete = () => {
        removeLayer();
        setArriving(null);
        if (!moved || !target) return;
        setLandedId(entry.id);
        setAnnouncement(t("Moved {name} to {meal}", { name: entry.name, meal: displayMealName(labelMeal(target)) }));
        haptic("light", { allowWithReducedMotion: true });
        highlightTimer = window.setTimeout(() => setLandedId(null), 1600);
      };

      if (!visual || !row || !landing?.height || !visual.ghost.animate) {
        complete();
        return;
      }
      if (reduced) {
        if (!moved || !fromRect?.height) {
          complete();
          return;
        }
        visual.layer.hidden = false;
        visual.ghost.style.transform = translate(fromRect.left, fromRect.top);
        settle = visual.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" });
        row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
      } else {
        const start = visual.ghost.style.transform;
        const cardStart = getComputedStyle(visual.card).transform;
        visual.card.getAnimations().forEach((motion) => motion.cancel());
        const duration = moved ? 260 : 280;
        settle = visual.ghost.animate([
          { transform: start }, { transform: translate(landing.left, landing.top) },
        ], { duration, easing: dropEasing, fill: "forwards" });
        visual.card.animate([
          { transform: cardStart }, { transform: "scale(1)" },
        ], { duration, easing: dropEasing, fill: "forwards" });
        visual.card.classList.add("is-settling");
        row.style.opacity = "0";
        revealRow = () => row.style.removeProperty("opacity");
      }
      settle.onfinish = complete;
    };

    const finish = (cancelled: boolean, point?: Point) => {
      const active = hold;
      const picked = lift;
      clearHold();
      lift = null;
      cancelAnimationFrame(frame);
      if (!active || !picked) return;
      suppressClickUntil = performance.now() + 450;
      if (point && (point.x !== picked.paintedPoint?.x || point.y !== picked.paintedPoint?.y)) {
        active.point = point;
        if (!reduced) {
          const { x, y } = position(active, picked);
          picked.ghost.style.transform = translate(x, y);
        }
        const { target, slot } = targetAt(active, picked, scrollTop());
        picked.target = target;
        picked.slot = slot;
      }
      if (cancelled) picked.slot = picked.startSlot;
      release(active.entry, cancelled ? null : picked.target, picked, false);
    };

    const onStart = (event: TouchEvent) => {
      suppressClickUntil = 0;
      if (hold || settle || event.touches.length !== 1 || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      const source = (event.target as Element).closest<HTMLElement>(".mike-food-row");
      const wrapper = source?.closest<HTMLElement>("[data-entry-id]");
      if (!source || !wrapper || source.closest(".is-open, .is-removing, [aria-hidden='true']")) return;
      const entry = liveEntries.current.find((row) => row.id === wrapper.dataset.entryId);
      if (!entry) return;
      const touch = event.touches[0];
      const start = touchPoint(touch);
      hold = { id: touch.identifier, entry, source, start, point: start, timer: window.setTimeout(pickUp, HOLD_MS) };
    };
    const onAdditionalTouch = (event: TouchEvent) => {
      if (event.touches.length > 1) finish(true);
    };
    const onMove = (event: TouchEvent) => {
      if (!hold) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== hold.id) {
        finish(true);
        return;
      }
      hold.point = touchPoint(touch);
      if (!lift) {
        if (Math.hypot(hold.point.x - hold.start.x, hold.point.y - hold.start.y) >= SLOP) clearHold();
        return;
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    };
    const onEnd = (event: TouchEvent) => {
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === hold?.id);
      if (!touch) return;
      if (lift) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
      }
      finish(event.type === "touchcancel", touchPoint(touch));
    };
    const onClick = (event: MouseEvent) => {
      if (event.detail && performance.now() < suppressClickUntil && list.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        suppressClickUntil = 0;
      }
    };
    const onContextMenu = (event: Event) => {
      if (hold && !document.documentElement.hasAttribute("data-mike-voice-over")) event.preventDefault();
    };
    const onBlur = () => finish(true);
    const onVisibility = () => { if (document.hidden) finish(true); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") finish(true); };

    moveRef.current = (entry, meal) => {
      if (!hold && !settle && entry.meal !== meal) release(entry, meal, null, true);
    };
    list.addEventListener("touchstart", onStart, { passive: true });
    list.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("touchstart", onAdditionalTouch, { capture: true, passive: true });
    window.addEventListener("touchmove", onMove, { capture: true, passive: false });
    window.addEventListener("touchend", onEnd, { capture: true, passive: false });
    window.addEventListener("touchcancel", onEnd, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", measureZones);
    return () => {
      clearHold();
      cancelAnimationFrame(frame);
      removeLayer();
      window.clearTimeout(highlightTimer);
      observer?.disconnect();
      stopLayoutMotion();
      moveRef.current = () => {};
      list.removeEventListener("touchstart", onStart);
      list.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("touchstart", onAdditionalTouch, true);
      window.removeEventListener("touchmove", onMove, true);
      window.removeEventListener("touchend", onEnd, true);
      window.removeEventListener("touchcancel", onEnd, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", measureZones);
      setPreview(null);
      setArriving(null);
      setLandedId(null);
      setAnnouncement("");
    };
  }, [date, dispatch, enabled, reduced]);

  return (
    <DragContext.Provider value={enabled ? {
      preview, arriving, landedId, reduced, move: (entry, meal) => moveRef.current(entry, meal),
    } : null}>
      <div
        ref={listRef}
        className="diary-meals"
        data-testid="today-meals"
        data-diary-drag={preview ? (reduced ? "reduced" : "active") : undefined}
      >
        {children}
      </div>
      {enabled && <div className="ms-sr-only" role="status">{announcement}</div>}
    </DragContext.Provider>
  );
}

/** WebKit exposes aria-actions in the VoiceOver Actions rotor where supported.
 *  The same buttons are reachable directly by keyboard and screen readers. */
export function DiaryMoveActions({
  entry, id, hidden,
}: { entry: DiaryEntry; id: string; hidden?: boolean }) {
  const t = useT();
  const drag = useDiaryMealDrag();
  const { visible, nameOf } = useDiaryMeals();
  if (!drag || hidden) return null;
  // The choices are the person's VISIBLE meals in order, under their own names; the entry's own meal is left out.
  return (
    <div className="diary-move-actions">
      {visible.filter((meal) => meal.id !== entry.meal).map((meal) => (
        <button type="button" key={meal.id} id={`${id}-${meal.id}`} data-haptic="off" onClick={() => drag.move(entry, meal.id)}>
          {t("Move to {meal}", { meal: displayMealName(nameOf(meal.id)) })}
        </button>
      ))}
    </div>
  );
}

export function diaryMoveActionIds(id: string, meal: MealId, visibleIds: readonly MealId[]): string {
  return visibleIds.filter((target) => target !== meal).map((target) => `${id}-${target}`).join(" ");
}
