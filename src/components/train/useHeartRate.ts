import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { msg, useT } from "../../i18n";
import type { CoachSettings } from "../../lib/coach/types";
import { createHeartRateDetector } from "../../lib/train/heartRateDetector";
import { acquireStrap, heartRatePlugins, listen, statusLinked, type Reading, type Status, type Strap } from "../../lib/train/heartRateStream";
import { useUndoToastOptional, type UndoToastHandle } from "../motion/UndoToast";
import { haptic } from "../../lib/haptics";
import { heartRateTarget, logDetectedSet, undoDetectedSet, type Draft, type Row, type Training } from "../../lib/train/workout";

type Source = CoachSettings["heartRate"];
const accessChanged = "mike:heart-rate-access";
const waitingForHealth: Status = {
  state: "waiting",
  message: msg("Readings can be delayed. If none arrive during workouts, check Mike’s heart rate access in Health."),
};
const strapMessages: Record<Status["state"], string> = {
  idle: msg("Wear your strap and keep it nearby."),
  scanning: msg("Looking for nearby straps…"),
  connecting: msg("Connecting to strap…"),
  connected: msg("Strap connected"),
  disconnected: msg("Strap disconnected. Check the fit and reconnect."),
  denied: msg("Allow Bluetooth for Mike in Settings."),
  unavailable: msg("Bluetooth is unavailable. Check that it’s turned on."),
  error: msg("Couldn’t connect to the strap. Try again."),
  waiting: msg("Waiting for heart rate"),
};

function useStrap(config: Source, onDrop?: () => void) {
  const strap = config?.source === "strap" ? heartRatePlugins().strap : undefined;
  const id = config?.strapId;
  const [status, report] = useState<Status>({ state: "idle" });
  // Mirrored synchronously in the listeners below: React state only lands on
  // commit, but a drop and the readings it invalidates can share one JS batch.
  const live = useRef<Status>({ state: "idle" });
  useEffect(() => {
    live.current = { state: "idle" };
    if (config?.source !== "strap") return;
    report({ state: strap ? "idle" : "unavailable" });
    if (!strap) return;
    let current = true;
    let updated = false;
    const failed = () => { if (current && !updated) report({ state: "error" }); };
    const drop = (next: Status) => { if (!statusLinked(next, id)) onDrop?.(); };
    const remove = listen(strap, "status", next => {
      updated = true;
      live.current = next;
      drop(next);
      report(next);
    }, failed);
    void strap.getStatus().then(next => {
      if (!current || updated) return;
      live.current = next;
      drop(next);
      report(next);
    }, failed);
    const release = id && acquireStrap(strap, id, failed);
    return () => { current = false; live.current = { state: "idle" }; onDrop?.(); remove(); if (release) release(); };
  }, [config?.source, strap, id, onDrop]);
  return { strap, status, report, live };
}

export function useHeartRateSettings(config: Source) {
  const t = useT();
  const { strap, status, report } = useStrap(config);
  const [devices, setDevices] = useState<Strap[]>([]);
  const [healthStatus, setHealth] = useState<Status>({ state: "idle" });
  const source = config?.source;
  const health = heartRatePlugins().health;
  // A permission answer that lands after the source changed or the page closed
  // is stale: it must not overwrite fresher state or restart the health stream.
  const healthRequest = useRef(0);
  useEffect(() => () => { healthRequest.current += 1; }, [source, health]);
  useEffect(() => {
    if (source !== "health") return;
    let active = true;
    const unavailable = () => {
      if (active) setHealth({ state: "unavailable", message: msg("Live Apple Health readings are unavailable.") });
    };
    if (!health?.heartRateStatus) { unavailable(); return; }
    setHealth({ state: "connecting", message: msg("Checking Apple Health…") });
    void health.heartRateStatus().then(({ needsRequest }) => {
      if (active) setHealth(needsRequest
        ? { state: "idle", message: msg("Allow heart rate access for automatic set logging.") }
        : waitingForHealth);
    }, unavailable);
    return () => { active = false; };
  }, [source, health]);

  useEffect(() => {
    setDevices([]);
    if (!strap) return;
    const remove = listen(strap, "device", device => {
      setDevices(old => {
        const known = old.find(d => d.id === device.id);
        if (!known) return [...old, device];
        // A renamed strap updates in memory only; device names are never stored.
        return known.name === device.name ? old : old.map(d => d.id === device.id ? { ...d, name: device.name } : d);
      });
    }, () => report({ state: "error" }));
    return () => { remove(); void strap.stopScan().catch(() => {}); };
  }, [strap, report]);

  const commandFailed = () => report(old => ["denied", "unavailable", "error"].includes(old.state) ? old : { state: "error" });
  const watchStatus: Status = health?.startWatchHeartRate
    ? { state: "waiting", message: msg("Install Mike on your paired Apple Watch. Starting a workout opens Mike on your watch for live readings.") }
    : { state: "unavailable", message: msg("Apple Watch is unavailable.") };
  const active = source === "health" ? healthStatus : source === "watch" ? watchStatus : status;
  const rawMessage = active.state === "denied" ? strapMessages.denied : active.message || strapMessages[active.state];
  return {
    devices, state: active.state, name: active.name, canScan: !!strap,
    message: rawMessage ? t(rawMessage) : "",
    requestHealth() {
      if (!health) return;
      const request = ++healthRequest.current;
      setHealth({ state: "connecting", message: msg("Requesting access…") });
      void health.requestHeartRateAccess().then(() => {
        if (request !== healthRequest.current) return;
        // HealthKit deliberately doesn't reveal whether read access was granted.
        window.dispatchEvent(new Event(accessChanged));
        setHealth(waitingForHealth);
      }, () => {
        if (request !== healthRequest.current) return;
        setHealth({ state: "error", message: msg("Couldn’t request access. Check Apple Health settings.") });
      });
    },
    scan() {
      setDevices([]);
      void strap?.scan().catch(commandFailed);
    },
    stopScan() { void strap?.stopScan().catch(commandFailed); },
    reconnect(id: string) { void strap?.connect({ id }).catch(commandFailed); },
  };
}

/** Owned by the active draft, even while another screen covers the logger. */
export function useWorkoutHeartRate(config: Source, draft: Draft | undefined, setData: Dispatch<SetStateAction<Training>>) {
  const t = useT();
  const source = config?.source;
  const id = config?.strapId;
  const draftId = draft?.id;
  const latest = useRef(draft);
  const acceptAfter = useRef(0);
  const detector = useRef<ReturnType<typeof createHeartRateDetector>>();
  // A dropped or unrelated strap status invalidates the acceptance window and
  // breaks any effort in progress now, not at the next React commit.
  const onStrapDrop = useCallback(() => {
    acceptAfter.current = Date.now();
    detector.current?.cancelEffort();
  }, []);
  const { strap, status, live } = useStrap(config, onStrapDrop);
  const [message, setMessage] = useState("");
  const [access, refresh] = useState(0);
  const undo = useUndoToastOptional();
  const pending = useRef<{ before: Row; at: number }>();
  const notice = useRef<{ row: Row; handle: UndoToastHandle }>();
  useEffect(() => () => {
    notice.current?.handle.dismiss();
    notice.current = undefined;
    pending.current = undefined;
  }, [draftId]);
  const targetId = draft && source ? heartRateTarget(draft)?.row.id : undefined;
  useLayoutEffect(() => { latest.current = draft; }, [draft]);
  useLayoutEffect(() => {
    acceptAfter.current = Date.now();
    detector.current?.cancelEffort();
  }, [source, id, targetId, draft?.timer?.endAt, status.state, status.id]);

  // Only announce a committed change. A manual check or discard may have won the race.
  useEffect(() => {
    const previous = notice.current;
    if (previous && !draft?.lifts.some(l => l.rows.some(r => r.id === previous.row.id && r.done === previous.row.done))) {
      previous.handle.dismiss();
      notice.current = undefined;
    }
    const event = pending.current;
    if (!event || !draft) return;
    pending.current = undefined;
    const lift = draft.lifts.find(l => l.rows.some(r => r.id === event.before.id));
    const row = lift?.rows.find(r => r.id === event.before.id);
    if (!lift || !row?.autoLogged || row.done !== new Date(event.at).toISOString()) return;
    haptic("success");
    const handle = undo?.showUndoToast({
      variant: "train", message: t("Set {number} auto-logged", { number: lift.rows.indexOf(row) + 1 }),
      durationMs: 8000,
      onUndo: () => setData(old => undoDetectedSet(old, draft.id, event.before, row)),
    });
    if (handle) notice.current = { row, handle };
  }, [draftId, draft?.lifts, setData, undo, t]);

  useEffect(() => {
    if (source !== "health") return;
    const restart = () => refresh(version => version + 1);
    window.addEventListener(accessChanged, restart);
    return () => window.removeEventListener(accessChanged, restart);
  }, [source]);

  useEffect(() => {
    setMessage("");
    if (!source || !draftId) return;
    const mock = import.meta.env.DEV && source === "health" && new URLSearchParams(location.search).get("mockHeartRate") === "1";
    const health = source !== "strap" ? heartRatePlugins().health : undefined;
    const plugin = health ?? strap;
    if (!mock && (!plugin || (source === "strap" && !id) || (source === "watch" && !health?.startWatchHeartRate))) {
      setMessage(source === "strap" ? msg("Pair a strap in Train settings") : source === "watch" ? msg("Apple Watch unavailable") : msg("Apple Health unavailable"));
      return;
    }
    let active = true;
    let lost: ReturnType<typeof setTimeout>;
    let lastTime = -Infinity;
    let seed: number | undefined;
    detector.current = undefined;
    if (!mock && source === "health") void health?.latestRestingHeartRate?.().then(({ restingBpm }) => {
      if (active) seed = restingBpm;
    }).catch(() => { /* A live baseline works without a seed. */ });
    const waiting = () => setMessage(source === "watch" ? msg("Waiting for Apple Watch") : msg("Waiting for heart rate"));
    waiting();
    const failed = () => {
      clearTimeout(lost);
      if (!active) return;
      detector.current?.cancelEffort();
      setMessage(source === "watch" ? msg("Check Mike on Apple Watch") : msg("Heart rate unavailable"));
    };
    const sample = (reading: Reading) => {
      const d = latest.current;
      if (!reading || !d || d.id !== draftId) return;
      // Gate on the live status mirror, not committed React state: a drop and
      // the readings it invalidates can arrive in the same JS batch.
      if (source === "strap" && !statusLinked(live.current, id)) return;
      const { t, bpm } = reading;
      const now = Date.now();
      if (!Number.isFinite(t) || t <= lastTime || t < Math.max(d.start, acceptAfter.current) || t < now - 15_000 || t > now + 1000 ||
          !Number.isFinite(bpm) || bpm < 30 || bpm > 220) return;
      lastTime = t;
      clearTimeout(lost);
      lost = setTimeout(waiting, 15_000);
      setMessage(msg("Heart rate live"));
      detector.current ??= createHeartRateDetector({ restingBpm: seed, maxGapMs: 12_000 });
      const target = heartRateTarget(d);
      // Keep learning the baseline even before the first exercise is chosen.
      const restUntil = target ? d.timer?.endAt : t + 1;
      const completed = detector.current.push(reading, restUntil);
      if (!completed || !target || (d.timer?.endAt ?? 0) > now) return;
      pending.current = { before: target.row, at: now };
      setData(old => {
        const current = old.settings.heartRate;
        if (current?.source !== source || current.strapId !== id) return old;
        return logDetectedSet(old, draftId, target.row.id, now);
      });
    };
    if (mock) {
      const timers: ReturnType<typeof setTimeout>[] = [];
      void import("../../lib/train/heartRateMock").then(({ mockHeartRate }) => {
        if (!active) return;
        const start = Date.now();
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
    if (source === "watch") void health?.startWatchHeartRate?.().catch(failed);
    else if (health) void health.startHeartRate().catch(failed);
    return () => {
      active = false;
      clearTimeout(lost);
      remove();
      removeError?.();
      if (health) void health.stopHeartRate().catch(() => {});
    };
  }, [source, id, draftId, strap, access, setData]);

  const raw = source === "strap" && id && status.state !== "connected" ? strapMessages[status.state] : message;
  return raw ? t(raw) : "";
}
