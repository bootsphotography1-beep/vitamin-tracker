// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateCapsule } from "../src/components/canvas/DateCapsule";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";

/* The date capsule in the dashboard preview, held to the tests it was built with (d0718374). Wednesday, December 23 2026. */
let root: Root, host: HTMLElement, selected = "";
const Probe = () => { selected = useAppState().state.selectedDate; return null; };
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const label = (name: string) => $(`[aria-label="${name}"]`) as HTMLButtonElement;
const tap = (node: HTMLElement) => act(async () => node.click());
const onEdit = vi.fn();
const mount = (preview = false) => act(async () => root.render(createElement(AppStateProvider, null, createElement(Probe), createElement(DateCapsule, { preview, editing: false, onEdit }))));

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 23, 12));
  localStorage.clear();
  document.body.innerHTML = `<div class="phone-shell"><header class="app-header"><button id="profile"></button></header></div>`;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await mount();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("the date capsule", () => {
  it("names the day, steps one day at a time and stops at today", async () => {
    expect($(".dc-title").textContent).toBe("Today");
    expect($(".dc-detail").textContent).toBe("Wed, Dec 23");
    expect(label("Next day").disabled).toBe(true);
    await tap(label("Previous day"));
    expect(selected).toBe("2026-12-22");
    expect($(".dc-title").textContent).toBe("Yesterday");
    await tap(label("Previous day"));
    expect([$(".dc-title").textContent, $(".dc-detail").textContent]).toEqual(["Monday", "December 21"]);
    await tap(label("Next day"));
    expect(selected).toBe("2026-12-22");
  });

  it("keeps the folded week out of reach, and unfolds and folds it from the date", async () => {
    const date = $('[data-testid="today-date"]');
    expect($(".dc-panel").hasAttribute("inert")).toBe(true);
    await tap(date);
    expect(date.getAttribute("aria-expanded")).toBe("true");
    expect($(".dc-panel").hasAttribute("inert")).toBe(false);
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(date.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(date);
    await tap(date);
    await act(async () => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(date.getAttribute("aria-expanded")).toBe("false");
  });

  it("steps a week without folding, picks a day and folds after it, and never offers a future day", async () => {
    await tap($('[data-testid="today-date"]'));
    expect(($('[data-date="2026-12-24"]') as HTMLButtonElement).disabled).toBe(true);
    expect(label("Next week").disabled).toBe(true);
    await tap(label("Previous week"));
    expect(selected).toBe("2026-12-16");
    expect($(".dc").dataset.open).toBe("true");
    await tap($('[data-date="2026-12-14"]'));
    expect(selected).toBe("2026-12-14");
    await act(async () => void vi.advanceTimersByTime(400));
    expect($(".dc").dataset.open).toBeUndefined();
    await tap(label("Next week"));
    expect(selected).toBe("2026-12-21");
    expect(label("Next week").disabled).toBe(true);
  });

  it("sits in the phone's top bar, before the profile button, in one place only", async () => {
    const bar = $(".app-header");
    expect(bar.firstElementChild!.querySelector(".dc")).not.toBeNull();
    expect(bar.lastElementChild!.id).toBe("profile");
    expect(host.querySelector(".dc")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    expect(bar.querySelectorAll(".mike-header-slot")).toHaveLength(1);
    await tap($('[data-testid="today-edit-toggle"]'));
    expect(onEdit).toHaveBeenCalled();
  });

  it("stays out of the copy of Today that a finger drags into view", async () => {
    await mount(true);
    expect(document.querySelector(".dc")).toBeNull();
  });
});
