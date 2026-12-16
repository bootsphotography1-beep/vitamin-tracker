import type { CapturedBarcode } from "./barcodeCapture";
import { scanMark } from "./scanPerf";

interface NativeBarcodePlugin {
  /** "manual": the person tapped "Type barcode" on the native scanner; the web shows the typed-barcode page. */
  startScan(): Promise<
    | ({ status: "matched" } & CapturedBarcode)
    | { status: "cancelled" }
    | { status: "manual" }
    | { status: "unavailable"; reason?: "permission_denied" | string }
  >;
  cancelScan(): Promise<void>;
}

type NativeWindow = Window & {
  Capacitor?: {
    getPlatform?: () => string;
    Plugins?: { MikeBarcode?: NativeBarcodePlugin };
  };
};

export function nativeBarcodePlugin(): NativeBarcodePlugin | undefined {
  const capacitor = (window as NativeWindow).Capacitor;
  return capacitor?.getPlatform?.() === "ios" ? capacitor.Plugins?.MikeBarcode : undefined;
}

export async function scanWithNativeCamera(plugin: NativeBarcodePlugin, signal: AbortSignal) {
  const cancel = () => { void plugin.cancelScan().catch(() => undefined); };
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    scanMark("camera:native-start");
    const result = await plugin.startScan();
    scanMark("camera:native-result");
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
