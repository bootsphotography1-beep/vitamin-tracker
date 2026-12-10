import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "../../styles/mascot.css";
import { useAppState } from "../../state/AppStateContext";
import { useBuddyPrefs } from "../../state/buddyStore";
import { buddyById } from "../v7/buddies";
import { useReducedMotion } from "../motion/useReducedMotion";
import { todayKey } from "../../lib/dates";
import { SvgRenderer } from "./renderers/svg/SvgRenderer";
import type { BuddyRenderer } from "./renderers/types";
import { useLedger } from "./rewardLedger";
import { startWorldObserver, useMascotWorld } from "./mascotWorld";

/** Art box in CSS px: the 107.1 grid at 0.63, so the body reads about 46 pt tall at home (spec section 4). */
export const ART_BOX = 67;
/** Where the feet sit inside the art box (grid y 96.4 of 107.1). */
const FEET_IN_BOX = Math.round((96.4 / 107.1) * ART_BOX * 10) / 10;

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

/**
 * The buddy layer on Today: a fixed, see-through layer ABOVE Today's scroll content and BELOW the tab pill, the + button,
 * the chat tab and every sheet (z-index 10; the dock is 11). pointer-events: none everywhere; only the buddy's 44 x 44
 * hit area can take a touch, and it is switched off until the motion work adds taps (see qa/mascot-v1/motion-handoff.md).
 *
 * v1 STATIC: the buddy sits on its home perch (the header slot, kept empty and soft by Today) with its equipped items.
 * Roaming, peeking, reactions and the reward moments are not written here. The measured world (keep-outs and platforms)
 * is already live through useMascotWorld() for that work.
 */
export function MascotLayer() {
  const { state } = useAppState();
  const prefs = useBuddyPrefs();
  const ledger = useLedger();
  const reduced = useReducedMotion();
  const dark = useDark();
  const world = useMascotWorld();
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<BuddyRenderer | null>(null);
  const def = buddyById(prefs.buddy);

  useEffect(() => startWorldObserver(), []);

  const sheetOpen = state.search.open || state.portion != null || state.customOpen || state.quickLog.open || state.mikeChatOpen;
  const hiddenToday = ledger.settings.hiddenUntilDayKey != null && ledger.settings.hiddenUntilDayKey > todayKey();
  const active = !!def && ledger.settings.show && !hiddenToday && state.view === "diary" && !sheetOpen && !!world.home;

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !active || !def) return;
    const r = new SvgRenderer(host);
    rendererRef.current = r;
    return () => { r.destroy(); rendererRef.current = null; };
  }, [active, def]);

  useEffect(() => { if (def) rendererRef.current?.setBuddy(def.id, dark ? "dark" : "light"); }, [def, dark, active]);
  useEffect(() => { rendererRef.current?.setReducedMotion(reduced); }, [reduced, active]);
  useEffect(() => { rendererRef.current?.equip(ledger.equipped); }, [ledger.equipped, active]);

  if (!active || !def || !world.home) return null;
  const home = world.home;
  const feetY = home.y + home.h - 2;
  const style = { transform: `translate3d(${Math.round(home.x + home.w / 2 - ART_BOX / 2)}px, ${Math.round(feetY - FEET_IN_BOX)}px, 0)`, width: ART_BOX, height: ART_BOX } as const;
  return (
    <div className="mk-layer" data-mascot-layer aria-hidden={false}>
      <div ref={hostRef} className="mk-buddy" style={style} role="img" aria-label={`${def.name}, your buddy`} data-testid="mascot-buddy" data-buddy={def.id}>
        {/* The 44 x 44 hit area. Off until taps exist. */}
        <button type="button" className="mk-hit" data-mascot-hit tabIndex={-1} aria-hidden="true" />
      </div>
    </div>
  );
}
