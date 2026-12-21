import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../../styles/mascot.css";
import { useAppState } from "../../state/AppStateContext";
import { useBuddyPrefs } from "../../state/buddyStore";
import { buddyById } from "../v7/buddies";
import { useReducedMotion } from "../motion/useReducedMotion";
import { usePresence } from "../motion/usePresence";
import { getDayCutoffHour, todayKey } from "../../lib/dates";
import { SvgRenderer } from "./renderers/svg/SvgRenderer";
import type { BuddyRenderer } from "./renderers/types";
import { updateSettings, useLedger } from "./rewardLedger";
import { useMascotHome } from "./mascotHome";
import { useLoggingDays } from "./mascotRewards";
import { useMascotController } from "./useMascotController";
import { trackMascot } from "./mascotAnalytics";
import { Bubble } from "./Bubble";
import { RewardToast } from "./RewardToast";
import { useT } from "../../i18n";

function useDark(): boolean {
  const read = () => {
    const forced = document.documentElement.getAttribute("data-theme");
    if (forced === "dark") return true;
    if (forced === "light") return false;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  };
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const on = () => setDark(read());
    mq?.addEventListener("change", on);
    const mo = new MutationObserver(on);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { mq?.removeEventListener("change", on); mo.disconnect(); };
  }, []);
  return dark;
}

interface NativeState {
  __mikeKeyboardVisible?: boolean;
  __mikeBuddyEnvironment?: { active: boolean; lowPower: boolean };
  Capacitor?: { Plugins?: { App?: {
    addListener: (event: "appStateChange", listener: (state: { isActive: boolean }) => void) => Promise<{ remove: () => void }>;
  } } };
}

function useEnvironment() {
  const native = window as Window & NativeState;
  const [foreground, setForeground] = useState(!document.hidden && native.__mikeBuddyEnvironment?.active !== false);
  const [lowPower, setLowPower] = useState(!!native.__mikeBuddyEnvironment?.lowPower);
  const [keyboard, setKeyboard] = useState(!!native.__mikeKeyboardVisible);
  const [dialog, setDialog] = useState(false);
  const [dayKey, setDayKey] = useState(todayKey);
  useEffect(() => {
    let handle: { remove: () => void } | undefined;
    let stopped = false;
    let capActive = true;
    const refresh = () => {
      setForeground(!document.hidden && capActive && native.__mikeBuddyEnvironment?.active !== false);
      setLowPower(!!native.__mikeBuddyEnvironment?.lowPower);
      setDayKey(todayKey());
    };
    const keyboardChange = (event: Event) => setKeyboard(!!(event as CustomEvent<{ visible: boolean }>).detail?.visible);
    const observe = (records: MutationRecord[] = []) => {
      if (records.length && records.every((r) => r.target instanceof Element && r.target.closest("[data-mascot-layer]"))) return;
      setDialog(!!document.querySelector(
        'dialog[open], [role="dialog"]:not([aria-hidden="true"]):not([hidden]), .mike-add-sheet.is-exiting',
      ));
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-hidden", "role", "hidden", "open"] });
    observe();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("mike:buddy-environment", refresh);
    window.addEventListener("mike:keyboard", keyboardChange);
    void native.Capacitor?.Plugins?.App?.addListener("appStateChange", ({ isActive }) => {
      capActive = isActive;
      refresh();
    }).then((h) => { if (stopped) h.remove(); else handle = h; }).catch(() => undefined);
    return () => {
      stopped = true;
      handle?.remove();
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("mike:buddy-environment", refresh);
      window.removeEventListener("mike:keyboard", keyboardChange);
    };
  }, [native]);
  useEffect(() => {
    if (!foreground) return;
    const cutoff = new Date();
    cutoff.setHours(getDayCutoffHour(), 0, 0, 0);
    if (+cutoff <= Date.now()) cutoff.setDate(cutoff.getDate() + 1);
    const timer = window.setTimeout(() => setDayKey(todayKey()), +cutoff - Date.now() + 100);
    return () => clearTimeout(timer);
  }, [dayKey, foreground]);
  return { foreground, lowPower, keyboard, dialog, dayKey };
}

export function MascotLayer({ scroller, suspended }: { scroller: HTMLElement | null; suspended: boolean }) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const { buddy } = useBuddyPrefs();
  const { settings, equipped } = useLedger();
  const def = buddyById(buddy);
  const reduced = useReducedMotion();
  const dark = useDark();
  const { foreground, lowPower, keyboard, dialog, dayKey } = useEnvironment();
  const logging = useLoggingDays(dayKey);
  const perch = useMascotHome();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [renderer, setRenderer] = useState<BuddyRenderer | null>(null);
  const [goodbye, setGoodbye] = useState<string>();
  const [actions, setActions] = useState(false);
  const lastReward = useRef(state.logReward?.id);
  const [save, setSave] = useState<{ at: number; meal?: string }>();

  const today = !!def && state.view === "diary" && !suspended;
  const hidden = !!settings.hiddenUntilDayKey && settings.hiddenUntilDayKey > dayKey;
  const shown = today && settings.show && !hidden;
  const blocked = state.search.open || state.portion != null || state.customOpen || state.quickLog.open ||
    state.mikeChatOpen || keyboard || dialog;

  useLayoutEffect(() => {
    if (!host) return;
    const next = new SvgRenderer(host);
    setRenderer(next);
    return () => { next.destroy(); setRenderer(null); };
  }, [host]);
  useLayoutEffect(() => {
    if (def) renderer?.setBuddy(def.id, dark ? "dark" : "light");
  }, [renderer, def, dark]);
  useLayoutEffect(() => { renderer?.equip(equipped); }, [renderer, equipped]);

  useLayoutEffect(() => {
    if (!state.logReward || lastReward.current === state.logReward.id) return;
    lastReward.current = state.logReward.id;
    const id = state.logReward.entryIds[0];
    const entry = state.diary.find((e) => e.id === id);
    if (today && entry?.date === dayKey) setSave({ at: Date.now(), meal: entry.meal });
  }, [state.logReward, state.diary, today, dayKey]);

  const latestLoggingDay = useMemo(() => state.diary.reduce<string | undefined>((last, e) => {
    if (e.id.startsWith("demo-") || e.date > dayKey) return last;
    return !last || e.date > last ? e.date : last;
  }, undefined), [state.diary, dayKey]);

  const sayGoodbye = useCallback((line?: string) => { setGoodbye(line); setActions(false); }, []);

  const { presentation, controller } = useMascotController(host, renderer, scroller, {
    buddy: def?.id ?? "cap", name: def?.name ?? "Cap", dayKey, selectedDay: state.selectedDate,
    latestLoggingDay, logging, save, blocked, active: shown && foreground, reduced, lowPower,
    reactions: settings.reactions,
  }, sayGoodbye);

  useEffect(() => { if (!hidden) setGoodbye(undefined); }, [hidden]);
  useEffect(() => { if (!presentation.hit) setActions(false); }, [presentation.hit]);

  // The long-press menu rises out of the lane and settles back into it (popover.css .mike-pop), instead of
  // switching class to a visually hidden group in one frame.
  const menuOpen = Boolean(today && def && settings.show && presentation.hit && !blocked && foreground && !hidden
    && (presentation.menu || actions));
  const actionsMenu = usePresence<HTMLDivElement>(menuOpen);

  if (!today || !def || !settings.show) return null;
  const openItems = () => {
    controller.current?.skip();
    controller.current?.closeMenu();
    setActions(false);
    dispatch({ type: "navigate", view: "mascotItems" });
  };
  const hit = presentation.hit && !blocked && foreground && !hidden;
  const menu = hit && (presentation.menu || actions);
  const bringBack = () => {
    setGoodbye(undefined);
    updateSettings({ hiddenUntilDayKey: null });
    trackMascot("mascot_shown", { via: "handle" });
  };

  return (
    <>
      {perch && createPortal(hidden ? (
        // Away for the day: the perch stays empty and soft. Tapping it brings the buddy back.
        <button type="button" className="mk-bring-back" aria-label={t("Bring {name} back", { name: def.name })} data-haptic="off" onClick={bringBack} />
      ) : (
        <div ref={setHost} className="mk-buddy mk-face"
          data-testid="mascot-buddy" data-buddy={def.id} data-reduced={reduced || undefined} aria-hidden={!hit}>
          <button type="button" className="mk-hit" data-mascot-hit data-haptic="off" tabIndex={hit ? 0 : -1}
            aria-label={t("{name}, your buddy. Double tap to say hi.", { name: def.name })}
            onClick={(event) => { if (event.detail === 0) controller.current?.tap(); }}
            onContextMenu={(event) => { event.preventDefault(); if (event.button === 2) setActions((open) => !open); }}
            onKeyDown={(event) => {
              if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                event.preventDefault();
                setActions(true);
              }
            }} />
        </div>
      ), perch)}
      <div className="mk-layer" data-mascot-layer data-reduced={reduced || undefined}>
        <div className="mk-lane">
          {hit && !menu && !actionsMenu.mounted && (
            <div className="mk-action-shortcuts" role="group" aria-label={t("Buddy actions")}>
              <button type="button" data-haptic="off" onClick={() => { setActions(false); controller.current?.hide(); }}>{t("Hide buddy")}</button>
              <button type="button" data-haptic="off" onClick={openItems}>{t("Open earned items")}</button>
            </div>
          )}
          {actionsMenu.mounted && (
            <div ref={actionsMenu.panelRef} className="mk-message mk-actions mike-pop" data-state={actionsMenu.phase}
              role="group" aria-label={t("Buddy actions")} aria-hidden={menu ? undefined : true}>
              <button type="button" data-haptic="off" onClick={() => { setActions(false); controller.current?.hide(); }}>{t("Hide buddy")}</button>
              <button type="button" data-haptic="off" onClick={openItems}>{t("Open earned items")}</button>
            </div>
          )}
          {hidden && goodbye && <div role="status" className="mk-message mk-bubble mk-goodbye">{goodbye}</div>}
          {!blocked && foreground && !hidden && presentation.bubble && <Bubble data={presentation.bubble}
            openNutrient={(nutrientId) => dispatch({ type: "openNutrient", nutrientId, fromMap: true, privateSource: true })} />}
          {!blocked && foreground && !hidden && presentation.toast && <RewardToast data={presentation.toast} openItems={openItems} />}
        </div>
      </div>
    </>
  );
}
