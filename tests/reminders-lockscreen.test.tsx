import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { RemindersScreen } from "../src/components/RemindersScreen";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      createElement(AppStateProvider, null,
        createElement(AuthProvider, null,
          createElement(ReminderProvider, null, createElement(RemindersScreen)),
        ),
      ),
    );
  });
  return { host, root };
}

describe("reminders lockscreen", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders lockscreen preview and private toggle default on", () => {
    const { host } = mount();
    expect(host.querySelector('[data-testid="mike-lockscreen-preview"]')).toBeTruthy();
    const toggle = host.querySelector('[data-testid="lockscreen-privacy-toggle"]') as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });
});
