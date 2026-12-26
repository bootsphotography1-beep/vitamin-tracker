// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { initialTraining, type Training } from "../src/lib/train/workout";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training; setData: (u: Training | ((o: Training) => Training)) => void;
  show: (p: string) => void; page: null; today: string; coaching: boolean;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { ExercisePicker } from "../src/components/train/Exercises";

type PickerProps = Parameters<typeof ExercisePicker>[0];

function renderPicker(props: PickerProps) {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const base = initialTraining();

  function Harness() {
    const [data, setData] = useState<Training>({ ...base, settings: { ...base.settings, unit: "kg" } });
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      show: vi.fn(),
      page: null,
      today: "2026-12-15",
      coaching: false,
    };
    return <UndoToastProvider><ExercisePicker {...props} /></UndoToastProvider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    data: () => training.current.data,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function buttonByText(scope: HTMLElement, text: string): HTMLButtonElement {
  const buttons = [...scope.querySelectorAll<HTMLButtonElement>("button")];
  const found = buttons.find(b => b.textContent?.trim() === text) ?? buttons.find(b => b.textContent?.includes(text));
  if (!found) throw new Error("No button containing: " + text);
  return found;
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

const searchInput = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[aria-label="Search exercises"]');
const rowByName = (host: HTMLElement, name: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

describe("Exercise picker search + custom exercise", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("filters by name, muscle and equipment, case/diacritic-insensitive, and clears", async () => {
    const view = renderPicker({ confirmAdd: vi.fn() });
    try {
      await flush();
      const input = searchInput(view.host);
      expect(input).toBeTruthy();
      expect(view.host.querySelector(".tr-picker-search-icon")).toBeTruthy();
      expect(view.host.querySelector('button[aria-label="Clear search"]')).toBeNull();

      // Diacritics + case + multi-token name search.
      setInputValue(input!, "LÉG PRÉSS");
      await flush();
      expect(rowByName(view.host, "Leg press")).toBeTruthy();
      expect(rowByName(view.host, "Plank")).toBeNull();
      expect(view.host.querySelector(".tr-picker-count")?.textContent).toMatch(/^\d+ exercises/);
      expect(view.host.querySelector('button[aria-label="Clear search"]')).toBeTruthy();

      act(() => { view.host.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!.click(); });
      await flush();
      expect(input!.value).toBe("");
      expect(rowByName(view.host, "Plank")).toBeTruthy();

      // A single match reads "1 exercise", not "1 exercises".
      setInputValue(input!, "bent-over");
      await flush();
      expect(view.host.querySelector(".tr-picker-count")?.textContent).toMatch(/^1 exercise(?!s)/);

      // Muscle search (friendly label values match catalog muscles).
      setInputValue(input!, "glutes");
      await flush();
      expect(rowByName(view.host, "Leg press")).toBeTruthy();
      expect(rowByName(view.host, "Plank")).toBeNull();

      // Equipment search.
      setInputValue(input!, "machine");
      await flush();
      expect(rowByName(view.host, "Leg press")).toBeTruthy();
      expect(rowByName(view.host, "Plank")).toBeNull();
    } finally { view.unmount(); }
  });

  it("does not scan workout history again on each keystroke", () => {
    const view = renderPicker({ confirmAdd: vi.fn() });
    try {
      const sessions = view.data().sessions;
      const scan = vi.spyOn(sessions, "filter");
      for (const q of ["l", "le", "leg", "leg p"]) setInputValue(searchInput(view.host)!, q);
      expect(rowByName(view.host, "Leg press")).toBeTruthy();
      expect(scan).not.toHaveBeenCalled();
      scan.mockRestore();
    } finally { view.unmount(); }
  });

  it("adds a custom exercise from the empty state into the multi-select selection", async () => {
    const confirmAdd = vi.fn();
    const view = renderPicker({ confirmAdd });
    try {
      await flush();
      setInputValue(searchInput(view.host)!, "Sled push");
      await flush();
      expect(view.host.textContent).toContain("No exercises match \u201CSled push\u201D");

      act(() => { view.host.querySelector<HTMLButtonElement>('button[aria-label="+ Custom exercise"]')!.click(); });
      await flush();
      const nameInput = view.host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      expect(nameInput).toBeTruthy();
      expect(nameInput!.value).toBe("Sled push");

      const addButton = () => buttonByText(view.host, "Add exercise");
      setInputValue(nameInput!, "");
      await flush();
      expect(addButton().disabled).toBe(true);
      setInputValue(nameInput!, "   ");
      await flush();
      expect(addButton().disabled).toBe(true);
      setInputValue(nameInput!, "Sled push");
      await flush();
      expect(addButton().disabled).toBe(false);

      // Muscle and equipment are two dropdowns (no chip walls), defaulting to Chest / Barbell.
      expect(view.host.querySelector(".tr-picker-chip")).toBeNull();
      const muscleBtn = view.host.querySelector<HTMLButtonElement>('button[aria-label="Main muscle"]')!;
      const gearBtn = view.host.querySelector<HTMLButtonElement>('button[aria-label="Equipment"]')!;
      expect(muscleBtn.textContent).toBe("Chest");
      expect(gearBtn.textContent).toBe("Barbell");
      expect(view.host.querySelector('[role="menu"]')).toBeNull();

      act(() => { muscleBtn.click(); });
      await flush();
      expect(muscleBtn.getAttribute("aria-expanded")).toBe("true");
      const muscleMenu = view.host.querySelector<HTMLElement>('[role="menu"][aria-label="Main muscle"]')!;
      expect(muscleMenu.getAttribute("data-state")).toBe("open");
      expect(muscleMenu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(14);
      act(() => { [...muscleMenu.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Quads")!.click(); });
      await flush();
      expect(muscleBtn.textContent).toBe("Quads");
      expect(muscleBtn.getAttribute("aria-expanded")).toBe("false");
      // The closing menu stays mounted briefly to animate out, then unmounts.
      expect(view.host.querySelector('.tr-menu[data-state="closed"]')).toBeTruthy();
      await flush(200);
      expect(view.host.querySelector(".tr-menu")).toBeNull();

      act(() => { gearBtn.click(); });
      await flush();
      const gearMenu = view.host.querySelector<HTMLElement>('[role="menu"][aria-label="Equipment"]')!;
      expect(gearMenu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(12);
      act(() => { [...gearMenu.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Machine")!.click(); });
      await flush(200);
      expect(gearBtn.textContent).toBe("Machine");
      act(() => { addButton().click(); });
      await flush();

      const custom = view.data().customExercises ?? [];
      expect(custom).toHaveLength(1);
      expect(custom[0]).toMatchObject({ name: "Sled push", primary: ["quads"], equipment: ["machine"] });
      expect(custom[0]!.id.startsWith("custom-")).toBe(true);
      expect(confirmAdd).not.toHaveBeenCalled();

      // Selected exactly like tapping its catalog row, with the Custom caption.
      const row = rowByName(view.host, "Sled push");
      expect(row).toBeTruthy();
      expect(row!.getAttribute("data-selected")).toBe("true");
      expect(row!.textContent).toContain("Custom");

      act(() => { buttonByText(view.host, "Add 1 exercise").click(); });
      await flush();
      expect(confirmAdd).toHaveBeenCalledWith([custom[0]!.id]);
    } finally { view.unmount(); }
  });

  it("chooses a custom exercise in a swap (choose) picker", async () => {
    const choose = vi.fn();
    const view = renderPicker({ choose, original: "leg-press" });
    try {
      await flush();
      setInputValue(searchInput(view.host)!, "Belt squat deluxe");
      await flush();
      act(() => { view.host.querySelector<HTMLButtonElement>('button[aria-label="+ Custom exercise"]')!.click(); });
      await flush();
      const nameInput = view.host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      expect(nameInput!.value).toBe("Belt squat deluxe");
      act(() => { buttonByText(view.host, "Add exercise").click(); });
      await flush();

      expect(choose).toHaveBeenCalledTimes(1);
      const id = choose.mock.calls[0]![0] as string;
      expect(id.startsWith("custom-")).toBe(true);
      expect(view.data().customExercises?.map(e => e.id)).toEqual([id]);
      expect(view.data().customExercises?.[0]!.name).toBe("Belt squat deluxe");
    } finally { view.unmount(); }
  });
});
