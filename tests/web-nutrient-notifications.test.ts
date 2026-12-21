import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askBrowserPermission, browserPermission, scheduleBrowserNudge } from "../src/lib/webNutrientNotifications";

const delivered: BrowserNote[] = [];
class BrowserNote {
  static permission: NotificationPermission = "default";
  static requestPermission = vi.fn(async () => "granted" as const);
  onclick?: () => void;
  close = vi.fn();
  constructor(readonly title: string, readonly options: NotificationOptions) {
    delivered.push(this);
  }
}

function planned() {
  return { id: "n0123", fireAt: new Date(Date.now() + 1000).toISOString(), title: "Mike", body: "A food idea" };
}

describe("browser nutrient alerts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("Notification", BrowserNote);
    vi.stubGlobal("isSecureContext", true);
    BrowserNote.permission = "default";
    BrowserNote.requestPermission.mockClear();
    delivered.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("only asks for undecided permission on a secure origin", async () => {
    expect(browserPermission()).toBe("default");
    expect(BrowserNote.requestPermission).not.toHaveBeenCalled();
    expect(await askBrowserPermission()).toBe("granted");
    BrowserNote.permission = "denied";
    expect(await askBrowserPermission()).toBe("denied");
    vi.stubGlobal("isSecureContext", false);
    expect(await askBrowserPermission()).toBeNull();
    expect(BrowserNote.requestPermission).toHaveBeenCalledOnce();
  });

  it("delivers only the planned copy and opens the saved note on click", () => {
    BrowserNote.permission = "granted";
    const onOpen = vi.fn();
    const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
    const request = planned();
    scheduleBrowserNudge(request, onOpen);
    vi.advanceTimersByTime(999);
    expect(delivered).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].title).toBe(request.title);
    expect(delivered[0].options).toEqual({ body: request.body, tag: "mike-nutrient", silent: true });
    expect(onOpen).not.toHaveBeenCalled();
    delivered[0].onclick?.();
    expect(delivered[0].close).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(request.id);
  });

  it("drops cancelled requests and checks access again at delivery", () => {
    BrowserNote.permission = "granted";
    const cancel = scheduleBrowserNudge(planned(), vi.fn());
    cancel?.();
    vi.advanceTimersByTime(1000);
    scheduleBrowserNudge(planned(), vi.fn());
    BrowserNote.permission = "denied";
    vi.advanceTimersByTime(1000);
    expect(delivered).toHaveLength(0);
  });

  it("does not replay a stale alert after the tab wakes", () => {
    BrowserNote.permission = "granted";
    scheduleBrowserNudge(planned(), vi.fn());
    vi.setSystemTime(Date.now() + 60_000);
    vi.advanceTimersByTime(1000);
    expect(delivered).toHaveLength(0);
  });
});
