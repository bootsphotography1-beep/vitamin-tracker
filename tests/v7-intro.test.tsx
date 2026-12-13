import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { V7Intro } from "../src/components/v7/V7Intro";
import { getBuddyPrefs, preselectBuddy, setBuddyPrefs } from "../src/state/buddyStore";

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

  it("a preselect (the first-run splash landing on Sprig) is a real pick: outline, chip, Continue and the GLP-1 copy", () => {
    const host = mount();
    expect(cont(host).disabled).toBe(true);
    let picked = false;
    act(() => {
      picked = preselectBuddy("sprig");
    });
    expect(picked).toBe(true);
    const sprig = host.querySelector('[role="radio"][data-buddy="sprig"]')!;
    expect(sprig.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[role="radio"][data-buddy="cap"]')!.getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector(".v7-buddy-chip")?.textContent).toContain("Sprig");
    expect(host.querySelector(".v7-mike-mark")).toBeNull();
    expect(cont(host).disabled).toBe(false);
    click(cont(host));
    expect(host.querySelector("h1")?.textContent).toBe("Are you on any GLP-1 medications?");
    expect(host.querySelector(".v7-intro-sub")?.textContent).toContain("This helps Sprig tailor");
  });

  it("a preselect never replaces a tap, and a tap after it wins", () => {
    const host = mount();
    click(byText(host, '[role="radio"]', "Ringo"));
    act(() => {
      expect(preselectBuddy("sprig")).toBe(false);
    });
    expect(getBuddyPrefs().buddy).toBe("ringo");
    expect(host.querySelector('[role="radio"][data-buddy="ringo"]')!.getAttribute("aria-checked")).toBe("true");
    act(() => setBuddyPrefs({ buddy: null }));
    act(() => {
      preselectBuddy("sprig");
    });
    click(byText(host, '[role="radio"]', "Cap"));
    expect(getBuddyPrefs().buddy).toBe("cap");
    expect(host.querySelector(".v7-buddy-chip")?.textContent).toContain("Cap");
  });

  it("only Sprig's card carries the limbless core art, hidden until the splash hands him over", () => {
    const host = mount();
    expect(host.querySelectorAll('[data-buddy="sprig"] img.v7-art-core')).toHaveLength(2);
    expect(host.querySelectorAll('[data-buddy="cap"] img.v7-art-core, [data-buddy="ringo"] img.v7-art-core')).toHaveLength(0);
    expect(host.querySelectorAll('[data-buddy="sprig"] img.v7-art-full')).toHaveLength(2);
  });
});
