import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { V7Intro } from "../src/components/v7/V7Intro";
import { getBuddyPrefs, setBuddyPrefs } from "../src/state/buddyStore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(onDone?: () => void): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(V7Intro, { onDone })));
  mounted = { root, host };
  return host;
}

function click(el: Element | null | undefined): void {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).click());
}

const byText = (host: HTMLElement, selector: string, text: string) =>
  Array.from(host.querySelectorAll(selector)).find((e) => e.textContent?.includes(text));

const cont = (host: HTMLElement) => byText(host, "button.v7-primary", "Continue") as HTMLButtonElement;

beforeEach(() => {
  window.localStorage.clear();
  act(() => setBuddyPrefs({ buddy: null, glp1: null, glp1Schedule: null, introDone: false }));
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  window.localStorage.clear();
});

describe("V7Intro", () => {
  it("starts on Choose your buddy with Continue disabled and the pill mark + Mike", () => {
    const host = mount();
    expect(host.querySelector("h1")?.textContent).toBe("Choose your buddy");
    expect(cont(host).disabled).toBe(true);
    expect(host.querySelector(".v7-mike-mark")?.textContent).toContain("Mike");
    expect(host.querySelector(".v7-mike-mark svg")).not.toBeNull();
    expect(host.querySelector(".v7-buddy-chip")).toBeNull();
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(3);
  });

  it("choosing Cap enables Continue, shows the buddy chip and stores the choice", () => {
    const host = mount();
    click(byText(host, '[role="radio"]', "Cap"));
    expect(cont(host).disabled).toBe(false);
    expect(host.querySelector(".v7-buddy-chip")?.textContent).toContain("Cap");
    expect(host.querySelector(".v7-mike-mark")).toBeNull();
    expect(getBuddyPrefs().buddy).toBe("cap");
    expect(JSON.parse(window.localStorage.getItem("mike.v7.buddy")!).buddy).toBe("cap");
  });

  it("Continue shows the GLP-1 question; Yes reveals the follow-up and No hides it", () => {
    const host = mount();
    click(byText(host, '[role="radio"]', "Cap"));
    click(cont(host));
    expect(host.querySelector("h1")?.textContent).toBe("Are you on any GLP-1 medications?");
    const radios = Array.from(host.querySelectorAll('.v7-choice-list[aria-label="GLP-1 medications"] [role="radio"]'));
    expect(radios.map((r) => r.querySelector(".v7-choice-title")?.textContent)).toEqual(["Yes", "No"]);
    const followup = host.querySelector(".v7-followup")!;
    expect(followup.getAttribute("data-open")).toBe("false");

    click(radios[0]);
    expect(host.querySelector(".v7-followup")!.getAttribute("data-open")).toBe("true");
    expect(getBuddyPrefs().glp1).toBe("yes");

    click(radios[1]);
    expect(host.querySelector(".v7-followup")!.getAttribute("data-open")).toBe("false");
    expect(getBuddyPrefs()).toMatchObject({ glp1: "no", glp1Schedule: null });
  });

  it("the final Continue sets introDone and calls onDone", () => {
    const onDone = vi.fn();
    const host = mount(onDone);
    click(byText(host, '[role="radio"]', "Sprig"));
    click(cont(host));
    expect(getBuddyPrefs().introDone).toBe(false);
    click(cont(host));
    expect(getBuddyPrefs().introDone).toBe(true);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
