/** Capacitor injects both app-local plugins. The browser and older builds
 * have neither live interface. No samples or device names leave memory. */
import type { HeartRateSample as Reading } from "./heartRateDetector";
export type { Reading };

/** One peripheral the native scan reported. `nameOnly` and `unsupported` are
 * optional and only present on newer native builds; older builds send just
 * id and name, and everything below works with none of the new fields. */
export type Strap = {
  id: string;
  name: string;
  /** Matched by brand name only, with no heart rate service in its
   * advertisement: connecting may find no 180D service, so the UI asks the
   * person to turn on heart rate sharing for that brand. */
  nameOnly?: boolean;
  /** A device that can never pair as a heart rate wearable (a scale). */
  unsupported?: "scale";
};

/** The heart rate brand a device name names, for the per-brand sharing hint. */
export function strapBrand(name: string): "whoop" | "fitbit" | undefined {
  const lowered = name.toLowerCase();
  if (lowered.includes("whoop")) return "whoop";
  if (lowered.includes("fitbit")) return "fitbit";
  return undefined;
}
export type Status = {
  state: "idle" | "scanning" | "connecting" | "connected" | "disconnected" | "denied" | "unavailable" | "error" | "waiting";
  message?: string;
  id?: string;
  name?: string;
};

/** Whether a status links the strap to the configured device, so its readings
 * may be accepted. A status without an id names no other device. */
export function statusLinked(status: Status, id: string | undefined): boolean {
  return status.state === "connected" && (!status.id || status.id === id);
}

/** The workout snapshot the native strap detector arms itself with. All times
 * are epoch milliseconds; rest is in seconds. */
export interface NativeWorkout {
  draftId: string;
  strapId: string;
  start: number;
  /** Pending working rows in the order they will be logged. */
  targets: { rowId: string; rest: number }[];
  /** draft.timer.endAt, or 0. */
  restEnd: number;
  restSound: boolean;
  /** Ids of detected sets JS has already merged into this draft (the acknowledgement). */
  merged: string[];
}

/** One set the native detector logged, oldest first, unacknowledged only. */
export interface DetectedSet {
  id: string;
  draftId: string;
  rowId: string;
  at: number;
}

type Handle = { remove(): Promise<void> | void };
interface Events {
  heartRate: Reading;
  contactLost: Record<string, never>;
  heartRateError: { message: string };
  device: Strap;
  status: Status;
  setsChanged: Record<string, never>;
}
interface Stream {
  addListener<K extends keyof Events>(event: K, receive: (value: Events[K]) => void): Handle | Promise<Handle>;
}
interface HealthPlugin extends Stream {
  heartRateStatus(): Promise<{ needsRequest: boolean }>;
  requestHeartRateAccess(): Promise<void>;
  latestRestingHeartRate(): Promise<{ restingBpm?: number }>;
  startHeartRate(): Promise<void>;
  startWatchHeartRate?(): Promise<void>;
  stopHeartRate(): Promise<void>;
}
export interface StrapPlugin extends Stream {
  getStatus(): Promise<Status>;
  scan(): Promise<void>;
  stopScan(): Promise<void>;
  connect(options: { id: string }): Promise<void>;
  disconnect(): Promise<void>;
  /** Arms the native detector with the workout snapshot; null disarms and clears
   * everything persisted. Absent on older builds, which keep the JS detector. */
  setWorkout?(options: { workout: NativeWorkout | null }): Promise<void>;
  /** The sets the native detector logged, oldest first, plus the rest a new
   * effort ended early (0 when none). */
  detectedSets?(): Promise<{ sets: DetectedSet[]; endedRest: number }>;
  /** Disables the idle timer while a workout with detection is active. */
  setKeepAwake?(options: { on: boolean }): Promise<void>;
}

export function heartRatePlugins() {
  const cap = (window as unknown as { Capacitor?: {
    getPlatform?(): string;
    Plugins?: { MikeHealth?: HealthPlugin; MikeHeartStrap?: StrapPlugin };
  } }).Capacitor;
  const plugins = cap?.getPlatform && cap.getPlatform() !== "ios" ? undefined : cap?.Plugins;
  const health = plugins?.MikeHealth;
  return {
    health: typeof health?.startHeartRate === "function" && typeof health.addListener === "function" ? health : undefined,
    strap: plugins?.MikeHeartStrap,
  };
}

/** Capacitor can deliver the removal handle after a source change. Ignore
 * events immediately, then remove only this subscription when it resolves. */
export function listen<K extends keyof Events>(
  plugin: Stream, event: K, receive: (value: Events[K]) => void, failed: () => void,
) {
  let active = true;
  let handle: Promise<Handle | void>;
  try {
    handle = Promise.resolve(plugin.addListener(event, value => {
      if (active) receive(value);
    })).catch(() => { if (active) failed(); });
  } catch {
    failed();
    return () => {};
  }
  return () => {
    active = false;
    void handle.then(h => h?.remove()).catch(() => {});
  };
}

// Settings can be open over a minimized workout. Share the connection until
// the last consumer leaves so navigating back doesn't cut off the workout.
// One lease object per id survives reconnects so releases still count; a dead
// lease is never reused — the next acquire connects again. The native side
// reconnects drops by itself, so JS never retries on its own.
type Lease = { id: string; users: number; started: Promise<void>; dead: boolean };
let connection: Lease | undefined;
export function acquireStrap(plugin: StrapPlugin, id: string, failed: () => void) {
  if (connection?.id !== id) connection = { id, users: 0, started: plugin.connect({ id }), dead: false };
  const current = connection;
  if (current.dead) {
    current.dead = false;
    current.started = plugin.connect({ id });
  }
  current.users++;
  let active = true;
  void current.started.catch(() => { current.dead = true; if (active) failed(); });
  return () => {
    active = false;
    if (--current.users === 0 && connection === current) {
      connection = undefined;
      void plugin.disconnect().catch(() => {});
    }
  };
}

/** A status that reports the shared connection gone (error, disconnected,
 * unavailable, denied) marks its lease dead, so the next acquire reconnects.
 * A status naming another device leaves the lease alone. Called from useStrap's
 * status listener. */
export function strapConnectionLost(status: Status): void {
  const current = connection;
  if (!current || (status.id && status.id !== current.id)) return;
  if (status.state === "error" || status.state === "disconnected" ||
      status.state === "unavailable" || status.state === "denied") {
    current.dead = true;
  }
}
