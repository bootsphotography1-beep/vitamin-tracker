import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Widget gallery contracts for the MikeToday SwiftUI widget redesign.
 *
 * Three visual styles (Ledger, Orbit, Bands) selectable via a Style AppEnum
 * parameter on the existing TodayWidgetIntent, defaulting to Orbit.
 * The obsolete MikeMealCheckInWidget is removed. The widget extension
 * deployment target is raised to iOS 17 (AppIntents requirement); the app
 * target stays at 15.0. The snapshot adds optional calories.
 */

const WIDGETS_DIR = join(__dirname, "..", "native/ios/App/MikeWidgets");
const PBXPROJ = join(__dirname, "..", "native/ios/App/App.xcodeproj/project.pbxproj");

const readWidget = (name: string) => readFileSync(join(WIDGETS_DIR, name), "utf8");
const todayWidget = readWidget("MikeTodayWidget.swift");
const bundle = readWidget("MikeWidgetsBundle.swift");
const snapshot = readWidget("TodayWidgetSnapshot.swift");
const pbxproj = readFileSync(PBXPROJ, "utf8");

describe("widget style picker", () => {
  it("defines exactly three styles: ledger, orbit, bands", () => {
    const caseLine = todayWidget.match(/enum TodayWidgetStyle[^{]*\{\r?\n\s*case\s+([a-z]+(?:,\s*[a-z]+)*)/);
    expect(caseLine).not.toBeNull();
    const names = caseLine![1].split(",").map((s) => s.trim()).filter(Boolean);
    expect(names.sort()).toEqual(["bands", "ledger", "orbit"]);
  });

  it("wires Style as an AppEnum parameter on TodayWidgetIntent, defaulting to orbit", () => {
    expect(todayWidget).toMatch(/@Parameter\(title: "Style", default: \.orbit\)/);
    expect(todayWidget).not.toMatch(/style(: TodayWidgetStyle)?( =|:) \.ledger/);
    expect(todayWidget).toMatch(/var style: TodayWidgetStyle/);
  });

  it("carries style through the entry and provider", () => {
    expect(todayWidget).toMatch(/let style: TodayWidgetStyle/);
    expect(todayWidget).toMatch(/configuration\.style/);
  });

  it("keeps a single configurable picker entry with kind MikeToday", () => {
    const kinds = todayWidget.match(/kind: "([^"]+)"/g) ?? [];
    expect(kinds).toEqual(['kind: "MikeToday"']);
    expect(todayWidget).toMatch(/AppIntentConfiguration/);
  });

  it("supports small and medium families only", () => {
    expect(todayWidget).toMatch(/\.supportedFamilies\(\[\.systemSmall, \.systemMedium\]\)/);
    expect(todayWidget).not.toMatch(/accessoryRectangular|systemLarge|systemExtraLarge/);
  });
});

describe("every Show and Style pair fills the widget", () => {
  const body = (name: string) => todayWidget.split(new RegExp(`private (?:var|func) ${name}\\b`))[1].split(/\n    }\r?\n/)[0];

  it("sets the fill frame and the 16 pt margin once, for all layouts", () => {
    // Bands used to have neither, so its content shrank and floated mid-widget after an edit.
    expect(todayWidget).toMatch(/layout\s*\.frame\(maxWidth: \.infinity, maxHeight: \.infinity, alignment: \.topLeading\)\s*\.padding\(16\)/);
    expect(todayWidget.match(/\.padding\(16\)/g)).toHaveLength(1);
  });

  it("shows calories in Bands, and the score meter when there are none", () => {
    expect(body("bandsMiddle")).toMatch(/calorieFigure\(calories[\s\S]*else[\s\S]*bandsMeter/);
    for (const name of ["bandsBothMedium", "bandsBothSmall"]) expect(body(name)).toContain("bandsMiddle");
    for (const name of ["bandsMicroMedium", "bandsMicroSmall"]) expect(body(name)).toContain("bandsMeter");
  });

  it("spreads macro rows over the height, so rows without a target bar leave no gap", () => {
    expect(body("macroRowsStacked")).toContain("Spacer(minLength: 4)");
  });

  it("says so when no nutrient is below target, instead of leaving a hole", () => {
    expect(todayWidget).toContain("Nothing below target");
  });
});

describe("obsolete meal check-in widget removed", () => {
  it("no longer exists as a source file", () => {
    expect(() => readWidget("MikeWidgets.swift")).toThrow();
  });

  it("is not registered in the widget bundle", () => {
    expect(bundle).not.toMatch(/MikeMealCheckIn/);
    expect(bundle).toMatch(/MikeTodayWidget\(\)/);
  });

  it("has no references in the project file", () => {
    expect(pbxproj).not.toMatch(/MikeMealCheckIn/);
    expect(pbxproj).not.toMatch(/MikeWidgets\.swift/);
  });
});

describe("deployment targets", () => {
  it("raises only the widget extension to iOS 17", () => {
    // MikeWidgets extension Debug + Release configs
    const widgetConfigs = pbxproj.split("MikeWidgets/Info.plist");
    // Each occurrence of the widget Info.plist is followed by its deployment target
    for (let i = 1; i < widgetConfigs.length; i++) {
      const after = widgetConfigs[i].slice(0, 200);
      expect(after).toMatch(/IPHONEOS_DEPLOYMENT_TARGET = 17\.0/);
    }
  });

  it("preserves the app deployment target at 15.0", () => {
    const appConfigs = pbxproj.split("App/Info.plist");
    for (let i = 1; i < appConfigs.length; i++) {
      const after = appConfigs[i].slice(0, 200);
      expect(after).toMatch(/IPHONEOS_DEPLOYMENT_TARGET = 15\.0/);
    }
  });
});

describe("visual spec colors", () => {
  it("uses the specified dark palette", () => {
    // Background #191815, ink #F5F1E9, muted #B8B2A9
    expect(todayWidget).toMatch(/0x191815/);
    expect(todayWidget).toMatch(/0xF5F1E9/);
    expect(todayWidget).toMatch(/0xB8B2A9/);
    // Clay #E8A87C
    expect(todayWidget).toMatch(/0xE8A87C/);
    // Protein blue #93AEE3, carbs amber #E3B062, fat salmon #E2876F
    expect(todayWidget).toMatch(/0x93AEE3/);
    expect(todayWidget).toMatch(/0xE3B062/);
    expect(todayWidget).toMatch(/0xE2876F/);
  });

  it("provides light equivalents for every dark color", () => {
    // The theme struct must have both dark and light branches
    expect(todayWidget).toMatch(/if colorScheme == \.dark/);
    expect(todayWidget).toMatch(/static func palette\(_ colorScheme: ColorScheme\) -> WidgetTheme/);
  });
});

describe("Ledger style structure", () => {
  it("renders a 42pt score with a 20-segment meter for medium+both", () => {
    expect(todayWidget).toMatch(/size: 42, weight: \.bold/);
    expect(todayWidget).toMatch(/segmentCount: 20/);
  });

  it("uses clay for the segment meter fill", () => {
    expect(todayWidget).toMatch(/segmentMeter[\s\S]*?theme\.clay/);
  });
});

describe("Orbit style structure", () => {
  it("renders a circular progress ring with the score inside", () => {
    expect(todayWidget).toMatch(/progressRing/);
    expect(todayWidget).toMatch(/\.trim\(from: 0, to: progress\)/);
    expect(todayWidget).toMatch(/\.rotationEffect\(\.degrees\(-90\)\)/);
  });

  it("puts calories in every Orbit layout that shows macros, and falls back without them", () => {
    for (const name of ["orbitBothMedium", "orbitBothSmall", "orbitMacroMedium", "orbitMacroSmall"]) {
      const body = todayWidget.split(`private var ${name}: some View {`)[1].split("private var ")[0];
      expect(body, name).toMatch(/calorieFigure\(calories/);
      expect(body, name).toMatch(/else \{/);
    }
    expect(snapshot).toMatch(/let calories: Calories\?/);
  });

  it("uses clay for the ring stroke", () => {
    expect(todayWidget).toMatch(/\.stroke\(theme\.clay/);
  });
});

describe("Bands style structure", () => {
  it("renders a full-width top micro row and three macro columns", () => {
    // Bands medium+both has the micro row then HStack of macro columns
    expect(todayWidget).toMatch(/bandsBothMedium[\s\S]*?HStack[\s\S]*?ForEach\(macros\)/);
  });

  it("colors each macro bar by macro type", () => {
    expect(todayWidget).toMatch(/theme\.macroColor\(for: macro\.id\)/);
    expect(todayWidget).toMatch(/case "protein": return protein/);
    expect(todayWidget).toMatch(/case "carbohydrates": return carbs/);
    expect(todayWidget).toMatch(/case "totalFat": return fat/);
  });
});

describe("preserved contracts", () => {
  it("keeps the deep link to mike://today", () => {
    expect(todayWidget).toMatch(/widgetURL\(URL\(string: "mike:\/\/today"\)\)/);
  });

  it("keeps privacySensitive on score and macro values", () => {
    const privacyCount = (todayWidget.match(/\.privacySensitive\(\)/g) ?? []).length;
    expect(privacyCount).toBeGreaterThanOrEqual(6);
  });

  it("keeps the snapshot keys earlier builds wrote", () => {
    expect(snapshot).toMatch(/static let appGroup = "group\.com\.bootsphotography\.Mike"/);
    expect(snapshot).toMatch(/static let defaultsKey = "mike\.widget\.today\.v1"/);
    expect(snapshot).toMatch(/let date: String/);
    expect(snapshot).toMatch(/let cutoffHour: Int/);
    expect(snapshot).toMatch(/let updatedAt: Double/);
    expect(snapshot).toMatch(/let micro: Score/);
    expect(snapshot).toMatch(/let lowest: \[Reading\]/);
    expect(snapshot).toMatch(/let macros: \[Macro\]/);
  });

  it("handles missing data with an empty state", () => {
    expect(todayWidget).toMatch(/No food logged yet/);
    expect(todayWidget).toMatch(/Open Mike to update/);
  });

  it("preserves the cutoff-aware timeline refresh", () => {
    expect(todayWidget).toMatch(/nextDay\(after:/);
    expect(todayWidget).toMatch(/\.after\(now\.addingTimeInterval\(15 \* 60\)\)/);
  });

  it("keeps content modes micro, macro, both", () => {
    expect(todayWidget).toMatch(/case micro, macro, both/);
  });
});
