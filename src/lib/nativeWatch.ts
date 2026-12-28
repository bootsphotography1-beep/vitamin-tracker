/**
 * Bridge to the app-local `MikeWatch` Capacitor plugin (`native/ios/App/App/MikeWatchPlugin.swift`),
 * which passes the running workout to Mike on Apple Watch and keeps what the watch did until it is
 * acknowledged here. Absent on the web and on older builds.
 */
type Handle = { remove(): Promise<void> | void };

export interface WatchPlugin {
  /** The whole `WatchState` as JSON. Native keeps the last one and hands it to a watch that asks. */
  syncState(options: { state: string }): Promise<void>;
  /** What the watch did and nobody has acknowledged, oldest first. */
  pendingActions(): Promise<{ actions: unknown[]; connected?: boolean }>;
  acknowledgeActions(options: { ids: string[] }): Promise<void>;
  addListener(event: "actionsChanged", receive: () => void): Handle | Promise<Handle>;
}

export function watchPlugin(): WatchPlugin | undefined {
  const cap = (window as unknown as { Capacitor?: { getPlatform?(): string; Plugins?: { MikeWatch?: WatchPlugin } } }).Capacitor;
  if (cap?.getPlatform?.() !== "ios") return undefined;
  const plugin = cap.Plugins?.MikeWatch;
  return typeof plugin?.syncState === "function" ? plugin : undefined;
}
