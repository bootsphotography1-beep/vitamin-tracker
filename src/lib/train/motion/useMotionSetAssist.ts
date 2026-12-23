/** Listens for set events from a native motion source and offers them as
 * suggestions. It never touches the workout: the caller logs a suggestion only
 * when the person confirms it. No-op on web and on builds without the plugin. */
import { useCallback, useEffect, useState } from "react";
import { MOTION_SOURCES, type MotionSourceId, type SetMotionEvent } from "./motionTypes";

type Handle = { remove(): Promise<void> | void };
export interface MotionPlugin {
  startSetAssist(): Promise<void>;
  stopSetAssist(): Promise<void>;
  addListener(event: "setMotion", receive: (value: unknown) => void): Handle | Promise<Handle>;
}

export interface SetSuggestion {
  reps: number;
  confidence: number;
  source: MotionSourceId;
  /** When the last rep happened, epoch ms. */
  at: number;
}

export function motionPlugin(): MotionPlugin | undefined {
  const cap = (window as unknown as { Capacitor?: {
    getPlatform?(): string;
    Plugins?: { MikeMotion?: MotionPlugin };
  } }).Capacitor;
  if (cap?.getPlatform?.() !== "ios") return undefined;
  const plugin = cap.Plugins?.MikeMotion;
  return typeof plugin?.startSetAssist === "function" && typeof plugin.addListener === "function" ? plugin : undefined;
}

function parse(value: unknown): SetMotionEvent | undefined {
  const e = value as Partial<SetMotionEvent> | null;
  if (!e || !["set-start", "set-end", "rep"].includes(e.kind as string)) return;
  if (!Object.hasOwn(MOTION_SOURCES, e.source as string)) return;
  if (!Number.isFinite(e.at) || !Number.isFinite(e.confidence)) return;
  if (e.reps !== undefined && !(Number.isInteger(e.reps) && e.reps >= 0 && e.reps <= 200)) return;
  return e as SetMotionEvent;
}

/** Clock slack between the watch and the phone. */
const SKEW_MS = 5_000;

/** `active` should be true only while a set is likely: a workout is on screen
 * and the person turned set assist on. Sampling stops when it goes false. */
export function useMotionSetAssist(active: boolean) {
  const [plugin] = useState(motionPlugin);
  const [liveReps, setLiveReps] = useState<number>();
  const [suggestion, setSuggestion] = useState<SetSuggestion>();

  useEffect(() => {
    if (!plugin || !active) return;
    let on = true;
    const started = Date.now();
    let ended = 0;
    let handle: Promise<Handle | void>;
    const receive = (value: unknown) => {
      const e = parse(value);
      // Late deliveries from an earlier session, or of a set already offered.
      if (!on || !e || e.at < started - SKEW_MS || e.at <= ended) return;
      if (e.kind !== "set-end") { setLiveReps(e.reps); return; }
      ended = e.at;
      setLiveReps(undefined);
      if (e.reps) setSuggestion({ reps: e.reps, confidence: Math.max(0, Math.min(1, e.confidence)), source: e.source, at: e.at });
    };
    try {
      handle = Promise.resolve(plugin.addListener("setMotion", receive)).catch(() => {});
    } catch {
      return;
    }
    void plugin.startSetAssist().catch(() => {});
    return () => {
      on = false;
      setLiveReps(undefined);
      setSuggestion(undefined);
      void handle.then(h => h?.remove()).catch(() => {});
      void plugin.stopSetAssist().catch(() => {});
    };
  }, [plugin, active]);

  /** Clear after the person confirms or rejects it. */
  const dismiss = useCallback(() => setSuggestion(undefined), []);
  return { available: !!plugin, liveReps, suggestion, dismiss };
}
