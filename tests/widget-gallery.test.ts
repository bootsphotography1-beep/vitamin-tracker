import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RING_SHAPE } from "../src/components/micronutrientGaugeGeometry";
import { MACRO_COLORS } from "../src/lib/macroColors";

/**
 * Widget gallery contracts for the MikeToday SwiftUI widget.
 *
 * One design, Paper Light: the macros beside Today's micronutrient score ring, in small, medium and large.
 * The only setting is Show (Micronutrients / Macronutrients / Both). The obsolete MikeMealCheckInWidget is
 * removed. The widget extension deployment target is iOS 17 (AppIntents requirement); the app target stays
 * at 15.0. The snapshot adds optional calories, ring families and each nutrient's family.
 */

const WIDGETS_DIR = join(__dirname, "..", "native/ios/App/MikeWidgets");
const PBXPROJ = join(__dirname, "..", "native/ios/App/App.xcodeproj/project.pbxproj");

const readWidget = (name: string) => readFileSync(join(WIDGETS_DIR, name), "utf8").replace(/\r\n/g, "\n");
const todayWidget = readWidget("MikeTodayWidget.swift");
/** The Today widget alone: the Water widget shares the file. */
const today = todayWidget.split("// MARK: - Color helper")[0];
const readStyles = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
const bundle = readWidget("MikeWidgetsBundle.swift");
const snapshot = readWidget("TodayWidgetSnapshot.swift");
const pbxproj = readFileSync(PBXPROJ, "utf8");

describe("one design, three sizes", () => {
  const body = (name: string) => today.split(new RegExp(`private var ${name}: some View \\{`))[1]?.split(/\n    }\n/)[0] ?? "";

  it("keeps a single configurable picker entry with kind MikeToday", () => {
    expect(today.match(/kind: "([^"]+)"/g)).toEqual(['kind: "MikeToday"']);
    expect(today).toMatch(/AppIntentConfiguration/);
  });

  it("supports small, medium and large", () => {
    expect(today).toMatch(/\.supportedFamilies\(\[\.systemSmall, \.systemMedium, \.systemLarge\]\)/);
    expect(today).not.toMatch(/accessoryRectangular|systemExtraLarge/);
  });

  it("has Show as its only setting, so a widget saved with a Style still decodes", () => {
    const intent = today.split("struct TodayWidgetIntent: WidgetConfigurationIntent {")[1].split("\n}\n")[0];
    expect(intent.match(/@Parameter/g)).toHaveLength(1);
    expect(intent).toContain('@Parameter(title: "Show", default: .both)\n    var show: TodayWidgetContent');
    expect(today).toMatch(/case micro, macro, both/);
    expect(today).not.toMatch(/TodayWidgetStyle|configuration\.style|\.ledger|\.orbit|\.bands/);
  });

  it("has a layout for every size and Show choice", () => {
    for (const size of ["small", "medium", "large"]) {
      for (const content of ["Both", "Macro", "Micro"]) {
        expect(body(`${size}${content}`), `${size}${content}`).not.toBe("");
      }
    }
  });

  it("puts the score ring in every layout that shows micronutrients, and calories in every one with macros", () => {
    for (const name of ["smallBoth", "smallMicro", "mediumMicro", "largeMicro"]) expect(body(name), name).toMatch(/ring\(\d+\)/);
    for (const name of ["mediumBoth", "largeBoth"]) expect(body(name), name).toMatch(/ringColumn\(\d+\)/);
    for (const size of ["small", "medium", "large"]) {
      for (const content of ["Both", "Macro"]) expect(body(`${size}${content}`)).toContain("kcalHeadline(");
    }
    expect(snapshot).toMatch(/let calories: Calories\?/);
  });

  it("scales one margin rule with the widget, with no system margins on top", () => {
    expect(today).toContain(".contentMarginsDisabled()");
    expect(today.match(/\.padding\(margin\)/g)).toHaveLength(1);
    expect(today).toContain(".scaleEffect(scale)");
  });

  it("has no illustration: no drawings or pictures beside the ring and meters", () => {
    expect(today).not.toMatch(/Image\(|Path\s*\{|WidgetMark/);
  });

  it("says so when no nutrient is below target, instead of leaving a hole", () => {
    expect(today).toContain("Nothing below target");
  });
});

describe("the score ring is Today's ring", () => {
  it("uses Today's proportions: the line width and the gap between families", () => {
    expect(today).toContain(`diameter * ${RING_SHAPE.stroke} / ${RING_SHAPE.size}`);
    expect(today).toContain(`${RING_SHAPE.gapDeg} / 360.0`);
    expect(today).toContain("lineCap: .butt");
    expect(today).toMatch(/\.rotationEffect\(\.degrees\(-90\)\)/);
  });

  it("fills each family's arc by how many of its nutrients are on target", () => {
    expect(today).toContain("Double(family.covered) / Double(family.total)");
    expect(today).toContain("usable * Double(family.total) / Double(total)");
    expect(snapshot).toMatch(/let families: \[Family\]/);
  });

  it("falls back to one arc of the score for a snapshot without families", () => {
    expect(snapshot).toContain("(try? c.decodeIfPresent([Family].self, forKey: .families)) ?? []");
    expect(today).toMatch(/if arcs\.isEmpty \{[\s\S]*?Double\(value\) \/ 100/);
    expect(snapshot).toMatch(/let group: String\?/);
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

describe("colours", () => {
  const swiftHex = (css: string) => `0x${css.replace("#", "").toUpperCase()}`;
  const theme = today.split("struct PaperTheme {")[1].split("\n}\n")[0];
  const fullColor = theme.slice(theme.lastIndexOf("return PaperTheme("));
  const token = (source: string, name: string) => source.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))![1];
  const glance = readStyles("src/styles/today-summary.css").split(".mike-bento-score.is-glance {")[1];
  const hybridDark = readStyles("src/styles/v7/hybrid-dark.css").split(".mike-bento-score.is-glance {")[1];

  it("draws the macros in Today's macro colours, the same in light and dark", () => {
    expect(fullColor).toContain(`protein: Color(hex: ${swiftHex(MACRO_COLORS.protein)})`);
    expect(fullColor).toContain(`carbs: Color(hex: ${swiftHex(MACRO_COLORS.carbohydrates)})`);
    expect(fullColor).toContain(`fat: Color(hex: ${swiftHex(MACRO_COLORS.totalFat)})`);
    expect(today).toMatch(/case "protein": return protein/);
    expect(today).toMatch(/case "carbohydrates": return carbs/);
    expect(today).toMatch(/case "totalFat": return fat/);
  });

  it("takes the ring, ink and track from the Today summary card", () => {
    for (const [field, name] of [["ink", "glance-ink"], ["muted", "glance-grey"], ["track", "glance-track"]]) {
      expect(fullColor).toContain(`${field}: Color(hex: dark ? ${swiftHex(token(hybridDark, name))} : ${swiftHex(token(glance, name))})`);
    }
    expect(fullColor).toContain(`vitamin: Color(hex: ${swiftHex(token(glance, "gauge-vitamin"))})`);
    const dark = readStyles("src/styles/today-summary.css").split(':root[data-theme="dark"] .mike-bento-score.is-glance {')[1];
    for (const family of ["mineral", "electrolyte"]) {
      expect(fullColor).toContain(`${family}: Color(hex: dark ? ${swiftHex(token(dark, `gauge-${family}`))} : ${swiftHex(token(glance, `gauge-${family}`))})`);
    }
  });

  it("sits on Paper Light in light and dark, with a hairline border", () => {
    expect(theme).toContain("paper: Color(hex: dark ? 0x141210 : 0xFBF9F5)");
    expect(today).toContain("Color.white.opacity(0.1) : Color.black.opacity(0.05)");
  });

  it("stays readable tinted: filled parts are accented and the track differs by opacity", () => {
    expect(theme).toContain("track: .primary.opacity(0.22)");
    expect(today).toContain("renderingMode == .fullColor");
    expect(today).toContain(".widgetAccentable(index < filled)");
    expect(today.match(/\.widgetAccentable\(\)/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("leaves the Water widget and the workout Live Activity their own theme", () => {
    const shared = todayWidget.split("struct WidgetTheme {")[1].split("\n}\n")[0];
    for (const hex of ["0x191815", "0xF5F1E9", "0xB8B2A9", "0x2E2B26", "0xE8A87C", "0xFAF7F2", "0x1C1A17", "0x78716C", "0xE8E2D9", "0xC97B4A"]) {
      expect(shared).toContain(hex);
    }
    for (const [, member] of readWidget("MikeWorkoutLiveActivity.swift").matchAll(/\btheme\.(\w+)/g)) {
      expect(shared).toContain(`let ${member}: Color`);
    }
    expect(todayWidget).toContain(".containerBackground(theme.background, for: .widget)");
    expect(todayWidget).toContain(".supportedFamilies([.systemSmall, .systemMedium])");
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

  it("labels the ring, calories and macros for VoiceOver", () => {
    for (const label of ['.accessibilityLabel("Micro score")', '.accessibilityLabel("Calories")', ".accessibilityLabel(macro.label)"]) {
      expect(today).toContain(label);
    }
  });
});
