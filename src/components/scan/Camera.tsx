import { useEffect, useRef, useState, type RefObject } from "react";
import { setTorch, startBarcodeCapture, torchTrackOf, type CapturedBarcode } from "../../lib/barcodeCapture";
import { createTorchToggle } from "../../lib/torchToggle";
import { Icon } from "../ui/Icon";
import samplePhoto from "../../assets/food/salmon-bowl.webp";

export { samplePhoto };
export type Mode = "Food" | "Barcode";

export function Camera({ video, source, onCode, controls }: {
  video: RefObject<HTMLVideoElement>;
  source: "sample" | "decode" | "live" | "off";
  onCode: (code: CapturedBarcode) => void;
  controls: boolean;
}) {
  const codeRef = useRef(onCode);
  codeRef.current = onCode;
  const [flash, setFlash] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = useRef<ReturnType<typeof createTorchToggle>>();
  useEffect(() => {
    const el = video.current!;
    const controller = new AbortController();
    const { signal } = controller;
    let stream: MediaStream | undefined;
    setReady(false);
    setFlash(false);
    setFailed(false);
    const stop = () => stream?.getTracks().forEach(t => t.stop());
    async function start() {
      if (source === "off" || source === "sample") return;
      try {
        if (source === "decode") {
          await startBarcodeCapture(el, code => { if (!signal.aborted) codeRef.current(code); }, signal);
        } else {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
          if (signal.aborted) { stop(); return; }
          el.srcObject = stream;
          await el.play();
        }
        if (signal.aborted) return;
        const track = torchTrackOf(el);
        if (track) toggle.current = createTorchToggle(on => setTorch(track, on, el), setFlash);
        setReady(true);
      } catch {
        stop();
        if (!signal.aborted) setFailed(true);
      }
    }
    void start();
    return () => {
      controller.abort();
      stop();
      el.srcObject = null;
      toggle.current?.reset();
      toggle.current = undefined;
    };
  }, [source, video]);

  return <>
    <video className="sc-feed" data-on={ready} ref={video} muted playsInline autoPlay />
    {import.meta.env.DEV && source === "sample" && <div className="sc-sample" style={{ backgroundImage: "url(" + samplePhoto + ")" }}>
      <img src={samplePhoto} alt="" />
    </div>}
    {controls && ready && toggle.current && <button className="sc-round sc-light" aria-label="Flashlight"
      aria-pressed={flash} onClick={() => toggle.current?.toggle()}><Icon name="flashlight" /></button>}
    {controls && failed && <span className="sc-camera-error" role="status">Camera unavailable</span>}
  </>;
}
