// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SetKeypad } from "../src/components/train/SetKeypad";

/** A small logger page: controlled weight/reps cells validating like Workout.tsx,
 *  with the pad as the last in-flow row. */
function Harness() {
  const [weight, setWeight] = useState("30");
  const [weight2, setWeight2] = useState("");
  const [reps, setReps] = useState("");
  const [reps2, setReps2] = useState("");
  const weightChange = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value.replace(",", ".");
    if (/^\d{0,4}(\.\d{0,3})?$/.test(v)) set(v);
  };
  const repsChange = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(e.target.value.replace(/\D/g, "").slice(0, 3));
  return <div className="tr tr-logger">
    <div className="tr-scroll">
      <div className="tr-set">
        <label><input data-set-keypad="decimal" inputMode="none" aria-label="Weight 1"
          value={weight} onChange={weightChange(setWeight)}/></label>
        <label><input data-set-keypad="decimal" inputMode="none" aria-label="Weight 2"
          value={weight2} onChange={weightChange(setWeight2)}/></label>
        <input data-set-keypad="integer" inputMode="none" aria-label="Reps 1"
          value={reps} onChange={repsChange(setReps)}/>
        <input data-set-keypad="integer" inputMode="none" aria-label="Reps 2"
          value={reps2} onChange={repsChange(setReps2)}/>
      </div>
    </div>
    <SetKeypad/>
  </div>;
}

/** Same page, but the middle field sits inside an inert wrapper. */
function InertHarness() {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [c, setC] = useState("");
  const repsChange = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(e.target.value.replace(/\D/g, "").slice(0, 3));
  return <div className="tr tr-logger">
    <div className="tr-scroll">
      <input data-set-keypad="integer" inputMode="none" aria-label="Field A" value={a} onChange={repsChange(setA)}/>
      <div {...{ inert: "" }}>
        <input data-set-keypad="integer" inputMode="none" aria-label="Field B" value={b} onChange={repsChange(setB)}/>
      </div>
      <input data-set-keypad="integer" inputMode="none" aria-label="Field C" value={c} onChange={repsChange(setC)}/>
    </div>
    <SetKeypad/>
  </div>;
}

function render(element: React.ReactElement): { root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(element); });
  return { root, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

const pad = () => document.querySelector<HTMLElement>('[data-testid="workout-keypad"]')!;
const key = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const byLabel = <T extends Element = HTMLElement>(label: string) =>
  document.querySelector<T>(`[aria-label="${label}"]`)!;

/** A finger tap: pointerdown (which acts) followed by the click it produces. */
function tapKey(id: string) {
  const el = key(id);
  act(() => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("SetKeypad", () => {
  beforeEach(() => {
    const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("opens on focus and closes on Done", () => {
    const view = render(<Harness/>);
    try {
      expect(pad().dataset.open).toBe("false");
      act(() => byLabel<HTMLInputElement>("Weight 1").focus());
      expect(pad().dataset.open).toBe("true");
      act(() => key("keypad-done").click());
      expect(pad().dataset.open).toBe("false");
      expect(document.activeElement).toBe(document.body);
    } finally { view.unmount(); }
  });

  it("types digits into the focused field", () => {
    const view = render(<Harness/>);
    try {
      const reps = byLabel<HTMLInputElement>("Reps 1");
      act(() => reps.focus());
      tapKey("keypad-key-1");
      tapKey("keypad-key-0");
      expect(reps.value).toBe("10");
    } finally { view.unmount(); }
  });

  it("replaces an existing value on the first digit, then appends", () => {
    const view = render(<Harness/>);
    try {
      const weight = byLabel<HTMLInputElement>("Weight 1");
      act(() => weight.focus());
      expect(weight.dataset.keypadFresh).toBe("true");
      tapKey("keypad-key-4");
      expect(weight.value).toBe("4");
      expect(weight.dataset.keypadFresh).toBeUndefined();
      tapKey("keypad-key-2");
      expect(weight.value).toBe("42");
    } finally { view.unmount(); }
  });

  it("allows the dot only on decimal fields that do not have one", () => {
    const view = render(<Harness/>);
    try {
      const weight = byLabel<HTMLInputElement>("Weight 1");
      act(() => weight.focus());
      expect(key("keypad-key-dot").getAttribute("aria-disabled")).toBe("false");
      // Fresh field: the dot starts a new "0.".
      tapKey("keypad-key-dot");
      expect(weight.value).toBe("0.");
      expect(key("keypad-key-dot").getAttribute("aria-disabled")).toBe("true");
      // Empty decimal field: the dot gives "0.".
      const weight2 = byLabel<HTMLInputElement>("Weight 2");
      act(() => weight2.focus());
      tapKey("keypad-key-dot");
      expect(weight2.value).toBe("0.");
      // Integer field: the dot is disabled.
      act(() => byLabel<HTMLInputElement>("Reps 1").focus());
      expect(key("keypad-key-dot").getAttribute("aria-disabled")).toBe("true");
    } finally { view.unmount(); }
  });

  it("deletes with backspace", () => {
    const view = render(<Harness/>);
    try {
      const weight = byLabel<HTMLInputElement>("Weight 1");
      act(() => weight.focus());
      // Fresh: backspace removes the last character and clears fresh.
      tapKey("keypad-key-backspace");
      expect(weight.value).toBe("3");
      expect(weight.dataset.keypadFresh).toBeUndefined();
      tapKey("keypad-key-backspace");
      expect(weight.value).toBe("");
    } finally { view.unmount(); }
  });

  it("leaves the value when the field's validation rejects a digit", () => {
    const view = render(<Harness/>);
    try {
      const weight = byLabel<HTMLInputElement>("Weight 1");
      act(() => weight.focus());
      tapKey("keypad-key-1");
      tapKey("keypad-key-2");
      tapKey("keypad-key-3");
      tapKey("keypad-key-4");
      expect(weight.value).toBe("1234");
      // A fifth digit fails /^\d{0,4}(\.\d{0,3})?$/ and the value stays.
      tapKey("keypad-key-5");
      expect(weight.value).toBe("1234");
    } finally { view.unmount(); }
  });

  it("moves to the next field with Next and disables it on the last", () => {
    const view = render(<Harness/>);
    try {
      act(() => byLabel<HTMLInputElement>("Weight 1").focus());
      const next = key("keypad-next") as HTMLButtonElement;
      expect(next.getAttribute("aria-disabled")).toBe("false");
      act(() => next.click());
      expect(document.activeElement).toBe(byLabel("Weight 2"));
      act(() => next.click());
      expect(document.activeElement).toBe(byLabel("Reps 1"));
      act(() => byLabel<HTMLInputElement>("Reps 2").focus());
      expect(key("keypad-next").getAttribute("aria-disabled")).toBe("true");
    } finally { view.unmount(); }
  });

  it("keeps focus on the input while keys are pressed", () => {
    const view = render(<Harness/>);
    try {
      const weight = byLabel<HTMLInputElement>("Weight 1");
      act(() => weight.focus());
      act(() => {
        key("keypad-key-5").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      });
      expect(document.activeElement).toBe(weight);
      tapKey("keypad-key-6");
      expect(document.activeElement).toBe(weight);
    } finally { view.unmount(); }
  });

  it("types one digit for a pointerdown followed by a click", () => {
    const view = render(<Harness/>);
    try {
      const reps = byLabel<HTMLInputElement>("Reps 1");
      act(() => reps.focus());
      tapKey("keypad-key-7");
      expect(reps.value).toBe("7");
      // A click with no pointerdown (VoiceOver, element.click()) still types.
      act(() => key("keypad-key-8").click());
      expect(reps.value).toBe("78");
    } finally { view.unmount(); }
  });

  it("skips inert fields", () => {
    const view = render(<InertHarness/>);
    try {
      // Focusing a field inside [inert] does not open the pad.
      act(() => byLabel<HTMLInputElement>("Field B").focus());
      expect(pad().dataset.open).toBe("false");
      // Next jumps from A to C, skipping the inert field.
      act(() => byLabel<HTMLInputElement>("Field A").focus());
      expect(pad().dataset.open).toBe("true");
      act(() => (key("keypad-next") as HTMLButtonElement).click());
      expect(document.activeElement).toBe(byLabel("Field C"));
    } finally { view.unmount(); }
  });

  it("never turns a key into a disabled button, which would end the press on iOS", () => {
    const view = render(<Harness/>);
    try {
      act(() => byLabel<HTMLInputElement>("Weight 2").focus());
      tapKey("keypad-key-dot");
      expect(byLabel<HTMLInputElement>("Weight 2").value).toBe("0.");
      tapKey("keypad-key-dot");
      expect(byLabel<HTMLInputElement>("Weight 2").value).toBe("0.");
      expect(pad().querySelectorAll("button:disabled").length).toBe(0);
    } finally { view.unmount(); }
  });

  it("keeps a decimal going when the press takes focus from the field", async () => {
    const view = render(<Harness/>);
    try {
      const weight = byLabel<HTMLInputElement>("Weight 1");
      act(() => weight.focus());
      for (const id of ["1", "3", "5", "dot"]) tapKey(`keypad-key-${id}`);
      await act(async () => { weight.blur(); await new Promise(done => setTimeout(done, 5)); });
      expect(document.activeElement).toBe(weight);
      expect(pad().dataset.open).toBe("true");
      tapKey("keypad-key-5");
      expect(weight.value).toBe("135.5");
      // A touch outside the pad ends that.
      act(() => { document.querySelector(".tr-scroll")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
      await act(async () => { weight.blur(); await new Promise(done => setTimeout(done, 5)); });
      expect(pad().dataset.open).toBe("false");
    } finally { view.unmount(); }
  });

  it("leaves on Done's click, not on its press", () => {
    const view = render(<Harness/>);
    try {
      act(() => byLabel<HTMLInputElement>("Weight 1").focus());
      act(() => { key("keypad-done").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
      expect(pad().dataset.open).toBe("true");
      act(() => { key("keypad-done").dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      expect(pad().dataset.open).toBe("false");
    } finally { view.unmount(); }
  });
});
