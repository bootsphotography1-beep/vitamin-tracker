import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResumeCard } from "../src/components/firstmeal/ResumeCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* "Finish logging your meal / Saved for later" on a fresh Today (build 152): choosing a meal slot in the first-meal
 * walkthrough starts a draft with no foods, and skipping kept it, so Today said "0 foods in your draft". An empty draft
 * has nothing to finish: no card. A draft with a food still shows it. */

const state = vi.hoisted(() => ({ draft: null as null | { meal: string; date: string; rows: unknown[] } }));
vi.mock("../src/state/useFirstMeal", () => ({
  useFirstMeal: () => ({ draft: state.draft, view: { kind: "diary" }, resumeDraft: () => undefined }),
}));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => { state.draft = null; });
afterEach(() => { if (root) act(() => root!.unmount()); host?.remove(); root = null; host = null; });

function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ResumeCard)));
  return host;
}

describe("Finish logging your meal reminder", () => {
  it("is not shown for a draft with no foods", () => {
    state.draft = { meal: "breakfast", date: "2026-12-13", rows: [] };
    expect(mount().querySelector('[data-testid="fm-resume"]')).toBeNull();
  });

  it("is shown for a draft with a food", () => {
    state.draft = { meal: "breakfast", date: "2026-12-13", rows: [{}] };
    const h = mount();
    expect(h.querySelector('[data-testid="fm-resume-status"]')?.textContent).toMatch(/1 food in your draft/);
  });
});
