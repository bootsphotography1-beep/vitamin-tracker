import { act, useEffect, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { DesktopAddFood } from "../src/components/desktop/DesktopAddFood";
import { QuickLogScreen } from "../src/components/QuickLogScreen";

/** Minimal Web Speech API stand-in: records every constructed recognizer so tests can
 *  drive results, errors and ends by hand and count start/abort calls. */
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static throwOnStart = false;
  lang = "";
  onresult: ((event: any) => void) | null = null;
  onerror: (() => void) | null = null;
  onend: (() => void) | null = null;
  startCalls = 0;
  abortCalls = 0;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    this.startCalls += 1;
    if (FakeRecognition.throwOnStart) throw new Error("start failed");
  }
  abort() {
    this.abortCalls += 1;
  }
  stop() {}
}

let host: HTMLDivElement;
let root: Root;

function Probe() {
  const { state } = useAppState();
  return (
    <output data-testid="probe">
      {JSON.stringify({
        query: state.search.query,
        searchOpen: state.search.open,
        quickLogOpen: state.quickLog.open,
        customOpen: state.customOpen,
      })}
    </output>
  );
}

function probe(): { query: string; searchOpen: boolean; quickLogOpen: boolean; customOpen: boolean } {
  return JSON.parse(host.querySelector("[data-testid=probe]")!.textContent ?? "{}");
}

/** Opens Add food on Search; onClose actually closes so the open effect runs again. */
function Harness() {
  const { dispatch } = useAppState();
  const [open, setOpen] = useState(true);
  useEffect(() => { dispatch({ type: "openSearch" }); }, [dispatch]);
  return (
    <>
      <DesktopAddFood open={open} onClose={() => setOpen(false)} />
      <Probe />
      <button data-testid="reopen" onClick={() => setOpen(true)}>reopen</button>
    </>
  );
}

function QuickLogHarness() {
  const { dispatch } = useAppState();
  const [open, setOpen] = useState(true);
  useEffect(() => { dispatch({ type: "openQuickLog", meal: "breakfast" }); }, [dispatch]);
  return (
    <>
      <DesktopAddFood open={open} onClose={() => setOpen(false)} />
      <Probe />
    </>
  );
}

/** Standalone QuickLogScreen (no desktop mode selector), as the mobile-style harnesses render it. */
function StandaloneQuickLog() {
  const { state, dispatch } = useAppState();
  useEffect(() => { dispatch({ type: "openQuickLog", meal: "dinner" }); }, [dispatch]);
  return (
    <>
      {state.quickLog.open ? <QuickLogScreen /> : null}
      <Probe />
    </>
  );
}

async function mount(element: ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<AppStateProvider>{element}</AppStateProvider>));
}

async function selectMode(label: string) {
  const trigger = host.querySelector<HTMLButtonElement>('[data-testid="desktop-add-mode-trigger"]')!;
  await act(async () => trigger.click());
  const item = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find((el) => el.textContent === label)!;
  await act(async () => item.click());
}

function voiceButton(): HTMLButtonElement {
  const button = [...host.querySelectorAll("button")].find(
    (el) => el.textContent === "Start voice entry" || el.textContent === "Stop listening",
  );
  if (!button) throw new Error("voice button not found");
  return button as HTMLButtonElement;
}

const listeningStatus = () => [...host.querySelectorAll('[role="status"]')].some((el) => el.textContent === "Listening…");
const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  FakeRecognition.instances = [];
  FakeRecognition.throwOnStart = false;
  (window as any).SpeechRecognition = FakeRecognition;
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.setAttribute("open", ""); });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  delete (window as any).SpeechRecognition;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("desktop voice entry lifecycle", () => {
  it("surfaces listening status and a second tap stops the session instead of stacking recognizers", async () => {
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0].startCalls).toBe(1);
    expect(listeningStatus()).toBe(true);
    expect(voiceButton().textContent).toBe("Stop listening");

    // A duplicate tap must not construct a second recognizer; it stops the live one.
    await act(async () => voiceButton().click());
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0].abortCalls).toBe(1);
    expect(listeningStatus()).toBe(false);
    expect(voiceButton().textContent).toBe("Start voice entry");
  });

  it("moves a live result into Search and releases the microphone", async () => {
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    const recognition = FakeRecognition.instances[0];
    await act(async () => recognition.onresult?.({ results: [[{ transcript: "  oats  " }]] }));
    expect(probe().query).toBe("oats");
    expect(host.querySelector('[data-testid="desktop-add-mode-trigger"]')!.textContent).toBe("Search");
    expect(recognition.abortCalls).toBe(1);
    expect(listeningStatus()).toBe(false);
  });

  it("ignores results and errors from a cancelled session so stale responses never change Search", async () => {
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    const recognition = FakeRecognition.instances[0];
    // Capture the handlers before cancelling: a late callback may still fire in a real browser.
    const staleResult = recognition.onresult;
    const staleError = recognition.onerror;
    await act(async () => voiceButton().click()); // stop
    expect(recognition.abortCalls).toBe(1);

    await act(async () => staleResult?.({ results: [[{ transcript: "oats" }]] }));
    await act(async () => staleError?.());
    expect(probe().query).toBe("");
    expect(alertText()).toBeNull();
    expect(host.querySelector('[data-testid="desktop-add-mode-trigger"]')!.textContent).toBe("Voice");
  });

  it("cancels the live session when the mode switches away from Voice", async () => {
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    const recognition = FakeRecognition.instances[0];
    expect(listeningStatus()).toBe(true);

    await selectMode("Search");
    expect(recognition.abortCalls).toBe(1);
    expect(listeningStatus()).toBe(false);
    expect(probe().query).toBe("");
  });

  it("closing the dialog cancels the session and resets the transcript and error", async () => {
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    const first = FakeRecognition.instances[0];
    await act(async () => first.onerror?.());
    expect(alertText()).toBe("We couldn’t hear that. Try again or search by typing.");
    expect(first.abortCalls).toBe(1);

    // Start again, then close while listening.
    await act(async () => voiceButton().click());
    const second = FakeRecognition.instances[1];
    expect(listeningStatus()).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Close Add food"]')!.click());
    expect(second.abortCalls).toBe(1);
    expect(listeningStatus()).toBe(false);

    // Reopening shows a fresh Voice panel: no stale error, transcript or listening state.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="reopen"]')!.click());
    await selectMode("Voice");
    expect(alertText()).toBeNull();
    expect(listeningStatus()).toBe(false);
    expect(host.textContent).not.toContain("Heard:");
    expect(voiceButton().textContent).toBe("Start voice entry");
  });

  it("surfaces start() failures as an error instead of an unhandled exception", async () => {
    FakeRecognition.throwOnStart = true;
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    expect(alertText()).toBe("Voice entry couldn’t start. Try again or search by typing.");
    expect(listeningStatus()).toBe(false);
    expect(FakeRecognition.instances[0].abortCalls).toBe(0);
    // The button stays usable for a retry.
    expect(voiceButton().textContent).toBe("Start voice entry");
  });

  it("reports when the browser has no speech recognition", async () => {
    delete (window as any).SpeechRecognition;
    await mount(<Harness />);
    await selectMode("Voice");
    await act(async () => voiceButton().click());
    expect(alertText()).toBe("Voice entry isn’t supported in this browser. Type your food in Search.");
    expect(FakeRecognition.instances).toHaveLength(0);
  });
});

describe("Quick log tabs", () => {
  it("routes the desktop tabs through the mode selector, including the previously inert Search tab", async () => {
    await mount(<QuickLogHarness />);
    const panel = host.querySelector(".desktop-add-mode-panel")!;
    expect(panel.querySelector('[data-testid="ql-tab-search"]')).not.toBeNull();

    await act(async () => panel.querySelector<HTMLButtonElement>('[data-testid="ql-tab-search"]')!.click());
    expect(probe().quickLogOpen).toBe(false);
    expect(probe().searchOpen).toBe(true);
    expect(host.querySelector('[data-testid="desktop-add-mode-trigger"]')!.textContent).toBe("Search");
    expect(host.querySelector(".desktop-add-grid")).not.toBeNull();
  });

  it("works standalone too: the Search tab opens Search instead of doing nothing", async () => {
    await mount(<StandaloneQuickLog />);
    expect(probe().quickLogOpen).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="ql-tab-search"]')!.click());
    expect(probe().searchOpen).toBe(true);
  });
});
