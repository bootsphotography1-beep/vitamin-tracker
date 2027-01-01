import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { useAppState } from "../state/AppStateContext";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { useT } from "../i18n";
import { haptic } from "../lib/haptics";
import { displayMealName } from "../lib/mealDisplay";
import { quickLogEnabled } from "../lib/mikeFeatures";
import { openSupplementSheet } from "../lib/supplements/sheetStore";
import { isSupplementEntry } from "../lib/supplements/foods";
import { useQuickLogGate } from "../lib/useQuickLogGate";
import { formatRowAmount, loggedAmountOf } from "../lib/loggedAmount";
import { useFoodResolver } from "../lib/foods";
import type { DiaryEntry } from "../lib/storage";
import { todayKey } from "../lib/dates";
import { whenTimestamp } from "../lib/logWhen";
import { focusWaitsForSheet } from "../lib/keyboardViewport";
import { useTrainingOptional } from "./train/TrainingContext";
import { activeNavId } from "./AppShell";
import { Icon, type IconName } from "./ui/Icon";
import { useQuickAdd, type QuickAddRequest } from "./QuickAddContext";
import { useReducedMotion } from "./motion/useReducedMotion";
import { MOTION_S_CURVE } from "./motion/motionTokens";
import "../styles/log-menu.css";

export function suggestions(entries: DiaryEntry[], eligible: (id: string) => boolean) {
  const foods = new Map<string, { entry: DiaryEntry; count: number }>();
  for (const entry of entries) {
    if (isSupplementEntry(entry) || !(entry.grams > 0)) continue;
    const previous = foods.get(entry.foodId);
    if (!previous) foods.set(entry.foodId, { entry, count: 1 });
    else {
      previous.count++;
      if (entry.addedAt > previous.entry.addedAt) previous.entry = entry;
    }
  }
  const byTime = [...foods.values()].filter(({ entry }) => eligible(entry.foodId))
    .sort((a, b) => b.entry.addedAt - a.entry.addedAt);
  const frequent = byTime.filter(f => f.count > 1).sort((a, b) => b.count - a.count).slice(0, 2);
  const recent = byTime.find(f => !frequent.includes(f));
  return { frequent: frequent.map(f => f.entry), recent: recent?.entry };
}

export function LogMenu({ request, focusSearch }: {
  request: QuickAddRequest;
  focusSearch: (defer: boolean) => void;
}) {
  const t = useT();
  const quick = useQuickAdd()!;
  const { state, dispatch } = useAppState();
  const { trigger, card, variant } = request;
  const inline = variant === "B" && !!card;
  const meals = useDiaryMeals();
  const [meal, setMeal] = useState(request.meal);
  const title = t("Add to {meal}", { meal: displayMealName(meals.nameOf(meal)) });
  const reduced = useReducedMotion();
  const content = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const showTraining = useTrainingOptional()?.show;
  const gateQuickLog = useQuickLogGate();
  const getFood = useFoodResolver(state.customFoods);
  const picks = useMemo(() => {
    if (variant !== "A") return null;
    const excluded = new Set(state.customFoods.filter(f => f.archived || f.quickMacro || f.supplement).map(f => f.id));
    return suggestions(state.diary, id => !excluded.has(id) && !!getFood(id));
  }, [state.diary, state.customFoods, getFood, variant]);

  const dismiss = () => setClosing(true);
  useLayoutEffect(() => {
    const panel = content.current!.parentElement!;
    const from = trigger.getBoundingClientRect();
    if (variant !== "C" && !inline) {
      const bottom = card ? from.bottom : from.top - 18;
      const top = card && from.top + panel.offsetHeight < innerHeight - 24 ? from.top : bottom - panel.offsetHeight;
      panel.style.setProperty("--qa-top", "max(calc(var(--safe-top, 0px) + 12px), " + top + "px)");
    }
    // Force the closed geometry before enabling transitions. Otherwise WebKit
    // may interpolate from the default top-left corner on the first open.
    const to = panel.getBoundingClientRect();
    panel.style.setProperty("--qa-x", (from.left - to.left) + "px");
    panel.style.setProperty("--qa-y", (from.top - to.top) + "px");
    panel.style.setProperty("--qa-w", from.width + "px");
    panel.style.setProperty("--qa-h", from.height + "px");
    panel.style.setProperty("--qa-color", getComputedStyle(trigger).backgroundColor);
    void getComputedStyle(panel).transform;
    panel.dataset.shown = "true";
    content.current!.querySelector<HTMLElement>(".qa-search")?.focus({ preventScroll: true });
    if (inline) {
      const scroller = card.closest<HTMLElement>(".scroll-viewport");
      const bottom = document.querySelector(".ms-tabbar")?.getBoundingClientRect().top ?? innerHeight;
      const shift = to.top + content.current!.scrollHeight - bottom + 20;
      if (scroller && shift > 0) scroller.scrollBy?.({ top: shift, behavior: reduced ? "instant" : "smooth" });
    }
    return () => {
      delete panel.dataset.shown;
      for (const key of ["top", "x", "y", "w", "h", "color", "pull"]) panel.style.removeProperty("--qa-" + key);
    };
  }, [trigger, variant, inline, card, reduced]);

  useEffect(() => {
    const panel = content.current!.parentElement!;
    panel.dataset.shown = String(!closing);
    if (!closing) return;
    const timer = window.setTimeout(() => {
      quick.setRequest(null);
      trigger.focus({ preventScroll: true });
    }, reduced ? 130 : 330);
    return () => clearTimeout(timer);
  }, [closing, reduced, trigger, quick.setRequest]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && !content.current?.contains(event.target)) dismiss();
    };
    document.addEventListener("click", outside, true);
    return () => document.removeEventListener("click", outside, true);
  }, []);

  const handoff = (run: () => void) => {
    if (closing) return;
    haptic("light");
    quick.setRequest(null);
    run();
  };
  const expand = (action: "search" | "scan" | "custom") => {
    if (closing) return;
    const previous = content.current!.cloneNode(true) as HTMLElement;
    previous.inert = true;
    previous.setAttribute("aria-hidden", "true");
    previous.removeAttribute("role");
    previous.querySelectorAll("[data-testid]").forEach(el => el.removeAttribute("data-testid"));
    previous.removeAttribute("data-testid");
    quick.origin.current = {
      bounds: content.current!.parentElement!.getBoundingClientRect(),
      field: content.current!.querySelector(".qa-search")!.getBoundingClientRect(),
      request, previous,
    };
    const defer = focusWaitsForSheet();
    flushSync(() => handoff(() => {
      if (state.quickLog.open) dispatch({ type: "closeQuickLog" });
      dispatch({ type: "openSearch", meal, autoScan: action === "scan" });
      if (action === "custom") dispatch({ type: "openCustom" });
      if (action === "search") focusSearch(defer);
    }));
    if (action === "search" && !defer) document.getElementById("food-search")?.focus({ preventScroll: true });
  };

  const openQuickLog = () => {
    const tab = activeNavId(state.view) ?? "diary";
    void gateQuickLog({ feedback: showTraining ? "caller" : "toast" }).then(({ allowed, result }) => {
      if (allowed) {
        if (showTraining) showTraining("quick", tab);
        else dispatch({ type: "openQuickLog" });
      } else if (showTraining && !result.allowed) {
        if (result.reason === "unavailable") showTraining("quick", tab);
        else if (result.webMessage) dispatch({ type: "toast", toast: { kind: "info", message: result.webMessage } });
      }
    });
  };
  const row = (id: string, icon: IconName, text: string, run: () => void, entry?: DiaryEntry) => (
    <button key={id} type="button" className={"qa-row qa-" + id} data-testid={"log-menu-" + id} onClick={run}>
      <Icon name={icon} size={20} />
      <span>{text}{entry && <small>{formatRowAmount(entry)}</small>}</span>
      <Icon name={entry ? "plus" : "chevronRight"} size={20} />
    </button>
  );
  const food = (entry: DiaryEntry) => row(entry.id, "history", entry.name, () => handoff(() => {
    const date = state.selectedDate ?? todayKey();
    dispatch({ type: "saveEntry", entry: {
      id: `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, meal, date, addedAt: whenTimestamp(date, ""),
      foodId: entry.foodId, name: entry.name, qualifier: entry.qualifier, grams: entry.grams, ...loggedAmountOf(entry),
    } });
  }), entry);

  const keyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); dismiss(); }
    if (e.key !== "Tab" || inline) return;
    const items = e.currentTarget.querySelectorAll<HTMLElement>("button,select");
    const next = e.shiftKey ? items.length - 1 : 0;
    if (e.target === items[e.shiftKey ? 0 : items.length - 1]) { e.preventDefault(); items[next].focus(); }
  };

  const drag = useRef<{ start: number; time: number; dy: number } | null>(null);
  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (variant !== "C" || !e.isPrimary || (e.target as Element).closest("select")) return;
    // Capture on the hit element so fast movement beyond the top edge keeps
    // tracking, while a stationary tap still reaches its original button.
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { start: e.clientY, time: e.timeStamp, dy: 0 };
  };
  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    const grip = drag.current;
    if (!grip || !e.isPrimary) return;
    grip.dy = grip.start - e.clientY;
    if (Math.abs(grip.dy) < 5 && !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.parentElement!.style.setProperty("--qa-pull", grip.dy + "px");
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const grip = drag.current;
    drag.current = null;
    if (!grip || !e.isPrimary) return;
    const projected = grip.dy * (1 + 100 / Math.max(60, e.timeStamp - grip.time));
    if (e.type === "pointerup" && projected > 60) return expand("search");
    const panel = e.currentTarget.parentElement!;
    const old = panel.getBoundingClientRect();
    panel.style.removeProperty("--qa-pull");
    if (e.type === "pointerup" && projected < -70) dismiss();
    else if (!reduced && Math.abs(grip.dy) >= 5) panel.animate?.([{ height: old.height + "px" }, { height: panel.offsetHeight + "px" }], { duration: 200, easing: MOTION_S_CURVE });
  };

  return <div ref={content} className="qa-content" data-state={closing ? "closing" : "open"} data-testid="log-menu"
    role="dialog" aria-label={title} aria-modal={!inline} aria-hidden={closing || undefined}
    onKeyDown={keyDown} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
    {variant === "C" && <div className="qa-grab" aria-hidden="true" />}
    {!inline && <div className="qa-head">
      <div className="qa-title">
        <span>{title}</span>
        {!card && <>
          <Icon name="chevronDown" size={16} />
          <select value={meal} aria-label={title} onChange={(e) => setMeal(e.target.value)}>
            {meals.visible.map(m => <option key={m.id} value={m.id}>{displayMealName(meals.nameOf(m.id))}</option>)}
          </select>
        </>}
      </div>
      {import.meta.env.DEV && !card && <button type="button" className="qa-preview" aria-label={`Quick add ${variant}`}
        onClick={() => {
          quick.setPreview(variant === "A" ? "B" : variant === "B" ? "C" : "A");
          dismiss();
        }}>{variant}</button>}
      <button type="button" aria-label={t("Close")} data-testid="log-menu-close" onClick={() => setClosing(!closing)}><Icon name="close" size={20} /></button>
    </div>}
    {row("search", "search", t("Search foods"), () => expand("search"))}
    {picks && <>
      {!!picks.frequent.length && <h3>{t("Frequent")}</h3>}
      {picks.frequent.map(food)}
      {picks.recent && <><h3>{t("Recent")}</h3>{food(picks.recent)}</>}
    </>}
    <div className="qa-group">
      {row("scan", "barcode", t("Scan barcode"), () => expand("scan"))}
      {row("custom", "edit", t("Create food"), () => expand("custom"))}
      {variant === "C" && row("meal", "mealGeneric", t("Create meal"), () => handoff(() => quick.setBuilder({ meal, initialStep: "ingredients" })))}
      {row("calories", "energy", t("Quick calories"), () => handoff(() => quick.setBuilder({ meal, initialStep: "quick" })))}
    </div>
    <div className="qa-group qa-extra">
      {quickLogEnabled() && row("quick-log", "quickLog", t("Quick Log"), () => handoff(openQuickLog))}
      {row("supplement", "pill", t("Log Supplements"), () => handoff(() => openSupplementSheet({ source: "menu" })))}
    </div>
  </div>;
}
