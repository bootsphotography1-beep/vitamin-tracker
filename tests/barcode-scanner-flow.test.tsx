import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Food } from "../src/data/foodTypes";
import { BarcodeScan, QUIET_CHECK_MS } from "../src/components/BarcodeScan";
import { clearBarcodeLookupCache, lookupBarcode } from "../src/lib/barcodeLookup";
import { mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";

/* Pass-through seams: every override is null unless a component test sets it,
 * so the lookup/resolution tests below keep using the real modules. */
const seams = vi.hoisted(() => ({
  lookup: null as null | ((...args: any[]) => Promise<any>),
  remember: null as null | ((food: any) => boolean),
  native: null as null | { startScan: () => Promise<any>; cancelScan: () => Promise<void> },
  capture: null as null | ((video: HTMLVideoElement, onCode: (code: any) => void, signal: AbortSignal) => Promise<void>),
}));
vi.mock("../src/lib/barcodeLookup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/barcodeLookup")>();
  return {
    ...actual,
    lookupBarcode: (...args: Parameters<typeof actual.lookupBarcode>) => (seams.lookup ? seams.lookup(...args) : actual.lookupBarcode(...args)),
    rememberBarcodeFood: (food: Food) => (seams.remember ? seams.remember(food) : actual.rememberBarcodeFood(food)),
  };
});
vi.mock("../src/lib/nativeBarcode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/nativeBarcode")>();
  return { ...actual, nativeBarcodePlugin: () => seams.native ?? undefined };
});
vi.mock("../src/lib/barcodeCapture", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/barcodeCapture")>();
  return { ...actual, startBarcodeCapture: (...args: Parameters<typeof actual.startBarcodeCapture>) => (seams.capture ? seams.capture(...args) : actual.startBarcodeCapture(...args)) };
});

const swift = readFileSync("native/ios/App/App/MikeBarcodePlugin.swift", "utf8");

beforeEach(() => {
  clearBarcodeLookupCache();
  vi.stubEnv("VITE_BARCODE_LOOKUP_URL", "");
  vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "");
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_public_key");
  vi.stubEnv("VITE_USDA_BARCODE_URL", "https://usda-proxy.test/functions/v1/usda-barcode");
});
afterEach(() => {
  vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  seams.lookup = null; seams.remember = null; seams.native = null; seams.capture = null;
});

describe("barcode scanner resolution flow", () => {
  it.each(["016000275287", "0016000275287", "00016000275287"]) (
    "resolves Cheerios offline for %s", async (barcode) => {
      vi.stubGlobal("fetch", vi.fn(() => { throw new Error("offline lookup should not fetch"); }));
      const result = await lookupBarcode(barcode);
      expect(result.status).toBe("match");
      if (result.status === "match") expect(result.foods.some((food) => food.id === "usda-2517161")).toBe(true);
    },
  );

  it("uses kJ nutrition when OFF has no kcal value and estimates from reported grams otherwise", () => {
    expect(mapOpenFoodFactsItem({ code: "012345678905", product_name: "Snack", nutriments: { energy_100g: 418.4 } })?.per100g.energy).toBe(100);
    expect(mapOpenFoodFactsItem({ code: "012345678905", product_name: "Snack", nutriments: { proteins_100g: 1 } })?.per100g.energy).toBe(4);
  });

  it("queries all verified UPC, EAN and GTIN spellings", async () => {
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "https://demo.test/rest/v1/verified_barcode_foods");
    const spy = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("verified_barcode_foods")) {
        expect(url.searchParams.get("gtin_upc")).toBe("in.(099887766550,0099887766550,00099887766550)");
        return new Response(JSON.stringify([{ id: "verified-1", gtin_upc: "099887766550", name: "Verified", per_100g: { energy: 1 }, servings: [] }]), { status: 200 });
      }
      return new Response("offline", { status: 503 });
    });
    vi.stubGlobal("fetch", spy);
    const result = await lookupBarcode("099887766550");
    expect(result.status).toBe("match");
  });

  it("asks OFF once for a UPC/EAN code because OFF folds the leading-zero spellings itself", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("openfoodfacts.org")) {
        // OFF answers the scanned spelling with its stored 13-digit record, as the live API does.
        if (url.includes("/099887766550.json")) return new Response(JSON.stringify({ status: 1, code: "0099887766550", product: { code: "0099887766550", product_name: "Folded item", nutriments: { "energy-kcal_100g": 100 } } }), { status: 200, headers: { "content-type": "application/json" } });
        return new Response("missing", { status: 404 });
      }
      return new Response("offline", { status: 503 });
    }));
    const result = await lookupBarcode("099887766550");
    expect(result.status).toBe("match");
    const offCalls = calls.filter((url) => url.includes("openfoodfacts.org"));
    expect(offCalls).toHaveLength(1);
    expect(offCalls[0]).toContain("/099887766550.json");
  });

  it("does not turn an OFF 404 into unavailable by asking again with another spelling", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("openfoodfacts.org")) return new Response("missing", { status: 404 });
      return new Response(JSON.stringify({ status: "not-found", source: "usda" }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const result = await lookupBarcode("099887766550");
    expect(result.status).toBe("not-found");
    expect(calls.filter((url) => url.includes("openfoodfacts.org"))).toHaveLength(1);
  });

  it("still tries the padded spellings on OFF for an explicit EAN-8", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("openfoodfacts.org")) return new Response("missing", { status: 404 });
      return new Response(JSON.stringify({ status: "not-found", source: "usda" }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const result = await lookupBarcode("12345670", "ean8");
    expect(result.status).toBe("not-found");
    expect(calls.filter((url) => url.includes("openfoodfacts.org")).length).toBeGreaterThan(1);
  });

  it("preserves scanner installation, close, permission and reliability contracts", () => {
    expect(swift.indexOf("container.view.addSubview(scanner.view)")).toBeLessThan(swift.indexOf("addCancelButton(to: container)"));
    expect(swift).toContain("container.view.addSubview(button)");
    expect(swift).toContain('systemName: "xmark"');
    expect(swift).not.toContain('config.title = "Cancel"');
    expect(swift).toContain("#selector(cancelTapped), for: .touchUpInside");
    expect(swift).toMatch(/func cancelTapped\(\) \{\s+finish\(\.cancelled\)/);
    expect(swift).toContain('reason: "permission_denied"');
    expect(swift).toContain("didUpdate updatedItems");
    expect(swift).toContain("qualityLevel: .balanced");
    expect(swift).toContain("scanner.regionOfInterest");
    // Close button: labelled for VoiceOver and wired to the same cancel path.
    expect(swift).toContain('button.accessibilityLabel = "Close barcode scanner"');
    // Cronometer-style tools under the cutout: Flashlight and Type barcode (see the torch contract below).
    expect(swift).toContain("addToolButtons(to: container)");
    expect(swift).toContain('Self.toolButton(symbol: "keyboard", title: "Type barcode")');
  });

  it("draws one dark scrim with a single cutout that is also the capture area, and no inner square", () => {
    expect(swift).toContain("final class MikeBarcodeScrimView");
    expect(swift).toContain("fillRule = .evenOdd");
    // Approved: black at 55% opacity, never opaque.
    expect(swift).toMatch(/scrimColor = UIColor\.black\.withAlphaComponent\(0\.55\)/);
    // One rect drives both the visible hole and the VisionKit capture area.
    expect(swift).toContain("scanner.regionOfInterest = MikeBarcodeScrimView.cutoutRect(in: container.view.bounds)");
    expect(swift.match(/cutoutRect\(in:/g)?.length).toBeGreaterThanOrEqual(3);
    // The old reticle (bordered inner square) and per-barcode highlight box are gone.
    expect(swift).not.toContain("addViewfinder");
    expect(swift).not.toContain("reticle");
    expect(swift).not.toMatch(/layer\.borderWidth/);
    expect(swift).toContain("isHighlightingEnabled: false");
    // Exactly one scrim view, added above the camera and below the close button.
    expect(swift.match(/MikeBarcodeScrimView\(\)/g)?.length).toBe(1);
    expect(swift.match(/addScrim\(to: container\)/g)?.length).toBe(1);
    const scrim = swift.indexOf("addScrim(to: container)");
    expect(swift.indexOf("container.view.addSubview(scanner.view)")).toBeLessThan(scrim);
    expect(scrim).toBeLessThan(swift.indexOf("addCancelButton(to: container)"));
  });

  it("matches the approved cutout and scan line contract", () => {
    expect(swift).toMatch(/cutoutSize = CGSize\(width: 280, height: 150\)/);
    expect(swift).toMatch(/cutoutCornerRadius: CGFloat = 16\b/);
    // Mike teal #5CC6CC, 2 pt line with no glow layer or shadow.
    expect(swift).toMatch(/scanLineColor = UIColor\(red: 92\.0 \/ 255, green: 198\.0 \/ 255, blue: 204\.0 \/ 255/);
    expect(swift).toMatch(/scanLineThickness: CGFloat = 2\b/);
    expect(swift).not.toMatch(/scanLineGlowHeight|lineGlow/);
    expect(swift).toContain("corners.path = marks.cgPath");
    // Build 168: the glow reached the dark surround. It is no longer a shadow (a shadow paints outside its
    // layer), and the line is clipped by the same rounded path that cuts the window.
    expect(swift).not.toMatch(/line\w*\.shadow/);
    expect(swift).toContain("lineClip.mask = lineClipShape");
    expect(swift).toMatch(/lineClipShape\.path = UIBezierPath\(roundedRect: lineClip\.bounds, cornerRadius: Self\.cutoutCornerRadius\)/);
    // Sweeps top <-> bottom inside the cutout, 1.6 s ease-in-out, repeating.
    expect(swift).toMatch(/sweepDuration: CFTimeInterval = 1\.6\b/);
    expect(swift).toContain('keyPath: "position.y"');
    expect(swift).toMatch(/sweep\.autoreverses = true/);
    expect(swift).toMatch(/repeatCount = \.infinity/);
    expect(swift).toMatch(/sweep\.timingFunction = CAMediaTimingFunction\(controlPoints: 0\.65, 0, 0\.35, 1\)/);
    // Reduce Motion: static line at 50% opacity, pulsing.
    expect(swift).toContain("UIAccessibility.isReduceMotionEnabled");
    expect(swift).toMatch(/line\.opacity = 0\.5/);
    expect(swift).toContain('keyPath: "opacity"');
  });

  it("camera and overlay appear together once the camera runs, on Mike's S-curve", () => {
    expect(swift).toContain("forName: .AVCaptureSessionDidStartRunning");
    expect(swift).toMatch(/controlPoint1: CGPoint\(x: 0\.65, y: 0\), controlPoint2: CGPoint\(x: 0\.35, y: 1\)/);
    // The cover hides camera, scrim and tools, never the Close button.
    const cover = swift.indexOf("addCover(to: container)");
    expect(swift.indexOf("addScrim(to: container)")).toBeLessThan(cover);
    expect(cover).toBeLessThan(swift.indexOf("addCancelButton(to: container)"));
    // A camera that never reports in still gets shown.
    expect(swift).toMatch(/deadline: \.now\(\) \+ Self\.revealFallback/);
  });

  it("torch is a Flashlight toggle: only with a torch, after the camera runs, off on close, never on the main thread", () => {
    expect(swift).toContain("private final class MikeTorch");
    expect(swift).not.toContain("MikeAutoTorch");
    expect(swift).not.toContain("DispatchSource.makeTimerSource");
    // The button only exists where the back camera has a torch, and is enabled once scanning starts.
    expect(swift).toMatch(/if MikeTorch\.isAvailable \{[\s\S]*?toolButton\(symbol: "flashlight\.off\.fill", title: "Flashlight"\)/);
    expect(swift).toContain("flashlight.isEnabled = false");
    expect(swift).toContain("self.torchButton?.isEnabled = true");
    // Tapping flips it with a light haptic; the icon and label follow the state it renders.
    expect(swift).toMatch(/@objc private func torchTapped\(\) \{\s+UIImpactFeedbackGenerator\(style: \.light\)\.impactOccurred\(\)/);
    expect(swift).toContain('on ? "flashlight.on.fill" : "flashlight.off.fill"');
    expect(swift).toContain('on ? "Turn flashlight off" : "Turn flashlight on"');
    // Every AVCaptureDevice call runs on the torch's private queue, not the main thread.
    expect(swift).toContain('DispatchQueue(label: "mike.barcode.torch", qos: .userInitiated)');
    expect(swift).toMatch(/func set\(_ on: Bool, completion: @escaping \(Bool\) -> Void\) \{\s+queue\.async/);
    expect(swift).toMatch(/func stop\(\) \{\s+queue\.async/);
    // Forced off on every teardown path.
    expect(swift).toMatch(/private func finish\([\s\S]*?torch\.stop\(\)/);
  });

  /* Regression, Fin 2026-12-20: "whenever I open the barcode scanner and turn the flashlight on, the camera freezes
   * and stops working". Root cause: MikeTorch locked `AVCaptureDevice.default(for: .video)`, the PHYSICAL wide-angle
   * camera, while DataScannerViewController streams from the back VIRTUAL device (triple, dual wide or dual camera,
   * which it uses for zoom and close-up macro switching). Switching the torch on a constituent camera under a running
   * virtual device stalls the stream (Apple forums 817977, and 773581 for the ultra-wide case), so the preview froze
   * and VisionKit stopped reporting barcodes. iPads (one back camera) never froze. */
  it("torch switches the same back camera the scanner streams from: virtual device first, never the default wide camera", () => {
    const torch = swift.slice(swift.indexOf("private final class MikeTorch"), swift.indexOf("// MARK: - iOS 16 scanner session"));
    expect(torch).toMatch(
      /scannerDeviceTypes: \[AVCaptureDevice\.DeviceType\] = \[\s*\.builtInTripleCamera,\s*\.builtInDualWideCamera,\s*\.builtInDualCamera,\s*\.builtInWideAngleCamera\s*\]/,
    );
    expect(torch).toMatch(/for type in scannerDeviceTypes \{[\s\S]*?AVCaptureDevice\.default\(type, for: \.video, position: \.back\)/);
    // The old lookup (the physical wide camera, whatever the scanner runs) is gone from the torch entirely.
    expect(torch).not.toContain("AVCaptureDevice.default(for: .video)");
    // Availability asks the same device the switch uses.
    expect(torch).toMatch(/static var isAvailable: Bool \{\s+guard let device = scannerDevice\(\)/);
    // A switch that is already where it should be never locks the device (no needless reconfiguration).
    expect(torch).toMatch(/guard device\.torchMode != mode else \{ return mode \}/);
    expect(torch).toMatch(/try device\.lockForConfiguration\(\)\s+defer \{ device\.unlockForConfiguration\(\) \}/);
  });

  it("torch taps never stack: the newest tap wins, stale results are ignored and the scanner keeps scanning", () => {
    const session = swift.slice(swift.indexOf("@objc private func torchTapped()"), swift.indexOf("@objc private func manualTapped()"));
    // The button answers at once with the requested state; the hardware result only corrects it.
    expect(session).toMatch(/torchRequest &\+= 1/);
    expect(session).toMatch(/let wanted = !torchOn\s+torchOn = wanted\s+renderTorch\(on: wanted\)/);
    expect(session).toMatch(/guard let self, !self\.finished, self\.torchRequest == request else \{ return \}/);
    expect(session).toMatch(/if reached != wanted \{\s+self\.torchOn = reached\s+self\.renderTorch\(on: reached\)/);
    // Detection must survive the switch: a scanner that stopped is started again.
    expect(session).toContain("self.keepScanning()");
    expect(swift).toMatch(/private func keepScanning\(\) \{\s+guard !finished, let scanner, !scanner\.isScanning else \{ return \}\s+try\? scanner\.startScanning\(\)/);
    // Rendering is main-thread UI only: no AVCaptureDevice in it.
    const render = swift.slice(swift.indexOf("private func renderTorch(on: Bool)"), swift.indexOf("private func keepScanning()"));
    expect(render).not.toContain("AVCaptureDevice");
    expect(render).toContain('button.layer.add(dissolve, forKey: "torch")');
    expect(render).toContain("dissolve.type = .fade");
  });

  it("Type barcode ends the native scan as manual, and the web opens the typed-barcode page", () => {
    expect(swift).toContain("case manual");
    expect(swift).toContain('return ["status": "manual"]');
    expect(swift).toMatch(/@objc private func manualTapped\(\) \{[\s\S]*?finish\(\.manual\)/);
  });

  it("a single valid read waits 0.12 s for a confirming read (was 0.25 s)", () => {
    expect(swift).toContain("static let singleReadConfirmDelay: TimeInterval = 0.12");
    expect(swift).toContain("asyncAfter(deadline: .now() + Self.singleReadConfirmDelay, execute: work)");
  });
});

describe("barcode scanner routes a found food straight to its portion page", () => {
  const food = (id: string, name = "Cheerios"): Food => ({ id, name, brand: "General Mills" }) as Food;
  let host: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const onSelect = vi.fn();
  const onCreate = vi.fn();
  const onCreateWithDraft = vi.fn();

  const flush = async () => { await act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); }); };
  const mount = async () => { await act(async () => { root.render(<BarcodeScan onClose={onClose} onSelect={onSelect} onCreate={onCreate} onCreateWithDraft={onCreateWithDraft} />); }); await flush(); };
  const text = () => host.textContent ?? "";
  const buttons = (label: string) => Array.from(host.querySelectorAll("button")).filter((b) => b.textContent?.includes(label));
  const click = async (label: string) => { await act(async () => { buttons(label)[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); }); await flush(); };

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    for (const fn of [onClose, onSelect, onCreate, onCreateWithDraft]) fn.mockReset();
    seams.remember = () => true;
    const proto = HTMLDialogElement.prototype as any;
    proto.showModal = proto.showModal ?? function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
    proto.close = proto.close ?? function (this: HTMLDialogElement) { this.removeAttribute("open"); };
    seams.capture = () => new Promise<void>(() => undefined); // camera starts, never scans, unless a test says so
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("renders one cutout over the camera and no inner guide square", async () => {
    await mount();
    expect(host.querySelectorAll('[data-testid="barcode-cutout"]')).toHaveLength(1);
    expect(host.querySelector(".barcode-guide")).toBeNull();
    expect(host.querySelector(".barcode-preview svg")).toBeNull();
  });

  it("never renders or opens the web camera dialog while the native iOS scanner is launching", async () => {
    seams.native = { startScan: vi.fn(() => new Promise(() => undefined)), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(seams.native.startScan).toHaveBeenCalledTimes(1);
    expect(host.querySelector("dialog")).toBeNull();
    expect(host.querySelector(".barcode-preview")).toBeNull();
    expect(host.querySelector('[data-testid="barcode-cutout"]')).toBeNull();
  });

  it("a native scan opens the food with onSelect once, with no intermediate confirm screen", async () => {
    const lookup = vi.fn(async () => ({ status: "match", foods: [food("usda-1")] }));
    seams.lookup = lookup;
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe("usda-1");
    expect(onClose).not.toHaveBeenCalled();
    expect(buttons("Choose portion")).toHaveLength(0);
    expect(text()).not.toContain("Confirm the food");
  });

  /* Fin, 2026-12-20: a recognized barcode opens the food immediately. On the iPhone the sheet ("Checking barcode…")
   * used to flash between the native camera and the food page; a quick lookup now never shows it. */
  it("a quick native lookup opens the food without the Checking barcode sheet ever appearing", async () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    seams.lookup = vi.fn(async () => ({ status: "match", foods: [food("usda-1")] }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(showModal).not.toHaveBeenCalled();
    expect(host.querySelector("dialog")).toBeNull();
    expect(text()).not.toContain("Checking barcode");
  });

  it("the quiet window is short and only for native scans", () => {
    expect(QUIET_CHECK_MS).toBeGreaterThanOrEqual(250);
    expect(QUIET_CHECK_MS).toBeLessThanOrEqual(500);
    const src = readFileSync("src/components/BarcodeScan.tsx", "utf8");
    expect(src).toMatch(/if \(result\.status === "matched"\) \{\s+setQuietCheck\(true\);\s+search\(result\);/);
    expect(src).toMatch(/hasNativeCamera && \(page === "camera" \|\| \(page === "checking" && quietCheck\)\)/);
  });

  it("a web camera that reports the same code twice looks up and selects once", async () => {
    let release: (value: any) => void = () => undefined;
    const lookup = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    seams.lookup = lookup;
    seams.capture = async (_video, onCode) => {
      onCode({ digits: "016000275287", format: "upc12" });
      onCode({ digits: "016000275287", format: "upc12" });
    };
    await mount();
    expect(lookup).toHaveBeenCalledTimes(1);
    await act(async () => { release({ status: "match", foods: [food("usda-1")] }); });
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("manual entry also opens the food directly, once", async () => {
    seams.lookup = vi.fn(async () => ({ status: "match", foods: [food("usda-2")] }));
    await mount();
    await click("Type barcode");
    expect(host.querySelector("h1")?.textContent).toBe("Type barcode");
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "016000275287");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(seams.lookup).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe("usda-2");
  });

  it("an empty or invalid typed barcode reads in plain words, never the validator's text", async () => {
    seams.lookup = vi.fn(async () => ({ status: "invalid", reason: "check_digit_invalid", message: "the check digit does not match" }));
    await mount();
    await click("Type barcode");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(seams.lookup).not.toHaveBeenCalled();
    expect(host.querySelector("#barcode-error")?.textContent).toBe("Type the barcode number first.");
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "016000275288");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(host.querySelector("h1")?.textContent).toBe("Type barcode");
    expect(host.querySelector("#barcode-error")?.textContent).toBe("That number doesn’t look right. Check the digits and try again.");
    expect(text()).not.toMatch(/check digit does not match|barcode is empty/);
  });

  it("a lookup that resolves after the scanner closed never selects (stale promise)", async () => {
    let release: (value: any) => void = () => undefined;
    seams.lookup = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    // A slow lookup only shows "Checking barcode…" once the quiet window has passed.
    expect(text()).not.toContain("Checking barcode");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, QUIET_CHECK_MS + 30)); });
    expect(text()).toContain("Checking barcode");
    const close = host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    await act(async () => { close.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { release({ status: "match", foods: [food("usda-1")] }); });
    await flush();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("cancelling the native scanner closes without selecting", async () => {
    seams.lookup = vi.fn();
    seams.native = { startScan: vi.fn(async () => ({ status: "cancelled" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(seams.lookup).not.toHaveBeenCalled();
  });

  it("a no-hit scan says Barcode not found and offers Add custom food with the barcode filled in", async () => {
    seams.lookup = vi.fn(async () => ({ status: "not-found", message: "no product matched this barcode" }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(onSelect).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="barcode-not-found"]')).not.toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Barcode not found");
    expect(text()).not.toContain("We don’t have this barcode yet");
    // The code reads as printed, as plain text (no pill).
    expect(host.querySelector('[data-testid="barcode-not-found-digits"]')?.textContent).toBe("0 16000 27528 7");
    expect(host.querySelector(".mike-barcode-pill")).toBeNull();
    expect(host.querySelector('[data-testid="barcode-take-label-photo"]')).toBeNull();
    expect(host.querySelector('input[type="file"]')).toBeNull();
    // A clear primary action first; no Retry on a clean miss.
    const add = host.querySelector<HTMLButtonElement>('[data-testid="barcode-add-custom-food"]')!;
    expect(add.textContent).toBe("Add custom food");
    expect(add.className).not.toContain("mike-button-quiet");
    expect(host.querySelector('[data-testid="barcode-retry"]')).toBeNull();
    expect(host.querySelector('[data-testid="barcode-scan-again"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="barcode-search-by-name"]')).not.toBeNull();
    await click("Add custom food");
    expect(onCreateWithDraft).toHaveBeenCalledTimes(1);
    expect(onCreateWithDraft.mock.calls[0][0].gtinUpc).toBe("016000275287");
    expect(onCreateWithDraft.mock.calls[0][0].submitToDb).toBe(true);
  });

  it("a failed lookup shows the unavailable fallback, and Try again asks fresh and can then select once", async () => {
    const lookup = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ status: "match", foods: [food("usda-3")] });
    seams.lookup = lookup;
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(host.querySelector('[data-testid="barcode-not-found"]')).not.toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Barcode lookup unavailable");
    expect(onSelect).not.toHaveBeenCalled();
    await click("Try again");
    expect(lookup).toHaveBeenCalledTimes(2);
    expect((lookup.mock.calls[1] as unknown[])[3]).toMatchObject({ fresh: true });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("Type barcode on the native scanner opens the typed-barcode page instead of closing", async () => {
    seams.lookup = vi.fn();
    seams.native = { startScan: vi.fn(async () => ({ status: "manual" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector("h1")?.textContent).toBe("Type barcode");
    expect(host.querySelector('input[inputmode="numeric"]')).not.toBeNull();
    expect(seams.lookup).not.toHaveBeenCalled();
  });

  it("the web camera page offers Type barcode, and Flashlight only when the camera has a torch", async () => {
    await mount();
    expect(host.querySelector('[data-testid="barcode-type"]')?.textContent).toContain("Type barcode");
    // happy-dom's preview has no stream, so no torch: the button is not shown rather than shown disabled.
    expect(host.querySelector('[data-testid="barcode-torch"]')).toBeNull();
  });

  it("keeps a chooser only when several different foods share the code", async () => {
    seams.lookup = vi.fn(async () => ({ status: "match", foods: [food("a", "Cheerios"), food("b", "Cheerios Honey")] }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(onSelect).not.toHaveBeenCalled();
    // v9.1 (Figma "Barcode two matches"): one calm sheet, "2 matches", a row per different food, no wide buttons.
    expect(host.querySelector('[data-testid="barcode-matches"]')?.textContent).toContain("2 matches");
    expect(buttons("Choose portion")).toHaveLength(0);
    const rows = host.querySelectorAll<HTMLButtonElement>('[data-testid="barcode-match-row"]');
    expect(rows).toHaveLength(2);
    await act(async () => { rows[0].click(); });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe("a");
  });

  it("if the food cannot be saved on the device it stays on the scanner with an error instead of opening", async () => {
    seams.remember = () => false;
    seams.lookup = vi.fn(async () => ({ status: "match", foods: [food("usda-1")] }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await mount();
    expect(onSelect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("could not be saved");
  });
});
