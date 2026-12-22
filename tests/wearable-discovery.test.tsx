// @vitest-environment happy-dom
// Wearable discovery sheet: device events with and without the new optional
// fields, name upgrades, the "Don't see yours?" helper timing, 45 s expiry,
// Scan again, the Aria Air scale note, and the name-only connect failure hint.
import { act } from "react";

import { createRoot, type Root } from "react-dom/client";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppStateProvider } from "../src/state/AppStateContext";

import { PremiumProvider } from "../src/state/PremiumContext";

import { UndoToastProvider } from "../src/components/motion/UndoToast";

import { TrainingProvider } from "../src/components/train/TrainingContext";

import { TrainScreen } from "../src/components/train/TrainScreen";

import { COACH_STORAGE_KEY } from "../src/lib/coach/types";

import { initialTraining } from "../src/lib/train/workout";

function bridge() {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    addListener: vi.fn((event: string, receive: (data: unknown) => void) => {
      const entries = listeners.get(event) ?? new Set();
      entries.add(receive);
      listeners.set(event, entries);
      return Promise.resolve({ remove: () => entries.delete(receive) });
    }),
    emit(event: string, data: unknown) { listeners.get(event)?.forEach(handler => handler(data)); },
    count(event: string) { return listeners.get(event)?.size ?? 0; },
    getStatus: vi.fn(async () => ({ state: "idle" })),
    scan: vi.fn(async () => {}),
    stopScan: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
  };
}

let root: Root;
let strap: ReturnType<typeof bridge>;

const button = (label: RegExp) => [...document.querySelectorAll("button")].find(el =>
  label.test(el.getAttribute("aria-label") || el.textContent?.trim() || ""));
const click = async (el?: Element | null) => {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
};

async function renderHub() {
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(initialTraining()));
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root.render(<PremiumProvider><AppStateProvider><UndoToastProvider><TrainingProvider suspended={false}>
      <TrainScreen/>
    </TrainingProvider></UndoToastProvider></AppStateProvider></PremiumProvider>);
  });
}

async function openSheet() {
  await renderHub();
  await click(button(/Connect via Bluetooth/));
  expect(strap.scan).toHaveBeenCalledOnce();
}

const rows = () => document.querySelectorAll(".tr-hr-device");
// The helper stays mounted (aria-hidden) while its collapse transition runs,
// so assert on the reveal's aria-hidden state, not on the raw text.
const helperOpen = () => document.querySelector('.tr-wear-help-reveal .mike-inline-reveal[aria-hidden="false"]');

describe("Wearable discovery sheet", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Element.prototype.animate ??= vi.fn(() => ({ cancel() {}, finish() {} })) as never;
    Element.prototype.getAnimations ??= () => [];
    strap = bridge();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHeartStrap: strap } });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("lists devices from any native build and upgrades a discovered name in place", async () => {
    await openSheet();
    // Older native builds send only id and name.
    act(() => strap.emit("device", { id: "a", name: "Chest strap" }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("Chest strap");
    expect(rows()[0].textContent).not.toContain("sharing may be off");
    // A better name arriving later re-renders the same row.
    act(() => strap.emit("device", { id: "a", name: "Renamed strap" }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("Renamed strap");
    // A name-only match is tagged for the sharing hint.
    act(() => strap.emit("device", { id: "w", name: "WHOOP 4.0", nameOnly: true }));
    expect(rows()).toHaveLength(2);
    expect(rows()[1].textContent).toContain("WHOOP 4.0");
    expect(rows()[1].textContent).toContain("Heart rate sharing may be off");
  });

  it("reveals the helper after 8 s with nothing found and hides it once a device arrives", async () => {
    vi.useFakeTimers();
    await openSheet();
    act(() => strap.emit("status", { state: "scanning" }));
    act(() => { vi.advanceTimersByTime(7_999); });
    expect(helperOpen()).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(helperOpen()).toBeTruthy();
    expect(helperOpen()?.textContent).toContain("Don’t see yours?");
    expect(helperOpen()?.textContent).toContain("HR Broadcast");
    expect(helperOpen()?.textContent).toContain("Always visible");
    act(() => strap.emit("device", { id: "a", name: "Band" }));
    expect(helperOpen()).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it("expires at 45 s, keeps the devices it found, and Scan again rescans", async () => {
    vi.useFakeTimers();
    await openSheet();
    act(() => {
      strap.emit("status", { state: "scanning" });
      strap.emit("device", { id: "a", name: "Band" });
    });
    expect(rows()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
    // The scan expired, but found devices are kept, not cleared.
    expect(rows()).toHaveLength(1);
    expect(strap.stopScan).toHaveBeenCalled();
    await click(button(/Scan again/));
    expect(strap.scan).toHaveBeenCalledTimes(2);
    act(() => strap.emit("device", { id: "a", name: "Band" }));
    expect(rows()).toHaveLength(1);
  });

  it("shows the empty expired state with the helper and Try again rescans", async () => {
    vi.useFakeTimers();
    await openSheet();
    act(() => strap.emit("status", { state: "scanning" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(document.body.textContent).toContain("Don’t see yours?");
    expect(document.body.textContent).not.toContain("No wearables found");
    await act(async () => { await vi.advanceTimersByTimeAsync(37_000); });
    expect(document.body.textContent).toContain("No wearables found");
    expect(document.body.textContent).toContain("Don’t see yours?");
    expect(rows()).toHaveLength(0);
    await click(button(/Try again/));
    expect(strap.scan).toHaveBeenCalledTimes(2);
  });

  it("notes a Fitbit Aria Air scale instead of listing it as a wearable", async () => {
    await openSheet();
    act(() => {
      strap.emit("status", { state: "scanning" });
      strap.emit("device", { id: "s1", name: "Fitbit Aria Air", unsupported: "scale" });
      strap.emit("device", { id: "b", name: "Band" });
    });
    expect(rows()).toHaveLength(1);
    const note = document.querySelector(".tr-wear-scale");
    expect(note).toBeTruthy();
    expect(note?.textContent).toContain("Fitbit Aria Air");
    expect(note?.textContent).toContain("scale");
    expect(note?.textContent).toContain("Apple Health");
  });

  it("tells WHOOP users to turn on HR Broadcast when a name-only connect fails", async () => {
    await openSheet();
    strap.connect.mockRejectedValueOnce(new Error("no 180D"));
    act(() => strap.emit("device", { id: "w", name: "WHOOP 4.0", nameOnly: true }));
    await click(button(/WHOOP 4.0/));
    expect(strap.connect).toHaveBeenCalledWith({ id: "w" });
    await act(async () => {});
    expect(document.body.textContent).toContain("Connection interrupted");
    expect(document.body.textContent).toContain("HR Broadcast");
  });

  it("tells Fitbit Air users to turn on Share heart rate when a name-only connect fails", async () => {
    await openSheet();
    strap.connect.mockRejectedValueOnce(new Error("no 180D"));
    act(() => strap.emit("device", { id: "f", name: "Google Fitbit Air", nameOnly: true }));
    await click(button(/Google Fitbit Air/));
    expect(strap.connect).toHaveBeenCalledWith({ id: "f" });
    await act(async () => {});
    expect(document.body.textContent).toContain("Connection interrupted");
    expect(document.body.textContent).toContain("Share heart rate");
    expect(document.body.textContent).toContain("Always visible");
  });

  it("gives a generic sharing hint for an unrecognized name-only device", async () => {
    await openSheet();
    strap.connect.mockRejectedValueOnce(new Error("no 180D"));
    act(() => strap.emit("device", { id: "x", name: "Mystery Band", nameOnly: true }));
    await click(button(/Mystery Band/));
    await act(async () => {});
    expect(document.body.textContent).toContain("Connection interrupted");
    expect(document.body.textContent).toContain("didn’t advertise a heart rate service");
  });

  it("keeps the plain failure copy for a device that advertised heart rate", async () => {
    await openSheet();
    strap.connect.mockRejectedValueOnce(new Error("failed"));
    act(() => strap.emit("device", { id: "c", name: "Chest strap" }));
    await click(button(/Chest strap/));
    await act(async () => {});
    expect(document.body.textContent).toContain("Connection interrupted");
    expect(document.body.textContent).toContain("check that heart rate broadcasting is on");
    expect(document.body.textContent).not.toContain("HR Broadcast");
  });

  it("says so when a connected Fitbit sends no heart rate, and recovers on the first reading", async () => {
    vi.useFakeTimers();
    await openSheet();
    act(() => strap.emit("device", { id: "f", name: "Google Fitbit Air" }));
    await click(button(/Google Fitbit Air/));
    await act(async () => strap.emit("status", { state: "connected", id: "f", name: "Google Fitbit Air" }));
    const copy = () => document.querySelector(".tr-wear-copy")!.textContent;
    expect(copy()).toContain("You’re connected");
    await act(async () => { vi.advanceTimersByTime(19_000); });
    expect(copy()).toContain("You’re connected");
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(copy()).toContain("No heart rate from your wearable");
    expect(copy()).toContain("Turn on Share heart rate (Always visible)");
    expect(document.querySelector(".tr-wear-entry")!.textContent).not.toContain("Live set detection");
    // A repeated connected status is not a reading.
    await act(async () => strap.emit("status", { state: "connected", id: "f", name: "Google Fitbit Air" }));
    expect(copy()).toContain("No heart rate from your wearable");
    await act(async () => strap.emit("heartRate", { t: Date.now(), bpm: 72 }));
    expect(copy()).toContain("You’re connected");
    // Readings that stop later are reported too.
    await act(async () => { vi.advanceTimersByTime(21_000); });
    expect(copy()).toContain("No heart rate from your wearable");
  });
});
