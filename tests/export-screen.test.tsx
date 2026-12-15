import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DataExportPanel } from "../src/components/DataExportPanel";
import { formatExportRangeLabel } from "../src/lib/dataExport";
import { todayKey } from "../src/lib/dates";
import { DEFAULT_NUTRITION_PROFILE } from "../src/lib/nutrientReference";
import { resetDockVisibilityForTests } from "../src/lib/dockVisibility";
import { defaultState, STORAGE_KEY } from "../src/lib/storage";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  if (mounted) {
    act(() => {
      mounted!.root.unmount();
    });
  }
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function Providers({ children }: { children: ReactNode }) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, children));
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function button(host: HTMLElement, testId: string): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
  expect(el).not.toBeNull();
  return el!;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  document.body.innerHTML = "";
  resetDockVisibilityForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mountPanel() {
  return mount(
    createElement(
      Providers,
      null,
      createElement(DataExportPanel, {
        profile: DEFAULT_NUTRITION_PROFILE,
        onUpdateProfile: vi.fn(),
        onBack: vi.fn(),
      }),
    ),
  );
}

describe("Export screen (Figma 303:6879 / 304:7168)", () => {
  it("matches the design's starting state: last 30 days, 4 of 5, Spreadsheet chosen", () => {
    const host = mountPanel();

    const panel = host.querySelector('[data-testid="data-export-panel"]')!;
    expect(panel.classList.contains("mo-page")).toBe(true);
    expect(panel.querySelector("h1")!.textContent).toBe("Export");
    expect(host.textContent).toContain("Range");
    expect(host.textContent).toContain("Include");
    expect(host.textContent).toContain("Format");

    // Range row: calendar icon, "Dates", the actual default dates, arrow.
    const rangeRow = button(host, "export-range-row");
    expect(rangeRow.textContent).toContain("Dates");
    expect(rangeRow.textContent).toContain(formatExportRangeLabel("30d", todayKey()));

    // Include: 4 of 5, Weight the only one off.
    expect(host.textContent).toContain("4 of 5");
    for (const id of ["food-diary", "daily-totals", "nutrients", "meals-and-my-foods"]) {
      expect(button(host, `export-include-${id}`).getAttribute("aria-pressed")).toBe("true");
    }
    expect(button(host, "export-include-weight").getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain("Vitamins, minerals and electrolytes");

    // Format: Spreadsheet (.csv) chosen.
    expect(button(host, "export-format-csv").getAttribute("aria-pressed")).toBe("true");
    expect(button(host, "export-format-backup").getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain("Opens in Numbers, Excel or Sheets");
    expect(host.textContent).toContain("Restores everything into Mike");

    // Restore stays available as a quiet row, and the Export pill is enabled.
    expect(button(host, "import-json-btn").textContent).toContain("Restore from backup");
    expect(host.querySelector('[data-testid="restore-file-input"]')).not.toBeNull();
    expect(button(document.body, "export-submit").textContent).toBe("Export");
    expect(button(document.body, "export-submit").disabled).toBe(false);
  });

  it("toggles Include rows, updates the count, and disables Export at 0 of 5", () => {
    const host = mountPanel();

    click(button(host, "export-include-weight"));
    expect(host.textContent).toContain("5 of 5");
    expect(button(host, "export-include-weight").getAttribute("aria-pressed")).toBe("true");

    for (const id of ["food-diary", "daily-totals", "nutrients", "weight", "meals-and-my-foods"]) {
      click(button(host, `export-include-${id}`));
    }
    expect(host.textContent).toContain("0 of 5");
    expect(button(document.body, "export-submit").disabled).toBe(true);

    click(button(host, "export-include-food-diary"));
    expect(host.textContent).toContain("1 of 5");
    expect(button(document.body, "export-submit").disabled).toBe(false);
  });

  it("choosing Full backup dims and disables Range and Include, with a footnote", () => {
    const host = mountPanel();

    click(button(host, "export-format-backup"));
    expect(button(host, "export-format-backup").getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("A full backup always includes everything");
    expect(button(host, "export-range-row").disabled).toBe(true);
    for (const id of ["food-diary", "daily-totals", "nutrients", "weight", "meals-and-my-foods"]) {
      expect(button(host, `export-include-${id}`).disabled).toBe(true);
    }
    // Include does not apply to a backup, so Export stays enabled.
    expect(button(document.body, "export-submit").disabled).toBe(false);

    click(button(host, "export-format-csv"));
    expect(host.textContent).not.toContain("A full backup always includes everything");
    expect(button(host, "export-range-row").disabled).toBe(false);
    expect(button(host, "export-include-weight").disabled).toBe(false);
  });

  it("opens the range picker from Dates and applies the chosen preset", () => {
    const host = mountPanel();
    const today = todayKey();

    click(button(host, "export-range-row"));
    // The sheet portals to <body>, outside the page.
    const picker = document.querySelector('[data-testid="export-range-picker"]');
    expect(picker).not.toBeNull();
    expect(picker!.textContent).toContain("Last 7 days");
    expect(picker!.textContent).toContain("Last 90 days");
    expect(picker!.textContent).toContain("All time");

    click(button(document.body, "export-range-option-7d"));
    expect(document.querySelector('[data-testid="export-range-picker"]')).toBeNull();
    expect(button(host, "export-range-row").textContent).toContain(formatExportRangeLabel("7d", today));

    // Cancel leaves the range as it was.
    click(button(host, "export-range-row"));
    click(document.querySelector('[data-testid="mo-sheet-cancel"]'));
    expect(document.querySelector('[data-testid="export-range-picker"]')).toBeNull();
    expect(button(host, "export-range-row").textContent).toContain(formatExportRangeLabel("7d", today));

    click(button(host, "export-range-row"));
    click(button(document.body, "export-range-option-all"));
    expect(button(host, "export-range-row").textContent).toContain("All time");
  });

  it("exports the spreadsheet through the share bridge with the preset filename", async () => {
    const shareFile = vi.fn(async () => ({ shared: true }));
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      Plugins: { MikeShare: { shareFile } },
    };
    const host = mountPanel();

    await act(async () => {
      button(document.body, "export-submit").click();
      await Promise.resolve();
    });

    expect(shareFile).toHaveBeenCalledTimes(1);
    const sent = shareFile.mock.calls[0][0];
    expect(sent.filename).toMatch(/^mike-diary-last-30d-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(sent.mimeType).toBe("text/csv;charset=utf-8");
    expect(sent.content).toContain("food_name,brand,source,grams,amount,unit");
    expect(host.querySelector('[data-testid="export-status"]')!.textContent).toBe("Spreadsheet ready.");
  });

  it("exports the full backup unchanged when that format is chosen", async () => {
    const shareFile = vi.fn(async () => ({ shared: true }));
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      Plugins: { MikeShare: { shareFile } },
    };
    const host = mountPanel();

    click(button(host, "export-format-backup"));
    await act(async () => {
      button(document.body, "export-submit").click();
      await Promise.resolve();
    });

    expect(shareFile).toHaveBeenCalledTimes(1);
    const sent = shareFile.mock.calls[0][0];
    expect(sent.filename).toMatch(/^mike-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(sent.mimeType).toBe("application/json");
    const parsed = JSON.parse(sent.content) as { app: string; schemaVersion: number };
    expect(parsed.app).toBe("mike");
    expect(parsed.schemaVersion).toBe(1);
    expect(host.querySelector('[data-testid="export-status"]')!.textContent).toBe("Full backup exported.");
  });
});
