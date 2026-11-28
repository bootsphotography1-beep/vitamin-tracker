import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MikeCustomizationProvider } from "../src/state/MikeCustomizationContext";
import { GemIcon, MikeWardrobeScreen } from "../src/components/MikeWardrobeScreen";
import { MikeMascot } from "../src/components/motion/MikeMascot";
import { loadState, saveState } from "../src/lib/mikeCustomization";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const unmount: Array<() => void> = [];
function mount(content: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(content));
  unmount.push(() => { act(() => root.unmount()); host.remove(); });
  return host;
}
beforeEach(() => localStorage.clear());
afterEach(() => unmount.splice(0).forEach((d) => d()));

describe("mike wardrobe ui", () => {
  it("renders balance and cosmetic cards", () => {
    const host = mount(
      <MikeCustomizationProvider>
        <MikeWardrobeScreen onBack={() => {}} />
      </MikeCustomizationProvider>,
    );
    expect(host.querySelector('[data-testid="wardrobe-gem-balance"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mike-goals-list"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-testid^="cosmetic-card-"]').length).toBeGreaterThan(0);
  });

  it("gem icon renders", () => {
    const host = mount(<GemIcon />);
    expect(host.querySelector("svg")).not.toBeNull();
  });

  it("equips the chosen colorway and unlocks glasses across every live Mike", () => {
    saveState({ ...loadState(), gems: 45 });
    const host = mount(
      <MikeCustomizationProvider>
        <MikeMascot className="test-global-mike" />
        <MikeWardrobeScreen />
      </MikeCustomizationProvider>,
    );
    const mike = host.querySelector(".test-global-mike")!;
    const ember = host.querySelector<HTMLButtonElement>('[data-testid="cosmetic-card-ember"] button')!;
    act(() => ember.click());
    expect(mike.querySelector('[data-mike-part="body-left"]')?.getAttribute("fill")).toBe("#E85D4A");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="wardrobe-tab-glasses"]')!.click());
    const square = host.querySelector<HTMLButtonElement>('[data-testid="cosmetic-card-square"] button')!;
    act(() => square.click());
    expect(loadState().gems).toBe(0);
    expect(loadState().appearance.glassesId).toBe("square");
    expect(mike.querySelectorAll('[data-mike-glasses="square"] rect')).toHaveLength(2);
    expect(square.textContent).toBe("Equipped");
  });

  it("previews each accessory and shades without changing the equipped look", () => {
    const host = mount(
      <>
        <MikeMascot className="test-shades" appearanceOverride={{ glassesId: "shades", accessoryId: "headband" }} />
        <MikeMascot className="test-hat" appearanceOverride={{ accessoryId: "chef-hat" }} />
        <MikeMascot className="test-sprout" appearanceOverride={{ accessoryId: "golden-leaf" }} />
      </>,
    );
    expect(host.querySelector('.test-shades [data-mike-glasses="shades"] g')?.getAttribute("fill")).toBe("#173A4A");
    expect(host.querySelectorAll('.test-shades [data-mike-accessory="headband"] path')).toHaveLength(2);
    expect(host.querySelector('.test-hat [data-mike-accessory="chef-hat"] path')).not.toBeNull();
    expect(host.querySelector('.test-sprout [data-mike-part="sprout"] path[fill="#F7C45F"]')).not.toBeNull();
    expect(loadState().appearance.accessoryId).toBe("sprout");
  });
});
