import { useEffect, useRef, useState } from "react";
import type { CoachSettings } from "../../lib/coach/types";
import { createHeartRateDetector } from "../../lib/train/heartRateDetector";
import { acquireStrap, heartRatePlugins, listen, type Reading, type Status, type Strap } from "../../lib/train/heartRateStream";
import type { Draft } from "../../lib/train/workout";

type Source = CoachSettings["heartRate"];
const accessChanged = "mike:heart-rate-access";
const waitingForHealth: Status = {
  state: "waiting",
  message: "Readings can be delayed. If none arrive during workouts, check Mike’s heart rate access in Health.",
};
const strapMessages: Record<Status["state"], string> = {
  idle: "Wear your strap and keep it nearby.",
  scanning: "Looking for nearby straps…",
  connecting: "Connecting to strap…",
  connected: "Strap connected",
  disconnected: "Strap disconnected. Check the fit and reconnect.",
  denied: "Allow Bluetooth for Mike in Settings.",
  unavailable: "Bluetooth is unavailable. Check that it’s turned on.",
  error: "Couldn’t connect to the strap. Try again.",
  waiting: "Waiting for heart rate",
};

function useStrap(config: Source) {
  const strap = config?.source === "strap" ? heartRatePlugins().strap : undefined;
  const id = config?.strapId;
  const [status, report] = useState<Status>({ state: "idle" });
  useEffect(() => {
    if (config?.source !== "strap") return;
    report({ state: strap ? "idle" : "unavailable" });
    if (!strap) return;
    let current = true;
    let updated = false;
    const failed = () => { if (current && !updated) report({ state: "error" }); };
    const remove = listen(strap, "status", next => {
      updated = true;
      report(next);
    }, failed);
    void strap.getStatus().then(next => { if (current && !updated) report(next); }, failed);
    const release = id && acquireStrap(strap, id, failed);
    return () => { current = false; remove(); if (release) release(); };
  }, [config?.source, strap, id]);
  return { strap, status, report };
}

export function useHeartRateSettings(config: Source) {
  const { strap, status, report } = useStrap(config);
  const [devices, setDevices] = useState<Strap[]>([]);
  const [healthStatus, setHealth] = useState<Status>({ state: "idle" });
  const source = config?.source;
  const health = heartRatePlugins().health;
  useEffect(() => {
    if (source !== "health") return;
    let active = true;
    const unavailable = () => {
      if (active) setHealth({ state: "unavailable", message: "Live Apple Health readings are unavailable." });
    };
    if (!health?.heartRateStatus) { unavailable(); return; }
    setHealth({ state: "connecting", message: "Checking Apple Health…" });
    void health.heartRateStatus().then(({ needsRequest }) => {
      if (active) setHealth(needsRequest
        ? { state: "idle", message: "Allow heart rate access to receive set prompts." }
        : waitingForHealth);
    }, unavailable);
    return () => { active = false; };
  }, [source, health]);

  useEffect(() => {
    setDevices([]);
    if (!strap) return;
    const remove = listen(strap, "device", device => {
      setDevices(old => old.some(d => d.id === device.id) ? old : [...old, device]);
    }, () => report({ state: "error" }));
    return () => { remove(); void strap.stopScan().catch(() => {}); };
  }, [strap, report]);

  const commandFailed = () => report(old => ["denied", "unavailable", "error"].includes(old.state) ? old : { state: "error" });
  const active = source === "health" ? healthStatus : status;
  return {
    devices, state: active.state, name: active.name, canScan: !!strap,
    message: active.state === "denied" ? strapMessages.denied : active.message || strapMessages[active.state],
    requestHealth() {
      if (!health) return;
      setHealth({ state: "connecting", message: "Requesting access…" });
      void health.requestHeartRateAccess().then(() => {
        // HealthKit deliberately doesn't reveal whether read access was granted.
        window.dispatchEvent(new Event(accessChanged));
        setHealth(waitingForHealth);
      }, () => setHealth({ state: "error", message: "Couldn’t request access. Check Apple Health settings." }));
    },
    scan() {
      setDevices([]);
      void strap?.scan().catch(commandFailed);
    },
    stopScan() { void strap?.stopScan().catch(commandFailed); },
    reconnect(id: string) { void strap?.connect({ id }).catch(commandFailed); },
  };
}

export function useHeartRatePrompt(config: Source, draft: Draft) {
  const { strap, status } = useStrap(config);
  const source = config?.source;
  const id = config?.strapId;
  const latest = useRef(draft);
  latest.current = draft;
  const [pending, suggest] = useState<string>();
  const [access, refresh] = useState(0);
  useEffect(() => {
    if (source !== "health") return;
    const restart = () => refresh(version => version + 1);
    window.addEventListener(accessChanged, restart);
    return () => window.removeEventListener(accessChanged, restart);
  }, [source]);
  const [message, setMessage] = useState("");
  const target = pending && draft.lifts.some(l => l.rows.some(r => r.id === pending && !r.done));
  const resting = (draft.timer?.endAt ?? 0) > Date.now();
  useEffect(() => {
    if (!target || resting) suggest(undefined);
  }, [target, resting]);

  useEffect(() => {
    suggest(undefined);
    setMessage("");
    if (!source) return;
    // A development workout can opt in with ?mockHeartRate=1. Play at real
    // cadence so rest, dismissal and subsequent spikes use the normal clock.
    const mock = import.meta.env.DEV && source === "health" && new URLSearchParams(location.search).get("mockHeartRate") === "1";
    const health = source === "health" ? heartRatePlugins().health : undefined;
    const plugin = health ?? strap;
    if (!mock && (!plugin || (source === "strap" && !id))) {
      setMessage(source === "health" ? "Apple Health unavailable" : "Pair a strap in Train settings");
      return;
    }
    let active = true;
    let lost: ReturnType<typeof setTimeout>;
    let detector: ReturnType<typeof createHeartRateDetector> | undefined;
    // Query just the latest resting value, without asking for new permissions.
    if (!mock) void health?.latestRestingHeartRate?.().then(({ restingBpm }) => {
      if (active && !detector) detector = createHeartRateDetector({ restingBpm });
    }).catch(() => { /* A live baseline works without a seed. */ });
    const waiting = () => setMessage("Waiting for heart rate");
    waiting();
    const failed = () => {
      clearTimeout(lost);
      if (active) setMessage("Heart rate unavailable");
    };
    const sample = ({ t, bpm }: Reading) => {
      const d = latest.current;
      const now = Date.now();
      if (!Number.isFinite(t) || t < d.start || t < now - 30_000 || t > now + 1000 || !Number.isFinite(bpm) || bpm <= 0) return;
      clearTimeout(lost);
      lost = setTimeout(waiting, 30_000);
      setMessage("Heart rate live");
      detector ??= createHeartRateDetector();
      if (!detector.push({ t, bpm }, d.timer?.endAt) || (d.timer?.endAt ?? 0) > now) return;
      const row = d.lifts.flatMap(l => l.rows).find(r => !r.done);
      if (row) suggest(row.id);
    };
    if (mock) {
      const timers: ReturnType<typeof setTimeout>[] = [];
      void import("../../lib/train/heartRateMock").then(({ mockHeartRate }) => {
        if (!active) return;
        const start = Date.now();
        // Allow time to recover and confirm before a 90-second rest starts.
        for (const reading of mockHeartRate({ start, restDurationMs: 145_000 })) {
          timers.push(setTimeout(() => sample(reading), reading.t - start));
        }
      });
      return () => {
        active = false;
        clearTimeout(lost);
        timers.forEach(clearTimeout);
      };
    }
    if (!plugin) return;
    const remove = listen(plugin, "heartRate", sample, failed);
    const removeError = health && listen(health, "heartRateError", failed, failed);
    if (health) void health.startHeartRate().catch(failed);
    return () => {
      active = false;
      clearTimeout(lost);
      remove();
      removeError?.();
      if (health) void health.stopHeartRate().catch(() => {});
    };
  }, [source, id, draft.id, strap, access]);

  return {
    rowId: config && target && !resting ? pending : undefined,
    dismiss: () => suggest(undefined),
    message: source === "strap" && id && status.state !== "connected" ? strapMessages[status.state] : message,
  };
}
