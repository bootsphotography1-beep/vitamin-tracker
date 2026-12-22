// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining } from "../src/lib/train/workout";

const training = vi.hoisted(() => ({ current: null as unknown as Record<string, unknown> }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { TrainScreen } from "../src/components/train/TrainScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

function renderTrain() {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);

  function Harness() {
    const [data, setData] = useState<Training>(() => initialTraining());
    training.current = {
      data,
      setData,
      today: "2026-12-16",
      premium: false,
      subscribed: false,
      coaching: false,
      reward: { active: false, days: 0, goal: 3, trialDays: 0, unlock: false },
      trialAvailable: true,
      page: null,
      show: vi.fn(),
      sheet: null,
      present: vi.fn(),
    };
    return <UndoToastProvider><TrainScreen /></UndoToastProvider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Train tab reselect", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("pops a pushed page back to the Train hub on mike:tab-reselect for the Train view", async () => {
    const view = renderTrain();
    try {
      await flush();
      expect(view.host.textContent).toContain("Empty workout");

      // Push History from the hub.
      act(() => {
        view.host.querySelector<HTMLButtonElement>('button[aria-label="Workout history"]')!.click();
      });
      await flush();
      expect(view.host.textContent).toContain("No past lifts yet");

      // A reselect for another tab does nothing.
      act(() => {
        window.dispatchEvent(new CustomEvent("mike:tab-reselect", { detail: { view: "diary" } }));
      });
      await flush();
      expect(view.host.textContent).toContain("No past lifts yet");

      // Reselecting Train pops to the hub.
      act(() => {
        window.dispatchEvent(new CustomEvent("mike:tab-reselect", { detail: { view: "recommendations" } }));
      });
      await flush();
      expect(view.host.textContent).toContain("Empty workout");
      expect(view.host.textContent).not.toContain("No past lifts yet");
    } finally { view.unmount(); }
  });
});
