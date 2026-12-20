/** Capacitor injects both app-local plugins. The browser and older builds
 * have neither live interface. No samples or device names leave memory. */
import type { HeartRateSample as Reading } from "./heartRateDetector";
export type { Reading };
export type Strap = { id: string; name: string };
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

type Handle = { remove(): Promise<void> | void };
interface Events {
  heartRate: Reading;
  heartRateError: { message: string };
  device: Strap;
  status: Status;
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
interface StrapPlugin extends Stream {
  getStatus(): Promise<Status>;
  scan(): Promise<void>;
  stopScan(): Promise<void>;
  connect(options: { id: string }): Promise<void>;
  disconnect(): Promise<void>;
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
let connection: { id: string; users: number; started: Promise<void> } | undefined;
export function acquireStrap(plugin: StrapPlugin, id: string, failed: () => void) {
  if (connection?.id !== id) connection = { id, users: 0, started: plugin.connect({ id }) };
  const current = connection;
  current.users++;
  let active = true;
  void current.started.catch(() => { if (active) failed(); });
  return () => {
    active = false;
    if (--current.users === 0 && connection === current) {
      connection = undefined;
      void plugin.disconnect().catch(() => {});
    }
  };
}
