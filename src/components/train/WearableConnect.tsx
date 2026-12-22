import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { heartRatePlugins, listen, statusLinked, strapBrand, type Strap } from "../../lib/train/heartRateStream";
import { InlineReveal } from "../motion/InlineReveal";
import { RoutePreviewContext } from "../motion/RouteBlend";
import { Icon } from "../ui/Icon";
import { Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import { noReadings, useStrap } from "./useHeartRate";
import "./wearable.css";

function Bluetooth({ size = 20 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 6l13 12-6 4V2l6 4L5 18"/>
  </svg>;
}

/** The footer and Train settings use the same native scan and connection lease.
 * Browsing Train must never initiate pairing or replace the current HR source. */
export function WearableConnect({ settings = false }: { settings?: boolean }) {
  const t = useT();
  const { data, setData } = useTraining();
  const source = data.settings.heartRate;
  const saved = source?.source === "strap" ? source.strapId : undefined;
  const preview = useContext(RoutePreviewContext);
  const entry = useRef<HTMLButtonElement>(null);
  const [firstVisit] = useState(() => !data.settings.wearableIntroSeen && !saved);
  const rememberIntro = useCallback(() => {
    setData(old => old.settings.wearableIntroSeen ? old :
      { ...old, settings: { ...old.settings, wearableIntroSeen: true } });
  }, [setData]);
  // Keep the card stable while reading. A swipe preview or a visit that
  // never reaches the footer shouldn't dismiss the introduction.
  useEffect(() => {
    if (!firstVisit || preview || !entry.current || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(item => item.isIntersecting && item.intersectionRatio >= .75)) {
        rememberIntro();
        observer.disconnect();
      }
    }, { threshold: .75 });
    observer.observe(entry.current);
    return () => observer.disconnect();
  }, [firstVisit, preview, rememberIntro]);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, select] = useState<Strap>();
  const [devices, setDevices] = useState<Strap[]>([]);
  const [expired, setExpired] = useState(false);
  // A scale seen in the scan (e.g. a Fitbit Aria Air): noted, never listed.
  const [scale, setScale] = useState<string>();
  // The "Don't see yours?" helper: after ~8 s with nothing found, or at expiry.
  const [helper, setHelper] = useState(false);
  const id = selected?.id ?? saved;
  const { strap, status, report, silent } = useStrap(
    open || saved ? { source: "strap", strapId: id } : undefined, undefined, settings || attempt > 0,
  );
  const connected = !!id && statusLinked(status, id);
  const scanning = open && !id && !expired;
  const searching = scanning && status.state === "scanning";
  const name = status.name || selected?.name || t("Bluetooth wearable");

  useEffect(() => {
    if (!scanning || !strap) return;
    let active = true;
    const fail = () => { if (active) report({ state: "error" }); };
    const remove = listen(strap, "device", device => {
      // A scale (Fitbit Aria Air) is not a wearable: keep it out of the list
      // and show a one-line note instead.
      if (device.unsupported === "scale") {
        setScale(device.name);
        return;
      }
      setDevices(old => old.some(d => d.id === device.id)
        ? old.map(d => d.id === device.id ? device : d)
        : [...old, device]);
    }, fail);
    // Creating CoreBluetooth's manager here triggers the real iOS permission
    // prompt on first use. Wait for the native scanning event to animate.
    void strap.scan().catch(fail);
    return () => {
      active = false;
      remove();
      void strap.stopScan().catch(() => {});
    };
  }, [scanning, strap, attempt, report]);

  useEffect(() => {
    if (!searching) return;
    const timer = window.setTimeout(() => setExpired(true), 45_000);
    return () => window.clearTimeout(timer);
  }, [searching, attempt]);

  // Reveal the per-brand helper once the scan has found nothing for ~8 s, and
  // in the expired state. A device arriving hides it again.
  useEffect(() => {
    const nothing = devices.length === 0;
    if (expired && nothing) {
      setHelper(true);
      return;
    }
    if (searching && nothing) {
      const timer = window.setTimeout(() => setHelper(true), 8_000);
      return () => window.clearTimeout(timer);
    }
    setHelper(false);
  }, [expired, searching, devices.length, attempt]);

  useEffect(() => {
    if (!open || !selected || status.state !== "connected" || status.id !== selected.id || saved === selected.id) return;
    haptic("success");
    setData(old => ({ ...old, settings: { ...old.settings, heartRate: { source: "strap", strapId: selected.id } } }));
  }, [open, selected, saved, status, setData]);

  function begin() {
    haptic("light");
    rememberIntro();
    setOpen(true);
    setDevices([]);
    select(undefined);
    setExpired(false);
    setScale(undefined);
    setAttempt(n => n + 1);
  }
  function close() {
    setOpen(false);
    select(undefined);
    setDevices([]);
    setScale(undefined);
  }
  function disconnect() {
    haptic("light");
    close();
    setData(old => ({ ...old, settings: { ...old.settings, heartRate: settings ? { source: "strap" } : undefined } }));
  }

  if (!heartRatePlugins().strap) return settings ? <small className="tr-hr-msg">{t("Bluetooth wearables need the iPhone app.")}</small> : null;

  const blocked = status.state === "denied";
  const unavailable = status.state === "unavailable";
  const failed = status.state === "error" || (id && status.state === "disconnected");
  const showDevices = !id && !blocked && !unavailable && !failed && devices.length > 0;
  // A name-only match that fails to connect needs heart rate sharing turned on.
  const brand = selected ? strapBrand(selected.name) : undefined;
  const nameOnlyHint = !selected?.nameOnly ? undefined
    : brand === "whoop"
      ? t("Turn on HR Broadcast for your WHOOP in the WHOOP app (Device settings), then try again.")
      : brand === "fitbit"
        ? t("Turn on Share heart rate (Always visible) for your Fitbit Air in the Google Health app, then try again.")
        : t("This wearable didn’t advertise a heart rate service. Turn on heart rate sharing in its app, then try again.");
  // Linked but sending nothing: name the setting that turns readings on.
  const linkedBrand = strapBrand(name);
  const silentHint = linkedBrand === "whoop"
    ? t("Turn on HR Broadcast for your WHOOP in the WHOOP app (Device settings), then try again.")
    : linkedBrand === "fitbit"
      ? t("Turn on Share heart rate (Always visible) for your Fitbit Air in the Google Health app, then try again.")
      : t("Keep the wearable close and check that heart rate broadcasting is on.");
  const mute = connected && silent;
  const [title, detail] = mute ? [t(noReadings), silentHint]
    : connected
    ? [selected ? t("You’re connected") : name, selected
        ? t("{name} is ready. Choose an exercise during a Mike workout to detect sets. Check your reps and weight.", { name })
        : t("Choose an exercise during a Mike workout to detect sets. Check your reps and weight.")]
    : blocked ? [t("Allow Bluetooth"), t("Open iPhone Settings → Privacy & Security → Bluetooth and turn on access for Mike.")]
    : unavailable ? [t("Bluetooth unavailable"), t("Turn on Bluetooth in iPhone Settings, then try again.")]
    : failed ? [t("Connection interrupted"), nameOnlyHint ?? t("Keep the wearable close and check that heart rate broadcasting is on.")]
    : id ? [t("Connecting…"), t("Keep your wearable nearby while Mike connects to heart rate.")]
    : showDevices ? [t("Nearby wearables"), t("Choose the device broadcasting your heart rate.")]
    : expired ? [t("No wearables found"), t("Turn on heart rate broadcasting and try again. On WHOOP, look for HR Broadcast.")]
    : searching ? [t("Looking for wearables…"), t("Keep your wearable nearby and turn on heart rate broadcasting.")]
    : [t("Checking Bluetooth…"), t("Allow Bluetooth access on your iPhone to find nearby wearables.")];
  const intro = firstVisit && !attempt && !saved;
  const retry = !!(failed || unavailable || blocked || expired);
  const busy = !retry && !connected && (searching || !!id);
  const action = connected ? t("Done") : showDevices ? t("Scan again") : retry ? t("Try again") : saved ? t("Close") : id ? t("Cancel") : t("Cancel scan");
  function primary() {
    if (connected || (!showDevices && !retry)) return close();
    const target = selected?.id ?? saved;
    if (target && strap) {
      report({ state: "connecting", id: target });
      void strap.connect({ id: target }).catch(() => report(prev => prev.state === "connecting" ? { state: "error" } : prev));
    } else begin();
  }

  return <>
    {settings ? <>
      <button type="button" className="tr-tset-row tr-hr-connect tr-tset-row-divided" onClick={begin}>
        <span>{saved ? name : t("Scan for wearables")}{saved && <small>{mute ? t(noReadings) : connected ? t("Connected") : t("Manage wearable")}</small>}</span>
        <Bluetooth/>
      </button>
      {saved && (retry || mute) && <small className="tr-tset-msg tr-hr-msg" role="status">{title}. {detail}</small>}
    </> : <button ref={entry} type="button" className={"tr-wear-entry " + (intro ? "tr-card tr-wear-intro" : "tr-wear-quiet")}
      aria-haspopup="dialog" aria-expanded={open} onClick={begin}>
      <strong key={intro ? "intro" : "compact"}>{intro ? <>
        <svg width="21" height="21" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="M20.5 5.6A5.6 5.6 0 0 0 12 6.3a5.6 5.6 0 0 0-8.5-.7C-1 11 6 17.4 12 21c6-3.6 13-10 8.5-15.4ZM3 12h5l2-3 3.5 6 2-3h5"/>
        </svg>{t("Using another wearable?")}
      </> : saved ? name : t("Want hands-free set logging?")}</strong>
      <small aria-hidden={!intro}>{t("Mike can use your live heart rate to mark sets as you train. You enter reps and weight.")}</small>
      <span><Bluetooth/>{intro ? t("Connect via Bluetooth") : mute ? t(noReadings) : connected ? t("Connected · Live set detection") : saved ? t("Manage Bluetooth wearable") : t("Connect a Bluetooth wearable")}
        {!intro && <Icon name="arrow" size={16}/>}
      </span>
    </button>}
    <Sheet open={open} close={close} label={t("Bluetooth wearables")}>
      <div className="tr-wear">
        <div className="tr-between">
          <h2>{t("Bluetooth wearables")}</h2>
          <button type="button" aria-label={t("Close wearable setup")} onClick={close}><Icon name="close" size={20}/></button>
        </div>
        <div className="tr-wear-scan" aria-hidden="true" data-busy={busy} data-connected={connected && !mute}>
          <i/><i/><i/><b/><b/><b/>
          <span>{connected && !mute ? <Icon name="check" size={24}/> : <Bluetooth size={32}/>}</span>
        </div>
        <div role="status" className="tr-wear-copy">
          <div key={title}><h3>{title}</h3><small>{detail}</small></div>
        </div>
        <InlineReveal>{showDevices && <div className="tr-hr-devices">
          {devices.map(dev => <button key={dev.id} type="button" className="tr-hr-device"
            onClick={() => { haptic("selection"); select(dev); }}>
            <Icon name="rhythm" size={20}/><span>{dev.name || t("Heart rate monitor")}<small>{dev.nameOnly ? t("Heart rate sharing may be off") : t("Heart rate")}</small></span>
            <span className="tr-hr-device-cta">{t("Connect")}</span>
          </button>)}
        </div>}</InlineReveal>
        <InlineReveal>{scale && <small className="tr-wear-scale" role="status">
          {t("{name} is a scale, not a heart rate wearable, so it can’t pair with Mike directly. Weight can reach Mike through Apple Health if the scale’s own app shares it there.", { name: scale })}
        </small>}</InlineReveal>
        <div className="tr-wear-help-reveal">
          <InlineReveal>{helper && devices.length === 0 && <div className="tr-wear-help">
            <h4>{t("Don’t see yours?")}</h4>
            <ul>
              <li>{t("WHOOP: in the WHOOP app, open Device settings and turn on HR Broadcast.")}</li>
              <li>{t("Fitbit Air: in the Google Health app, open your Fitbit Air and set Share heart rate to Always visible.")}</li>
              <li>{t("Another app connected to your band can hide it. Close that app, or turn its heart rate sharing off and back on.")}</li>
              <li>{t("Keep the band charged and close to this iPhone.")}</li>
            </ul>
          </div>}</InlineReveal>
        </div>
        <button type="button" className={connected || retry ? "tr-primary" : "tr-wear-action"} onClick={primary}>{action}</button>
        {saved && <button type="button" className="tr-wear-action tr-wear-disconnect" onClick={disconnect}>{t("Disconnect")}</button>}
      </div>
    </Sheet>
  </>;
}
