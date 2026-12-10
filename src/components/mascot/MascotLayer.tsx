import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "../../styles/mascot.css";
import { useAppState } from "../../state/AppStateContext";
import { useBuddyPrefs } from "../../state/buddyStore";
import { buddyById } from "../v7/buddies";
import { useReducedMotion } from "../motion/useReducedMotion";
import { getDayCutoffHour, todayKey } from "../../lib/dates";
import { SvgRenderer } from "./renderers/svg/SvgRenderer";
import type { BuddyRenderer } from "./renderers/types";
import { updateSettings, useLedger } from "./rewardLedger";
import { startWorldObserver, useMascotWorld } from "./mascotWorld";
import { ART_BOX } from "./mascotPaths";
import { useLoggingDays } from "./mascotRewards";
import { useMascotController } from "./useMascotController";
import { trackMascot } from "./mascotAnalytics";
import { Bubble } from "./Bubble";
import { RewardToast } from "./RewardToast";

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
  const { state, dispatch } = useAppState();
  const { buddy } = useBuddyPrefs();
  const { settings, equipped } = useLedger();
  const def = buddyById(buddy);
  const reduced = useReducedMotion();
  const dark = useDark();
  const { foreground, lowPower, keyboard, dialog, dayKey } = useEnvironment();
  const world = useMascotWorld();
  const logging = useLoggingDays(dayKey);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [renderer, setRenderer] = useState<BuddyRenderer | null>(null);
  const [edgeSide, setEdgeSide] = useState<-1 | 1>(1);
  const [goodbye, setGoodbye] = useState<string>();
  const [actions, setActions] = useState(false);
  const lastReward = useRef(state.logReward?.id);
  const [save, setSave] = useState<{ at: number; meal?: string }>();

  const today = !!def && state.view === "diary" && !suspended;
  const hidden = !!settings.hiddenUntilDayKey && settings.hiddenUntilDayKey > dayKey;
  const shown = today && settings.show && !hidden;
  const blocked = state.search.open || state.portion != null || state.customOpen || state.quickLog.open ||
    state.mikeChatOpen || keyboard || dialog;

  useEffect(() => {
    if (!shown || !scroller || !foreground) return;
    return startWorldObserver();
  }, [shown, scroller, foreground]);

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

  const showHandle = useCallback((side: -1 | 1, line?: string) => {
    setEdgeSide(side);
    setGoodbye(line);
    setActions(false);
  }, []);

  const { presentation, controller } = useMascotController(host, renderer, scroller, {
    buddy: def?.id ?? "cap", name: def?.name ?? "Cap", dayKey, selectedDay: state.selectedDate,
    latestLoggingDay, logging, save, blocked, active: shown && foreground, reduced, lowPower,
    reactions: settings.reactions, worldStamp: world.stamp,
  }, showHandle);

  if (!today || !def || !settings.show) return null;
  if (hidden && (blocked || !foreground)) return null;
  const openItems = () => {
    controller.current?.skip();
    setActions(false);
    dispatch({ type: "navigate", view: "mascotItems" });
  };
  const hit = presentation.hit && !blocked && foreground && !hidden;

  return (
    <div className="mk-layer" data-mascot-layer data-reduced={reduced || undefined}>
      {hidden ? (
        <div className="mk-edge" data-side={edgeSide === -1 ? "left" : "right"}>
          {goodbye && <div role="status" className="mk-edge-goodbye">{goodbye}</div>}
          <button type="button" className="mk-edge-handle" aria-label={`Bring ${def.name} back`} data-haptic="off"
            onClick={() => {
              setGoodbye(undefined);
              updateSettings({ hiddenUntilDayKey: null });
              trackMascot("mascot_shown", { via: "handle" });
            }} />
        </div>
      ) : (
        <>
          {presentation.scrim && <div className="mk-scrim" aria-hidden="true" />}
          <div ref={setHost} className="mk-buddy" style={{ width: ART_BOX, height: ART_BOX }}
            data-testid="mascot-buddy" data-buddy={def.id} aria-hidden={!hit}>
            <div className="mk-contact" aria-hidden="true" />
            <button type="button" className="mk-hit" data-mascot-hit data-haptic="off" tabIndex={hit ? 0 : -1}
              aria-label={`${def.name}, your buddy. Double tap to say hi.`}
              onClick={(event) => { if (event.detail === 0) controller.current?.tap(); }}
              onContextMenu={(event) => { event.preventDefault(); if (event.button === 2) setActions((open) => !open); }}
              onKeyDown={(event) => {
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  setActions(true);
                }
              }} />
          </div>
          {hit && (
            <div className={actions ? "mk-message mk-actions" : "mk-action-shortcuts"}>
              <button type="button" data-haptic="off" onClick={() => controller.current?.hide()}>Hide buddy</button>
              <button type="button" data-haptic="off" onClick={openItems}>Open earned items</button>
            </div>
          )}
          {!blocked && foreground && presentation.bubble && <Bubble data={presentation.bubble}
            openNutrient={(nutrientId) => dispatch({ type: "openNutrient", nutrientId, fromMap: true, privateSource: true })} />}
          {!blocked && foreground && presentation.toast && <RewardToast data={presentation.toast} openItems={openItems} />}
        </>
      )}
    </div>
  );
}
