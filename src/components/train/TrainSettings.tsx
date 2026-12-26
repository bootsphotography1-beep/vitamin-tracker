import { formatNumber, msg, useT } from "../../i18n";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { CoachSettings } from "../../lib/coach/types";
import { buildWorkoutExport } from "../../lib/dataExport";
import { createHapticTicker, haptic } from "../../lib/haptics";
import { coachEnabled } from "../../lib/mikeFeatures";
import { openNotificationSettings, requestNotificationAccess } from "../../lib/nativeNotifications";
import { exportTextFile } from "../../lib/nativeShare";
import type { Equipment, WeightUnit } from "../../lib/train/types";
import { deviceDefaultUnit, unitLabel } from "../../lib/train/units";
import { trainingInUnit } from "./unitSwitchModel";
import { previewRestTone, restVolume } from "../../lib/train/restSound";
import { REST_TONES, restTone, type RestToneId } from "../../lib/train/restTones";
import { equipment as equipmentOptions } from "../../lib/train/workout";
import { InlineReveal } from "../motion/InlineReveal";
import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import { Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import { useHeartRateSettings } from "./useHeartRate";
import { WearableConnect } from "./WearableConnect";
import "./detail.css";
import "./heartRate.css";

const INCREMENT_ROWS: { key: keyof CoachSettings["increments"]; label: string }[] = [
  { key: "barbellUpper", label: msg("Upper body barbell") },
  { key: "barbellLower", label: msg("Lower body barbell") },
  { key: "dumbbell", label: msg("Dumbbell") },
  { key: "machine", label: msg("Machine") },
];

const EQUIPMENT_LABELS: Record<Equipment, string> = {
  barbell: msg("Barbell"),
  dumbbell: msg("Dumbbell"),
  kettlebell: msg("Kettlebell"),
  cable: msg("Cable"),
  machine: msg("Machine"),
  "smith-machine": msg("Smith machine"),
  "ez-bar": msg("Ez bar"),
  "trap-bar": msg("Trap bar"),
  bench: msg("Bench"),
  "pull-up-bar": msg("Pull up bar"),
  band: msg("Band"),
  bodyweight: msg("Bodyweight"),
};

function SwitchRow({ label, checked, onToggle, disabled }: { label: string; checked: boolean; onToggle: () => void; disabled?: boolean }) {
  return <button type="button" className="tr-tset-switchrow" role="switch" aria-checked={checked} disabled={disabled}
    onClick={() => { haptic("selection"); onToggle(); }}>
    <span>{label}</span>
    <span className="tr-tset-switch" aria-hidden="true"><span className="tr-tset-thumb" /></span>
  </button>;
}

/** A press on the track glides the thumb there; keep in step with .tr-volume in detail.css. */
const VOLUME_GLIDE_MS = 260;

/** How loud the rest timer is while Mike is open. The native range under the drawn track keeps the
 *  finger, keyboard and VoiceOver behaviour; letting go saves the volume and plays the sound at it. */
function RestVolume({ value, onSet }: { value: number; onSet: (volume: number) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [tracking, setTracking] = useState(false);
  const press = useRef({ down: false, glideUntil: 0 });
  const ticker = useRef(createHapticTicker());
  const volume = draft ?? value;
  const shown = formatNumber(volume / 100, { style: "percent" });
  const commit = useRef(onSet);
  commit.current = onSet;

  // React's onChange is the browser's `input`. The browser's own `change` comes once, on release or per key.
  useEffect(() => {
    const el = input.current!;
    const settle = () => {
      press.current.down = false;
      setTracking(false);
      setDraft(null);
      commit.current(Number(el.value));
    };
    el.addEventListener("change", settle);
    return () => el.removeEventListener("change", settle);
  }, []);

  function move(next: number) {
    const now = performance.now();
    // Far from the thumb is a press on the track. After its glide the thumb stays under the finger.
    if (press.current.down && !tracking && !press.current.glideUntil) press.current.glideUntil = Math.abs(next - volume) > 4 ? now + VOLUME_GLIDE_MS : now;
    if (press.current.down && now >= press.current.glideUntil) setTracking(true);
    const end = next === 0 || next === 100;
    if (next !== volume && (end || Math.floor(next / 10) !== Math.floor(volume / 10))) ticker.current.tick(end ? "light" : "selection");
    setDraft(next);
  }

  return <div className="tr-volume" style={{ "--volume": volume / 100 } as CSSProperties} data-tracking={tracking}>
    <div className="tr-volume-head"><span aria-hidden="true">{t.ctx("sound", "Volume")}</span><output aria-hidden="true">{shown}</output></div>
    <div className="tr-volume-slider">
      <span className="tr-volume-track" aria-hidden="true"><span /></span>
      <input ref={input} type="range" min={0} max={100} step={1} value={volume} aria-label={t("Rest timer volume")} aria-valuetext={shown}
        onPointerDown={() => { press.current = { down: true, glideUntil: 0 }; ticker.current.reset(); }}
        onPointerUp={() => { press.current.down = false; setTracking(false); }}
        onChange={e => move(Number(e.target.value))} />
      <span className="tr-volume-carrier" aria-hidden="true"><span className="tr-volume-thumb" /></span>
    </div>
    <p className="tr-tset-copy-muted">{t("In the background, alerts follow your iPhone’s ringer volume.")}</p>
  </div>;
}

/** The sound a rest ends with: tap one to hear it and keep it. */
function RestTonePicker({ value, volume, onPick }: { value: RestToneId | undefined; volume: number; onPick: (tone: RestToneId) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const chosen = restTone(value);
  return <>
    <button type="button" className="tr-tset-row tr-tset-row-divided tr-tone-toggle" aria-expanded={open}
      onClick={() => { haptic("selection"); setOpen(!open); }}>
      <span>{t("Sound")}</span>
      <span className="tr-tone-value" key={chosen.id}>{t(chosen.label)}</span>
      <Icon name="chevronDown" size={20} />
    </button>
    <InlineReveal>{open && <div>
      <p className="tr-tset-copy-muted">{t("Tap a sound to hear it.")}</p>
      <div role="radiogroup" aria-label={t("Rest timer sound")}>
        {REST_TONES.map(tone => <button key={tone.id} type="button" role="radio" aria-checked={tone.id === chosen.id} className="tr-tset-row tr-tone"
          onClick={() => { haptic("selection"); previewRestTone(tone.id, volume); if (tone.id !== chosen.id) onPick(tone.id); }}>
          <span>{t(tone.label)}</span>
          <Icon name="check" size={20} />
        </button>)}
      </div>
    </div>}</InlineReveal>
  </>;
}

/** Opt-in: a copy of the workouts in the person's account (lib/train/workoutSync.ts). For every signed-in account, not only Premium. */
function AccountCopyCard() {
  const t = useT();
  const { sync } = useTraining();
  const status = sync.phase === "unavailable" ? msg("This isn’t available yet. Nothing was sent to your account.")
    : sync.failed === "on" ? msg("Couldn’t turn this on. Check your connection and try again.")
    : sync.failed === "off" ? msg("Couldn’t delete the copy in your account. Check your connection and try again.")
    : !sync.on ? null
    : sync.phase === "synced" ? msg("Your workouts are saved to your account.")
    : sync.phase === "waiting" ? msg("Couldn’t save just now. Mike will try again.")
    : msg("Saving your workouts…");
  return <section className="tr-card tr-tset-card" aria-label={t("Workouts in your account")}>
    <SwitchRow label={t("Save workouts to your account")} checked={sync.on} disabled={!sync.available || sync.busy}
      onToggle={() => void (sync.on ? sync.turnOff() : sync.turnOn())} />
    <p className="tr-tset-copy-muted">{t("Saves your sets, notes, plans and custom exercises to your Mike account for your other devices. An AI agent you connect can read them if you allow it to read workouts. Apple Health workouts aren’t included.")}</p>
    <p className="tr-tset-copy-muted">{sync.available ? t("Turning this off deletes the copy in your account. Your workouts stay in Mike.") : t("Sign in to your Mike account to use this.")}</p>
    {status ? <small className="tr-tset-msg" role="status">{t(status)}</small> : null}
  </section>;
}

export function TrainSettingsPage() {
  const t = useT();
  const { data, setData, premium } = useTraining();
  const nav = useTrainNav();
  const [notice, setNotice] = useState("");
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

  function changeUnit(unit: WeightUnit) {
    if (unit === s.unit) return;
    haptic("selection");
    // Stored sessions keep their logged units; a workout in progress follows.
    setData(old => trainingInUnit(old, unit));
  }

  async function download(csv: boolean) {
    haptic("light");
    try {
      await exportTextFile("Mike-workouts." + (csv ? "csv" : "json"), csv ? "text/csv" : "application/json", buildWorkoutExport(data, csv));
      setNotice(csv ? msg("Spreadsheet ready.") : msg("JSON file ready."));
    } catch {
      setNotice(msg("Export canceled. You can try again."));
    }
  }

  async function allowAlerts() {
    const result = await requestNotificationAccess();
    const enabled = result.status === "authorized" && (!s.restTimerSound || result.soundEnabled !== false);
    setNotice(enabled ? msg("Rest alerts are on.") : msg("Allow notifications in Settings for rest alerts."));
    if (result.supported && !enabled) await openNotificationSettings();
  }

  return <div className="tr tr-page tr-detail-page tr-tset-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> {t("Train")}
    </button>
    <header className="tr-detail-head">
      <h1>{t("Train settings")}</h1>
      <p className="tr-detail-sub">{t("Units, timers and workout data.")}</p>
    </header>
    <div className="tr-scroll">
      <section className="tr-card tr-tset-card" aria-label={t("Weight unit")}>
        <div className="tr-tset-cardhead">
          <h2>{t("Weight unit")}</h2>
          <span className="tr-tset-region">{t("Region default: {unit}", { unit: unitLabel(deviceDefaultUnit()) })}</span>
        </div>
        <div className="tr-tset-seg" role="group" aria-label={t("Weight unit")}>
          <span className="tr-tset-seg-thumb" aria-hidden="true" data-kg={s.unit === "kg" ? "true" : "false"} />
          <button type="button" aria-pressed={s.unit === "lb"} onClick={() => changeUnit("lb")}>lbs</button>
          <button type="button" aria-pressed={s.unit === "kg"} onClick={() => changeUnit("kg")}>kg</button>
        </div>
        <p className="tr-tset-copy">{t("Defaults to lbs in the US, Liberia and Myanmar, and kg everywhere else, from your iPhone region with no location permission.")}</p>
        <p className="tr-tset-copy-muted">{t("Past sets stay in the unit you logged them in and convert for display.")}</p>
      </section>

      <section className="tr-card tr-tset-card" aria-label={t("Rest timer")}>
        <SwitchRow label={t("Rest timer sound")} checked={s.restTimerSound}
          onToggle={() => patch({ restTimerSound: !s.restTimerSound })} />
        <div className="tr-tones"><InlineReveal>{s.restTimerSound && <div>
          <RestVolume value={restVolume(s.restTimerVolume)}
            onSet={restTimerVolume => { patch({ restTimerVolume }); previewRestTone(restTone(s.restTimerTone).id, restTimerVolume); }} />
          <RestTonePicker value={s.restTimerTone} volume={restVolume(s.restTimerVolume)} onPick={restTimerTone => patch({ restTimerTone })} />
        </div>}</InlineReveal></div>
        <button type="button" className="tr-tset-row tr-tset-row-divided" onClick={allowAlerts}>
          <span>{t("Allow rest alerts")}</span>
          <Icon name="chevronRight" size={20} />
        </button>
      </section>

      <section className="tr-card tr-tset-card" aria-label={t("Heart rate")}>
        <SwitchRow label={t("Detect sets from heart rate")} checked={!!s.heartRate}
          onToggle={() => patch({ heartRate: s.heartRate ? undefined : { source: "health" } })} />
        <p className="tr-tset-copy-muted">{t("During a Mike workout, tap the heart to choose an exercise. With live readings, Mike can mark a set when your heart rate rises and recovers. Check your reps and weight. Workouts synced later can’t trigger sets.")}</p>
        <InlineReveal>{s.heartRate && <div className="tr-hr-fold">
          <div className="tr-tset-rule" role="separator" />
          <div role="radiogroup" aria-label={t("Heart rate source")}>
            <button type="button" role="radio" aria-checked={hrSource === "watch"} className="tr-tset-row tr-hr-src" onClick={() => selectSource("watch")}>
              <span>Apple Watch</span>
              <Icon name={hrSource === "watch" ? "check" : "chevronRight"} size={20} />
            </button>
            <button type="button" role="radio" aria-checked={hrSource === "health"} className="tr-tset-row tr-hr-src tr-tset-row-divided" onClick={() => selectSource("health")}>
              <span>Apple Health</span>
              <Icon name={hrSource === "health" ? "check" : "chevronRight"} size={20} />
            </button>
            <button type="button" role="radio" aria-checked={hrSource === "strap"} className="tr-tset-row tr-hr-src tr-tset-row-divided" onClick={() => selectSource("strap")}>
              <span>{t("Bluetooth wearable")}</span>
              <Icon name={hrSource === "strap" ? "check" : "chevronRight"} size={20} />
            </button>
          </div>
          {hrSource === "health" && (hr.state === "idle" || hr.state === "error") &&
            <button type="button" className="tr-tset-row tr-hr-connect tr-tset-row-divided" onClick={() => { haptic("light"); hr.requestHealth(); }}>
              <span>{t("Connect Apple Health")}</span>
              <Icon name="heart" size={20} />
            </button>}
          {hrSource === "strap" ? <WearableConnect settings/> : hr.message && <small className="tr-tset-msg tr-hr-msg" data-error={hr.state === "denied" || hr.state === "error" ? "true" : "false"} role="status">{hr.message}</small>}
        </div>}</InlineReveal>
      </section>

      <AccountCopyCard />

      <section className="tr-card tr-tset-card" aria-label={t("Export and acknowledgements")}>
        <button type="button" className="tr-tset-row" onClick={() => { haptic("medium"); setExportOpen(true); }}>
          <span>{t("Export your workouts")}<small>{t("JSON or spreadsheet")}</small></span>
          <Icon name="chevronRight" size={20} />
        </button>
        <button type="button" className="tr-tset-row tr-tset-row-divided" onClick={() => { haptic("selection"); nav.push({ name: "import" }); }}>
          <span>{t("Import workouts")}<small>{t("From Strong, Hevy or FitNotes")}</small></span>
          <Icon name="chevronRight" size={20} />
        </button>
        <button type="button" className="tr-tset-row tr-tset-row-divided" onClick={() => nav.push({ name: "acknowledgements" })}>
          <span>{t("Acknowledgements")}<small>Open Exercises Dataset (CC BY 4.0)</small></span>
          <Icon name="chevronRight" size={20} />
        </button>
        {notice ? <small className="tr-tset-msg" role="status">{t(notice)}</small> : null}
      </section>

      <section className="tr-card tr-tset-card" aria-label={t("Equipment and increments")}>
        <h2>{t("Equipment and increments")}</h2>
        {coachEnabled() && premium ? <>
          <SwitchRow label={t("Coach targets and suggestions")} checked={s.enabled}
            onToggle={() => patch({ enabled: !s.enabled })} />
          <div className="tr-tset-rule" role="separator" />
        </> : null}
        <h3>{t("Equipment for swaps")}</h3>
        {equipmentOptions.map(g => <SwitchRow key={g} label={t(EQUIPMENT_LABELS[g])} checked={s.equipment.includes(g)}
          onToggle={() => patch({ equipment: s.equipment.includes(g) ? s.equipment.filter(a => a !== g) : [...s.equipment, g] })} />)}
        <div className="tr-tset-rule" role="separator" />
        <h3>{t("Increments")}</h3>
        <p className="tr-tset-copy-muted">{t("Smallest jumps at your gym, in {unit}.", { unit: unitLabel(s.unit) })}</p>
        {INCREMENT_ROWS.map(row => <label className="tr-tset-inc" key={row.key + s.unit}>{t(row.label)}
          <input inputMode="decimal" aria-label={t(row.label)} defaultValue={s.increments[row.key]} onBlur={e => {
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

    <Sheet open={exportOpen} close={() => setExportOpen(false)} label={t("Export your workouts")}>
      <h2>{t("Export your workouts")}</h2>
      <p>{t("JSON or spreadsheet")}</p>
      <div className="tr-pair">
        <button type="button" className="tr-secondary" onClick={() => download(true)}>{t("Spreadsheet")}</button>
        <button type="button" className="tr-secondary" onClick={() => download(false)}>{t("JSON file")}</button>
      </div>
      {notice ? <small role="status">{t(notice)}</small> : null}
    </Sheet>
  </div>;
}
