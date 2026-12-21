import { useState } from "react";
import { DEFAULT_INCREMENTS } from "../../lib/coach/rules";
import type { CoachSettings } from "../../lib/coach/types";
import { buildWorkoutExport } from "../../lib/dataExport";
import { haptic } from "../../lib/haptics";
import { coachEnabled } from "../../lib/mikeFeatures";
import { requestNotificationAccess } from "../../lib/nativeNotifications";
import { exportTextFile } from "../../lib/nativeShare";
import type { WeightUnit } from "../../lib/train/types";
import { deviceDefaultUnit, unitLabel } from "../../lib/train/units";
import { equipment as equipmentOptions } from "../../lib/train/workout";
import { InlineReveal } from "../motion/InlineReveal";
import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import { Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import { useHeartRateSettings } from "./useHeartRate";
import "./detail.css";
import "./heartRate.css";

const INCREMENT_ROWS: { key: keyof CoachSettings["increments"]; label: string }[] = [
  { key: "barbellUpper", label: "Upper body barbell" },
  { key: "barbellLower", label: "Lower body barbell" },
  { key: "dumbbell", label: "Dumbbell" },
  { key: "machine", label: "Machine" },
];

function prettify(value: string): string {
  const words = value.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function SwitchRow({ label, checked, onToggle }: { label: string; checked: boolean; onToggle: () => void }) {
  return <button type="button" className="tr-tset-switchrow" role="switch" aria-checked={checked}
    onClick={() => { haptic("selection"); onToggle(); }}>
    <span>{label}</span>
    <span className="tr-tset-switch" aria-hidden="true"><span className="tr-tset-thumb" /></span>
  </button>;
}

export function TrainSettingsPage() {
  const { data, setData, premium } = useTraining();
  const nav = useTrainNav();
  const [msg, setMsg] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const s = data.settings;
  // PM-39: heart-rate source (Apple Watch, Apple Health or a Bluetooth strap). Undefined is off.
  const hr = useHeartRateSettings(s.heartRate);

  function patch(next: Partial<CoachSettings>) {
    setData(old => ({ ...old, settings: { ...old.settings, ...next } }));
  }

  const hrSource = s.heartRate?.source;
  function selectSource(source: "health" | "watch" | "strap") {
    if (hrSource === source) return;
    haptic("selection");
    patch({ heartRate: { source } });
  }
  function connectStrap(id: string) {
    haptic("selection");
    if (id === s.heartRate?.strapId) hr.reconnect(id);
    else patch({ heartRate: { source: "strap", strapId: id } });
  }

  function changeUnit(unit: WeightUnit) {
    if (unit === s.unit) return;
    haptic("selection");
    // Only settings change: stored sessions and any live draft keep their logged units.
    setData(old => ({
      ...old,
      settings: { ...old.settings, unit, increments: { ...DEFAULT_INCREMENTS[unit] } },
    }));
  }

  async function download(csv: boolean) {
    haptic("light");
    try {
      await exportTextFile("Mike-workouts." + (csv ? "csv" : "json"), csv ? "text/csv" : "application/json", buildWorkoutExport(data, csv));
      setMsg(csv ? "Spreadsheet ready." : "JSON file ready.");
    } catch {
      setMsg("Export canceled. You can try again.");
    }
  }

  async function allowAlerts() {
    const result = await requestNotificationAccess();
    setMsg(result.status === "authorized" ? "Rest alerts are on." : "Allow notifications in Settings for rest alerts.");
  }

  return <div className="tr tr-page tr-detail-page tr-tset-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> Train
    </button>
    <header className="tr-detail-head">
      <h1>Train settings</h1>
      <p className="tr-detail-sub">Units, timers and workout data.</p>
    </header>
    <div className="tr-scroll">
      <section className="tr-card tr-tset-card" aria-label="Weight unit">
        <div className="tr-tset-cardhead">
          <h2>Weight unit</h2>
          <span className="tr-tset-region">Region default: {unitLabel(deviceDefaultUnit())}</span>
        </div>
        <div className="tr-tset-seg" role="group" aria-label="Weight unit">
          <span className="tr-tset-seg-thumb" aria-hidden="true" data-kg={s.unit === "kg" ? "true" : "false"} />
          <button type="button" aria-pressed={s.unit === "lb"} onClick={() => changeUnit("lb")}>lbs</button>
          <button type="button" aria-pressed={s.unit === "kg"} onClick={() => changeUnit("kg")}>kg</button>
        </div>
        <p className="tr-tset-copy">Defaults to lbs in the US, Liberia and Myanmar, and kg everywhere else, from your iPhone region with no location permission.</p>
        <p className="tr-tset-copy-muted">Past sets stay in the unit you logged them in and convert for display.</p>
      </section>

      <section className="tr-card tr-tset-card" aria-label="Rest timer">
        <SwitchRow label="Rest timer sound" checked={s.restTimerSound}
          onToggle={() => patch({ restTimerSound: !s.restTimerSound })} />
        <button type="button" className="tr-tset-row tr-tset-row-divided" onClick={allowAlerts}>
          <span>Allow rest alerts</span>
          <Icon name="chevronRight" size={20} />
        </button>
      </section>

      <section className="tr-card tr-tset-card" aria-label="Heart rate">
        <SwitchRow label="Detect sets from heart rate" checked={!!s.heartRate}
          onToggle={() => patch({ heartRate: s.heartRate ? undefined : { source: "health" } })} />
        <p className="tr-tset-copy-muted">During a Mike workout, tap the heart to choose an exercise. With live readings, Mike can mark a set when your heart rate rises and recovers. Check your reps and weight. Workouts synced later can’t trigger sets.</p>
        <InlineReveal>{s.heartRate && <div className="tr-hr-fold">
          <div className="tr-tset-rule" role="separator" />
          <div role="radiogroup" aria-label="Heart rate source">
            <button type="button" role="radio" aria-checked={hrSource === "watch"} className="tr-tset-row tr-hr-src" onClick={() => selectSource("watch")}>
              <span>Apple Watch</span>
              <Icon name={hrSource === "watch" ? "check" : "chevronRight"} size={20} />
            </button>
            <button type="button" role="radio" aria-checked={hrSource === "health"} className="tr-tset-row tr-hr-src tr-tset-row-divided" onClick={() => selectSource("health")}>
              <span>Apple Health</span>
              <Icon name={hrSource === "health" ? "check" : "chevronRight"} size={20} />
            </button>
            <button type="button" role="radio" aria-checked={hrSource === "strap"} className="tr-tset-row tr-hr-src tr-tset-row-divided" onClick={() => selectSource("strap")}>
              <span>Bluetooth strap</span>
              <Icon name={hrSource === "strap" ? "check" : "chevronRight"} size={20} />
            </button>
          </div>
          {hrSource === "health" && (hr.state === "idle" || hr.state === "error") &&
            <button type="button" className="tr-tset-row tr-hr-connect tr-tset-row-divided" onClick={() => { haptic("light"); hr.requestHealth(); }}>
              <span>Connect Apple Health</span>
              <Icon name="heart" size={20} />
            </button>}
          {hrSource === "strap" && <>
            {(hr.state === "connected" || hr.state === "connecting") &&
              <div className="tr-tset-row tr-hr-device-row tr-tset-row-divided">
                <span>{hr.name || hr.devices.find(x => x.id === s.heartRate?.strapId)?.name || "Heart rate strap"}<small>{hr.state === "connecting" ? "Connecting…" : "Connected"}</small></span>
                <button type="button" className="tr-hr-disconnect" onClick={() => { haptic("light"); patch({ heartRate: { source: "strap" } }); }}>{hr.state === "connecting" ? "Cancel" : "Disconnect"}</button>
              </div>}
            {(hr.state === "idle" || hr.state === "disconnected" || hr.state === "error" || hr.state === "scanning" || (hr.state === "unavailable" && hr.canScan)) && <>
              {hr.devices.length > 0 && <div className="tr-hr-devices">
                {hr.devices.map(dev => <button key={dev.id} type="button" className="tr-hr-device"
                  onClick={() => connectStrap(dev.id)}>
                  <Icon name="rhythm" size={16} />
                  <span>{dev.name}</span>
                  <span className="tr-hr-device-cta">Connect</span>
                </button>)}
              </div>}
              <button type="button" className="tr-tset-row tr-hr-connect tr-tset-row-divided"
                onClick={() => { haptic("light"); if (hr.state === "scanning") hr.stopScan(); else hr.scan(); }}>
                <span>{hr.state === "scanning" ? "Stop scanning" : "Scan for straps"}</span>
                <Icon name="scan" size={20} />
              </button>
            </>}
          </>}
          {hr.message && (hrSource === "health" || (hr.state !== "connected" && hr.state !== "connecting")) ? <small className="tr-tset-msg tr-hr-msg" data-error={hr.state === "denied" || hr.state === "error" ? "true" : "false"} role="status">{hr.message}</small> : null}
        </div>}</InlineReveal>
      </section>

      <section className="tr-card tr-tset-card" aria-label="Export and acknowledgements">
        <button type="button" className="tr-tset-row" onClick={() => { haptic("medium"); setExportOpen(true); }}>
          <span>Export your workouts<small>JSON or spreadsheet</small></span>
          <Icon name="chevronRight" size={20} />
        </button>
        <button type="button" className="tr-tset-row tr-tset-row-divided" onClick={() => nav.push({ name: "acknowledgements" })}>
          <span>Acknowledgements<small>Open Exercises Dataset (CC BY 4.0)</small></span>
          <Icon name="chevronRight" size={20} />
        </button>
        {msg ? <small className="tr-tset-msg" role="status">{msg}</small> : null}
      </section>

      <section className="tr-card tr-tset-card" aria-label="Equipment and increments">
        <h2>Equipment and increments</h2>
        {coachEnabled() && premium ? <>
          <SwitchRow label="Coach targets and suggestions" checked={s.enabled}
            onToggle={() => patch({ enabled: !s.enabled })} />
          <div className="tr-tset-rule" role="separator" />
        </> : null}
        <h3>Equipment for swaps</h3>
        {equipmentOptions.map(g => <SwitchRow key={g} label={prettify(g)} checked={s.equipment.includes(g)}
          onToggle={() => patch({ equipment: s.equipment.includes(g) ? s.equipment.filter(a => a !== g) : [...s.equipment, g] })} />)}
        <div className="tr-tset-rule" role="separator" />
        <h3>Increments</h3>
        <p className="tr-tset-copy-muted">Smallest jumps at your gym, in {unitLabel(s.unit)}.</p>
        {INCREMENT_ROWS.map(row => <label className="tr-tset-inc" key={row.key + s.unit}>{row.label}
          <input inputMode="decimal" aria-label={row.label} defaultValue={s.increments[row.key]} onBlur={e => {
            const value = Number(e.target.value.replace(",", "."));
            if (value >= 0.1 && value <= 100) {
              if (value !== s.increments[row.key]) { haptic("selection"); patch({ increments: { ...s.increments, [row.key]: value } }); }
            } else {
              e.target.value = String(s.increments[row.key]);
            }
          }} />
        </label>)}
      </section>
    </div>

    <Sheet open={exportOpen} close={() => setExportOpen(false)} label="Export your workouts">
      <h2>Export your workouts</h2>
      <p>JSON or spreadsheet</p>
      <div className="tr-pair">
        <button type="button" className="tr-secondary" onClick={() => download(true)}>Spreadsheet</button>
        <button type="button" className="tr-secondary" onClick={() => download(false)}>JSON file</button>
      </div>
      {msg ? <small role="status">{msg}</small> : null}
    </Sheet>
  </div>;
}
