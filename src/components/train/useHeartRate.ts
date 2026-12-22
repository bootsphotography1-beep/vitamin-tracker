import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { msg, useT } from "../../i18n";
import type { CoachSettings } from "../../lib/coach/types";
import { createHeartRateDetector } from "../../lib/train/heartRateDetector";
import { acquireStrap, heartRatePlugins, listen, statusLinked, strapConnectionLost, type DetectedSet, type NativeWorkout, type Reading, type Status, type StrapPlugin } from "../../lib/train/heartRateStream";
import { useUndoToastOptional, type UndoToastHandle } from "../motion/UndoToast";
import { haptic } from "../../lib/haptics";
import { heartRateTarget, heartRateTargets, logDetectedSet, mergeDetectedSets, undoDetectedSet, type Draft, type Lift, type Row, type Training } from "../../lib/train/workout";

type Source = CoachSettings["heartRate"];
const accessChanged = "mike:heart-rate-access";
const waitingForHealth: Status = {
  state: "waiting",
  message: msg("Readings can be delayed. If none arrive during workouts, check Mike’s heart rate access in Health."),
};
const strapMessages: Record<Status["state"], string> = {
  idle: msg("Keep your wearable nearby."),
  scanning: msg("Looking for wearables…"),
  connecting: msg("Connecting to wearable…"),
  connected: msg("Wearable connected"),
  disconnected: msg("Wearable disconnected. Check the fit and reconnect."),
  denied: msg("Allow Bluetooth for Mike in Settings."),
  unavailable: msg("Bluetooth is unavailable. Check that it’s turned on."),
  error: msg("Couldn’t connect to the wearable. Try again."),
  waiting: msg("Waiting for heart rate"),
};

export function useStrap(config: Source, onDrop?: () => void, connect = true) {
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
      strapConnectionLost(next);
      drop(next);
      report(next);
    }, failed);
    void strap.getStatus().then(next => {
      if (!current || updated) return;
      live.current = next;
      drop(next);
      report(next);
    }, failed);
    const release = connect && id && acquireStrap(strap, id, failed);
    return () => { current = false; live.current = { state: "idle" }; onDrop?.(); remove(); if (release) release(); };
  }, [config?.source, strap, id, onDrop, connect]);
  return { strap, status, report, live };
}

export function useHeartRateSettings(config: Source) {
  const t = useT();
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

  const watchStatus: Status = health?.startWatchHeartRate
    ? { state: "waiting", message: msg("Install Mike on your paired Apple Watch. Starting a workout opens Mike on your watch for live readings.") }
    : { state: "unavailable", message: msg("Apple Watch is unavailable.") };
  const active = source === "watch" ? watchStatus : healthStatus;
  const rawMessage = active.state === "denied" ? strapMessages.denied : active.message || strapMessages[active.state];
  return {
    state: active.state,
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
  };
}

/** One submitted set waiting for the commit that verifies it, for the undo toast. */
interface PendingSet { before: Row; rowId: string; done: string }

/** Owned by the active draft, even while another screen covers the logger. */
export function useWorkoutHeartRate(
  config: Source,
  draft: Draft | undefined,
  setData: Dispatch<SetStateAction<Training>>,
  options?: { suspendedDraft?: boolean; restSound?: boolean },
) {
  const t = useT();
  const source = config?.source;
  const id = config?.strapId;
  const draftId = draft?.id;
  const suspendedDraft = options?.suspendedDraft ?? false;
  const restSound = options?.restSound ?? true;
  const latest = useRef(draft);
  const acceptAfter = useRef(0);
  const detector = useRef<ReturnType<typeof createHeartRateDetector>>();
  // A dropped or unrelated strap status invalidates the acceptance window and
  // breaks any effort in progress now, not at the next React commit.
  const [reading, setReading] = useState<Reading>();
  const [message, setMessage] = useState("");
  const onStrapDrop = useCallback(() => {
    setReading(undefined);
    setMessage(msg("Waiting for heart rate"));
    acceptAfter.current = Date.now();
    detector.current?.cancelEffort();
  }, []);
  const { strap, status, live } = useStrap(config, onStrapDrop);
  const [access, refresh] = useState(0);
  const undo = useUndoToastOptional();
  const pending = useRef<PendingSet[]>();
  const notice = useRef<{ rows: Row[]; handle: UndoToastHandle }>();
  useEffect(() => () => {
    notice.current?.handle.dismiss();
    notice.current = undefined;
    pending.current = undefined;
  }, [draftId]);
  const targetId = draft && source ? heartRateTarget(draft)?.row.id : undefined;
  useLayoutEffect(() => { latest.current = draft; }, [draft]);
  // Resets on source, target and status changes — but not on the rest timer:
  // a rest ending mid-effort must not cancel the effort the detector owns.
  useLayoutEffect(() => {
    acceptAfter.current = Date.now();
    detector.current?.cancelEffort();
  }, [source, id, targetId, status.state, status.id]);

  // Only announce a committed change. A manual check or discard may have won the race.
  useEffect(() => {
    const previous = notice.current;
    if (previous && !previous.rows.every(row => draft?.lifts.some(l => l.rows.some(r => r.id === row.id && r.done === row.done)))) {
      previous.handle.dismiss();
      notice.current = undefined;
    }
    const events = pending.current;
    if (!events?.length || !draft) return;
    pending.current = undefined;
    const landed: { before: Row; row: Row; lift: Lift }[] = [];
    for (const event of events) {
      const lift = draft.lifts.find(l => l.rows.some(r => r.id === event.rowId));
      const row = lift?.rows.find(r => r.id === event.rowId);
      if (!lift || !row?.autoLogged || row.done !== event.done) continue;
      landed.push({ before: event.before, row, lift });
    }
    if (!landed.length) return;
    haptic("success");
    const text = landed.length === 1
      ? t("Set {number} auto-logged", { number: landed[0].lift.rows.indexOf(landed[0].row) + 1 })
      : t("{count} sets auto-logged", { count: landed.length });
    const noticedDraftId = draft.id;
    const handle = undo?.showUndoToast({
      variant: "train", message: text, durationMs: 8000,
      onUndo: () => setData(old => {
        // Newest first; each row keeps the state it had before its set.
        let next = old;
        for (const entry of [...landed].reverse()) next = undoDetectedSet(next, noticedDraftId, entry.before, entry.row);
        return next;
      }),
    });
    if (handle) notice.current = { rows: landed.map(entry => entry.row), handle };
  }, [draftId, draft?.lifts, setData, undo, t]);

  useEffect(() => {
    if (source !== "health") return;
    const restart = () => refresh(version => version + 1);
    window.addEventListener(accessChanged, restart);
    return () => window.removeEventListener(accessChanged, restart);
  }, [source]);

  // ── Native path ────────────────────────────────────────────────────────
  // A strap bridge with setWorkout owns detection itself, in the foreground
  // and while the phone is locked; JS never runs its own detector for it.
  const nativeStrap = source === "strap" && !!id && typeof strap?.setWorkout === "function" ? strap : undefined;
  const snapshot: NativeWorkout | undefined = nativeStrap && draft && id ? {
    draftId: draft.id, strapId: id, start: draft.start,
    targets: heartRateTargets(draft),
    restEnd: draft.timer?.endAt ?? 0,
    restSound,
    merged: draft.mergedSets ?? [],
  } : undefined;
  const snapshotJson = snapshot ? JSON.stringify(snapshot) : undefined;
  // Async handlers (reads, visibility) read the latest render through this ref
  // instead of closing over a stale one.
  const nativeNow = useRef<{ plugin: StrapPlugin | undefined; snapshot: NativeWorkout | undefined }>(
    { plugin: undefined, snapshot: undefined });
  useLayoutEffect(() => {
    nativeNow.current = { plugin: nativeStrap, snapshot };
  });
  const armed = useRef<{ plugin: StrapPlugin; key: string }>();
  const sentJson = useRef<string>();
  const swept = useRef(false);

  // Re-send the armed snapshot on demand (page visible): native reads it as a
  // sign the workout is still in use.
  const sendSnapshot = useCallback(() => {
    const { plugin, snapshot: current } = nativeNow.current;
    if (!plugin?.setWorkout || !current) return;
    sentJson.current = JSON.stringify(current);
    armed.current = { plugin, key: current.draftId + "\n" + current.strapId };
    void plugin.setWorkout({ workout: current }).catch(() => {});
  }, []);

  // Arm the native detector whenever the snapshot content changes. When the
  // draft ends, is discarded or the source leaves this strap, disarm — unless
  // the provider is suspended over the stored draft, where the null would
  // erase sets logged while the phone was locked.
  useEffect(() => {
    const plugin = nativeStrap;
    const key = plugin && draftId && id ? draftId + "\n" + id : undefined;
    const previous = armed.current;
    if (previous && (!plugin || plugin !== previous.plugin || key !== previous.key) && !suspendedDraft) {
      armed.current = undefined;
      sentJson.current = undefined;
      void previous.plugin.setWorkout!({ workout: null }).catch(() => {});
    } else if (!previous && !plugin && !suspendedDraft && !swept.current) {
      // Native keeps its workout across a relaunch. If the draft it belonged to
      // is gone, let the strap go.
      void heartRatePlugins().strap?.setWorkout?.({ workout: null }).catch(() => {});
    }
    if (!suspendedDraft) swept.current = true;
    if (!plugin?.setWorkout || !snapshotJson || !key) return;
    if (sentJson.current === snapshotJson) return;
    sentJson.current = snapshotJson;
    armed.current = { plugin, key };
    void plugin.setWorkout({ workout: JSON.parse(snapshotJson) as NativeWorkout }).catch(() => {});
  }, [nativeStrap, draftId, id, snapshotJson, suspendedDraft]);

  // Read the sets the native detector logged — on mount, on setsChanged and
  // when the page becomes visible — and merge them. Overlapping reads apply in
  // issue order only: a superseded read, or one that outlives its draft, never
  // lands. On visible the merge runs first, then the snapshot is re-sent.
  const readSeq = useRef(0);
  useEffect(() => {
    const plugin = nativeStrap;
    if (!plugin) return;
    let active = true;
    const read = async (): Promise<void> => {
      if (!plugin.detectedSets) return;
      const draftIdAtRead = latest.current?.id;
      const seq = ++readSeq.current;
      let result: { sets: DetectedSet[]; endedRest: number };
      try {
        result = await plugin.detectedSets();
      } catch {
        return;
      }
      if (!active || seq !== readSeq.current) return;
      const d = latest.current;
      if (!d || d.id !== draftIdAtRead) return;
      // Stage the toast entries from the latest committed draft; the commit
      // check in the toast effect verifies each one actually landed.
      const already = new Set(d.mergedSets ?? []);
      const entries: PendingSet[] = [];
      for (const set of result.sets) {
        if (set.draftId !== d.id || already.has(set.id)) continue;
        const row = d.lifts.flatMap(l => l.rows).find(r => r.id === set.rowId);
        if (!row || row.done) continue;
        entries.push({ before: row, rowId: row.id, done: new Date(Math.max(set.at, d.start)).toISOString() });
      }
      if (entries.length) pending.current = entries;
      const now = Date.now();
      setData(old => old.draft?.id !== draftIdAtRead ? old : mergeDetectedSets(old, result.sets, result.endedRest, now));
    };
    void read();
    const remove = plugin.detectedSets ? listen(plugin, "setsChanged", () => { void read(); }, () => {}) : () => {};
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      void read().then(() => { if (active) sendSnapshot(); });
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      readSeq.current += 1;
      remove();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [nativeStrap, draftId, setData, sendSnapshot]);

  // Keep the screen awake while a workout with a heart-rate source is active.
  // The method is optional and lives on the strap plugin (it disables the idle
  // timer app-wide); rejections are decorative.
  useEffect(() => {
    const plugin = heartRatePlugins().strap;
    if (!plugin?.setKeepAwake || !draftId || !source) return;
    void plugin.setKeepAwake({ on: true }).catch(() => {});
    return () => { void plugin.setKeepAwake!({ on: false }).catch(() => {}); };
  }, [draftId, source]);

  // ── JS detector path (health, watch, or a strap bridge without setWorkout) ──
  useEffect(() => {
    setMessage("");
    setReading(undefined);
    if (!source || !draftId) return;
    const mock = import.meta.env.DEV && source === "health" && new URLSearchParams(location.search).get("mockHeartRate") === "1";
    const health = source !== "strap" ? heartRatePlugins().health : undefined;
    const plugin = health ?? strap;
    if (!mock && (!plugin || (source === "strap" && !id) || (source === "watch" && !health?.startWatchHeartRate))) {
      setMessage(source === "strap" ? msg("Connect a wearable in Train") : source === "watch" ? msg("Apple Watch unavailable") : msg("Apple Health unavailable"));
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
    const waiting = () => {
      setReading(undefined);
      setMessage(source === "watch" ? msg("Waiting for Apple Watch") : msg("Waiting for heart rate"));
    };
    waiting();
    const failed = () => {
      clearTimeout(lost);
      if (!active) return;
      detector.current?.cancelEffort();
      setReading(undefined);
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
      if (!Number.isFinite(t) || t <= lastTime || t < Math.max(d.start, acceptAfter.current) || t <= now - 15_000 || t > now + 1000 ||
          !Number.isFinite(bpm) || bpm < 30 || bpm > 220) return;
      lastTime = t;
      clearTimeout(lost);
      // Health may deliver an old sample now. Expire on sample time, even
      // after a background pause, and never persist readings in the draft.
      setReading(reading);
      lost = setTimeout(waiting, Math.min(15_000, t + 15_000 - now));
      setMessage(msg("Heart rate live"));
      // The native path only mirrors the live message; the strap's own
      // detector owns sets and rests, in the foreground and locked alike.
      if (source === "strap" && typeof strap?.setWorkout === "function") return;
      detector.current ??= createHeartRateDetector({ restingBpm: seed, maxGapMs: 12_000 });
      const target = heartRateTarget(d);
      // Keep learning the baseline even before the first exercise is chosen.
      const restUntil = target ? d.timer?.endAt : t + 1;
      const event = detector.current.push(reading, restUntil);
      if (!event) return;
      if (event.kind === "effort") {
        // A clear new effort during the running rest ends it — but only the
        // rest this effort was measured against.
        const ended = restUntil;
        setData(old => {
          const timer = old.draft?.timer;
          if (old.draft?.id !== draftId || !timer || timer.endAt !== ended) return old;
          return { ...old, draft: { ...old.draft, timer: undefined } };
        });
        return;
      }
      if (!target) return;
      pending.current = [{ before: target.row, rowId: target.row.id, done: new Date(Math.max(event.at, d.start)).toISOString() }];
      setData(old => {
        const current = old.settings.heartRate;
        if (current?.source !== source || current.strapId !== id) return old;
        return logDetectedSet(old, draftId, target.row.id, event.at, now);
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
    const resume = () => {
      if (document.visibilityState === "visible" && Date.now() - lastTime >= 15_000) waiting();
    };
    document.addEventListener("visibilitychange", resume);
    const remove = listen(plugin, "heartRate", sample, failed);
    const removeContact = strap && listen(strap, "contactLost", () => {
      clearTimeout(lost);
      onStrapDrop();
    }, () => {});
    const removeError = health && listen(health, "heartRateError", failed, failed);
    if (source === "watch") void health?.startWatchHeartRate?.().catch(failed);
    else if (health) void health.startHeartRate().catch(failed);
    return () => {
      active = false;
      clearTimeout(lost);
      document.removeEventListener("visibilitychange", resume);
      remove();
      removeContact?.();
      removeError?.();
      if (health) void health.stopHeartRate().catch(() => {});
    };
  }, [source, id, draftId, strap, access, setData, onStrapDrop]);

  const unlinked = source === "strap" && id && !statusLinked(status, id);
  const bpm = !unlinked && reading && Date.now() - reading.t < 15_000 ? Math.round(reading.bpm) : undefined;
  // A render can precede the expiry timer when resuming from the background.
  const raw = unlinked ? strapMessages[status.state === "connected" ? "disconnected" : status.state]
    : reading && bpm == null ? msg("Waiting for heart rate") : message;
  return { heartRateMessage: raw ? t(raw) : "", bpm };
}
