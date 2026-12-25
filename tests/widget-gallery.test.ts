import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MACRO_COLORS } from "../src/lib/macroColors";

/**
 * Contracts for the home-screen widgets, read from their Swift sources (the PC that runs these tests has no WidgetKit).
 *
 * Eight widgets in two groups, Nutrition and Training, all drawn from the parts in MikeWidgetKit.swift with the numbers and
 * colours of the Ring cards. The Today widget keeps its kind and its one setting, Show, so widgets already placed carry on.
 * The widget extension deployment target is iOS 17 (AppIntents requirement); the app target stays at 15.0.
 */

const WIDGETS_DIR = join(__dirname, "..", "native/ios/App/MikeWidgets");
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const readWidget = (name: string) => read(`native/ios/App/MikeWidgets/${name}`);
const code = (source: string) => source.replace(/^\s*\/\/.*$/gm, "");

const kit = readWidget("MikeWidgetKit.swift");
const today = readWidget("MikeTodayWidget.swift");
const nutrition = readWidget("MikeNutritionWidgets.swift");
const training = readWidget("MikeTrainingWidgets.swift");
const views = [today, nutrition, training].join("\n");
const bundle = readWidget("MikeWidgetsBundle.swift");
const gallerySource = readWidget("WidgetGallery.swift");
const snapshot = readWidget("TodayWidgetSnapshot.swift");
const plugin = read("native/ios/App/App/MikeNotificationsPlugin.swift");
const pbxproj = read("native/ios/App/App.xcodeproj/project.pbxproj");

/** The text of a declaration, from its first line to the brace that closes it. */
function block(source: string, start: string): string {
  const from = source.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = source.indexOf("{", from + start.length - 1); i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}" && (depth -= 1) === 0) return source.slice(from, i + 1);
  }
  throw new Error(`${start} never ends`);
}

type Entry = { key: string; kind: string; name: string; about: string; url: string };
const gallery: Entry[] = [...gallerySource.matchAll(/static let (\w+) = WidgetGallery\(kind: "([^"]+)", name: "([^"]+)", about: "([^"]+)", url: "([^"]+)"\)/g)]
  .map(([, key, kind, name, about, url]) => ({ key: key!, kind: kind!, name: name!, about: about!, url: url! }));
/** Every widget: its struct, its line in WidgetGallery and its sizes. */
const WIDGETS = [
  { widget: "MikeTodayWidget", key: "today", file: today, sizes: [".systemSmall", ".systemMedium", ".systemLarge"] },
  { widget: "MikeMacrosWidget", key: "macros", file: nutrition, sizes: [".systemSmall", ".systemMedium"] },
  { widget: "MikeVitaminsWidget", key: "vitamins", file: nutrition, sizes: [".systemSmall", ".systemMedium", ".systemLarge"] },
  { widget: "MikeWaterWidget", key: "water", file: today, sizes: [".systemSmall", ".systemMedium"] },
  { widget: "MikeWeekWidget", key: "week", file: training, sizes: [".systemSmall", ".systemMedium", ".systemLarge"] },
  { widget: "MikeMusclesWidget", key: "muscles", file: training, sizes: [".systemSmall", ".systemMedium", ".systemLarge"] },
  { widget: "MikeStartWorkoutWidget", key: "start", file: training, sizes: [".systemSmall"] },
  { widget: "MikeTrainingNumbersWidget", key: "numbers", file: training, sizes: [".systemSmall", ".systemMedium"] },
];

describe("Apple's widget gallery", () => {
  it("shows our widgets in the order of the bundle, each group together and Today first", () => {
    const listed = [...block(bundle, "var body: some Widget {").matchAll(/^\s+(\w+)\(\)$/gm)].map((m) => m[1]!);
    expect(listed).toEqual([...WIDGETS.map((w) => w.widget), "MikeWorkoutLiveActivity"]);
    const groups = WIDGETS.map(({ key }) => gallery.find((g) => g.key === key)!.name.split(":")[0]);
    expect(groups).toEqual(["Nutrition", "Nutrition", "Nutrition", "Nutrition", "Training", "Training", "Training", "Training"]);
  });

  it("has one name, one line, one kind and one link for each widget, and nothing beside them", () => {
    expect(gallery.map((g) => g.key)).toEqual(WIDGETS.map((w) => w.key));
    expect(gallerySource.match(/WidgetGallery\(kind:/g)).toHaveLength(gallery.length);
    for (const field of ["kind", "name", "about"] as const) expect(new Set(gallery.map((g) => g[field])).size, field).toBe(gallery.length);
  });

  it("names the group first, stays short, and says what a widget does in plain words", () => {
    for (const { name, about } of gallery) {
      expect(name).toMatch(/^(Nutrition|Training): [A-Z]/);
      expect(name.length, name).toBeLessThan(24);
      // Apple: begin with a verb, sentence case, never "This widget shows".
      expect(about).toMatch(/^(See|Follow|Check|Log|Open|Compare) /);
      expect(about.length, about).toBeLessThan(80);
      expect(name + about).not.toMatch(/[—–]|widget|left|heart|coach/i);
      expect(about).not.toMatch(/\.$/);
    }
  });

  it("keeps the kinds of the widgets people have already placed", () => {
    const kinds = Object.fromEntries(gallery.map((g) => [g.key, g.kind]));
    expect(kinds).toMatchObject({ today: "MikeToday", water: "MikeWater" });
    // Water is drawn and reloaded by the kind in its own state.
    expect(snapshot).toContain(`static let kind = "${kinds.water}"`);
  });

  it.each(WIDGETS)("$widget takes all of that from WidgetGallery, at the sizes it is drawn for", ({ widget, key, file, sizes }) => {
    const source = block(file, `struct ${widget}: Widget {`);
    expect(source).toMatch(key === "water" ? /kind: WaterWidgetState\.kind,/ : new RegExp(`kind: WidgetGallery\\.${key}\\.kind,`));
    expect(source).toContain(`.configurationDisplayName(WidgetGallery.${key}.name)`);
    expect(source).toContain(`.description(WidgetGallery.${key}.about)`);
    expect(source).toMatch(new RegExp(`\\.widgetURL\\(URL\\(string: .*WidgetGallery\\.${key}\\.url\\)\\)`));
    expect(source).toContain(`.supportedFamilies([${sizes.join(", ")}])`);
    expect(source).toContain(".contentMarginsDisabled()");
    expect(source).not.toMatch(/accessory|systemExtraLarge|"/);
  });

  it("shows sample numbers in the gallery only, never on the Home Screen", () => {
    for (const [source, sample] of [[today, ".galleryExample"], [nutrition, ".galleryExample"], [training, ".gallery("]] as const) {
      const uses = code(source).split("\n").filter((line) => line.includes(sample));
      expect(uses.length).toBeGreaterThan(0);
      for (const line of uses) expect(line).toContain("context.isPreview ?");
    }
    expect(today).toContain("completion(context.isPreview ? placeholder(in: context) : entry(at: Date()))");
  });

  it("reloads each widget by the same names", () => {
    expect(gallerySource).toContain("static let food = [today, macros, vitamins]");
    expect(gallerySource).toContain("static let training = [week, muscles, start, numbers]");
    expect(block(plugin, "func syncTodayWidgetSnapshot(")).toContain("WidgetGallery.food.forEach { WidgetCenter.shared.reloadTimelines(ofKind: $0.kind) }");
    expect(block(plugin, "func syncTrainingWidget(")).toContain("WidgetGallery.training.forEach { WidgetCenter.shared.reloadTimelines(ofKind: $0.kind) }");
    expect(plugin).toContain('CAPPluginMethod(name: "syncTrainingWidget", returnType: CAPPluginReturnPromise)');
    // Only what the struct holds reaches the App Group, and only when it can be drawn.
    const sync = block(plugin, "func syncTrainingWidget(");
    expect(sync).toMatch(/JSONSerialization\.isValidJSONObject\(input\)[\s\S]*decode\(TrainingWidgetSnapshot\.self[\s\S]*snapshot\.isValid[\s\S]*widgetQueue\.async[\s\S]*encode\(snapshot\)/);
  });
});

describe("the Today widget", () => {
  const view = block(today, "struct TodayWidgetView: View {");

  it("has Show as its only setting, so a widget saved with a Style still decodes", () => {
    expect(today).toContain("AppIntentConfiguration(kind: WidgetGallery.today.kind, intent: TodayWidgetIntent.self");
    const intent = block(today, "struct TodayWidgetIntent: WidgetConfigurationIntent {");
    expect(intent.match(/@Parameter/g)).toHaveLength(1);
    expect(intent).toContain('@Parameter(title: "Show", default: .both)\n    var show: TodayWidgetContent');
    expect(today).toMatch(/case micro, macro, both/);
    expect(today).not.toMatch(/TodayWidgetStyle|configuration\.style|\.ledger|\.orbit|\.bands/);
  });

  it("has a layout for every size and Show choice, with calories in every one that shows macros", () => {
    const card = view.slice(view.indexOf("entry.content != .micro"), view.indexOf("} else {\n                OpenMikeFirst"));
    const [large, rest] = card.split("case .systemMedium:"), [medium, small] = rest!.split("default:");
    expect(large).toContain("if entry.content == .macro { largeMacro(ring, theme) } else { largeBoth(ring, snapshot, theme) }");
    expect(block(view, "private func largeMacro(")).toMatch(/CalorieRing\([\s\S]*MacroBars\(/);
    expect(block(view, "private func largeBoth(")).toMatch(/CalorieRing\([\s\S]*MacroGrid\([\s\S]*ScoreRing\([\s\S]*FamilyBars\(/);
    expect(medium).toMatch(/CalorieRing\([\s\S]*entry\.content == \.macro[\s\S]*MacroBars\([\s\S]*MacroGrid\([\s\S]*ScoreLink\(/);
    expect(small).toMatch(/CalorieRing\([\s\S]*MacroLetters\(/);
    expect(snapshot).toMatch(/let calories: Calories\?/);
  });

  it("shows the score and the lowest nutrients at every size of Micronutrients", () => {
    const [, large, medium, small] = block(view, "private func micro(").split(/case \.systemLarge:|case \.systemMedium:|default:/);
    expect(large).toContain("LargeVitamins(");
    expect(block(nutrition, "struct LargeVitamins: View {")).toMatch(/ScoreRing\([\s\S]*FamilyBars\([\s\S]*LowestNutrients\(/);
    expect(medium).toMatch(/ScoreRing\([\s\S]*LowestNutrients\(/);
    expect(small).toMatch(/SmallScore\([\s\S]*LowestNutrients\(/);
    expect(block(nutrition, "struct SmallScore: View {")).toContain("ScoreRing(");
  });

  it("opens the page of what it shows, and the score opens the vitamins", () => {
    expect(today).toContain(".widgetURL(URL(string: entry.content == .micro ? WidgetGallery.vitamins.url : WidgetGallery.today.url))");
    expect(block(today, "private struct ScoreLink: View {")).toContain("URL(string: WidgetGallery.vitamins.url)");
  });

  it("says so when no nutrient is below target, instead of leaving a hole", () => {
    const lowest = block(nutrition, "struct LowestNutrients: View {");
    expect(lowest).toContain('if snapshot.micro.score == nil { return "Nothing logged yet" }');
    // Food that says nothing about vitamins is not "all on target".
    expect(lowest).toContain('if snapshot.micro.covered == 0 { return "No vitamin data yet" }');
    expect(lowest).toContain('return snapshot.micro.covered == snapshot.micro.total ? "None, all on target" : "No data for the rest"');
    expect(lowest).toMatch(/if shown\.isEmpty \{\s+Text\(noneWords\)/);
    // The large size names no lowest then: the score and the groups fill the card.
    expect(block(nutrition, "struct LargeVitamins: View {")).toMatch(/if snapshot\.lowest\.isEmpty \{[\s\S]*ScoreRing\([\s\S]*FamilyBars\([\s\S]*\} else \{[\s\S]*ScoreRing\([\s\S]*FamilyBars\([\s\S]*LowestNutrients\(/);
  });
});

describe("the small Volume widget", () => {
  it("has the bars and their day letters on top, then volume, sets and records in one grid", () => {
    const view = block(training, "private struct NumbersView: View {");
    expect(block(view, "private func small(")).toMatch(/if let week = entry\.snapshot \{\s+VolumeBars\([\s\S]*smallRows\(week, unit: week\.unit, theme\)\s+smallRows\(week, unit: "", theme\)/);
    expect(block(view, "private func smallRows(")).toMatch(/NumberColumns\(\s+rows: \[ColumnRow\(id: "volume", name: "Volume", amount: week\.volume[\s\S]*\+ rows\(week, theme\)\.suffix\(2\)/);
    expect(block(view, "private func rows(")).toMatch(/"Workouts"[\s\S]*"Sets"[\s\S]*"Records"/);
  });
});

describe("the card every widget is", () => {
  it("scales one margin rule with the widget, with no system margins on top", () => {
    const card = block(kit, "struct RingCard<Content: View>: View {");
    expect(card.match(/\.padding\(/g)).toEqual([".padding("]);
    expect(card).toContain(".padding(16)");
    expect(card).toContain(".scaleEffect(fit.isFinite && fit > 0.01 ? fit : 1)");
    expect(card).toContain(".containerBackground(for: .widget)");
    // Each widget's view is one such card, and none has a second background.
    for (const name of ["TodayWidgetView", "MacrosWidgetView", "VitaminsWidgetView", "WaterWidgetView", "WeekView", "MusclesView", "StartView", "NumbersView"]) {
      expect(block(views, `struct ${name}: View {`).match(/RingCard \{/g), name).toHaveLength(1);
    }
    expect(views).not.toContain("containerBackground");
  });

  it("has no pictures and nothing pressed that starts a workout", () => {
    expect(views).not.toMatch(/\bImage\(/);
    expect(training).not.toMatch(/\bButton\(|AppIntent\b|Toggle\(/);
    // The one button logs water.
    expect(views.match(/\bButton\(/g)).toHaveLength(1);
    expect(views).toContain("Button(intent: LogWaterIntent(");
  });

  it("never says what is left, and never shows a heart rate or a goal nobody chose", () => {
    const words = [...code(views).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
    expect(words.length).toBeGreaterThan(50);
    for (const text of words) expect(text).not.toMatch(/\bleft\b|remaining|heart|bpm|pulse|\w — |of \d+ (workouts|lifts)/i);
  });
});

describe("the rings are the app's rings", () => {
  const ringTsx = read("src/components/canvas/ring.tsx"), trainTsx = read("src/components/canvas/RingTrain.tsx");

  it("uses the Ring card's proportions: the line width, the gap and where it starts", () => {
    const [, size, stroke] = ringTsx.match(/const SIZE = (\d+), STROKE = (\d+)/)!;
    const dial = block(kit, "struct RingDial<Content: View>: View {");
    expect(dial).toContain(`diameter * (thin ? 6 : ${stroke}) / ${size}`);
    expect(ringTsx).toContain("const gap = 2 / ROUND");
    // The goal line stands in an opening. A patch in the card's colour would be nothing on a tinted Home Screen, where the card is clear.
    expect(dial).not.toContain("theme.card");
    expect(dial).toMatch(/to: mark - cut\)[\s\S]*from: mark \+ cut/);
    expect(dial).toContain(`let gap = 2 / ${size} * Double(diameter)`);
    expect(dial).toContain("lineCap: .butt");
    expect(dial).toMatch(/\.rotationEffect\(\.degrees\(-90\)\)/);
  });

  it("draws the arcs and the goal line the app worked out, and works none out itself", () => {
    expect(nutrition).toContain("parts: ring.arcs.map { RingPart(id: $0.id, color: theme.macro($0.id), from: $0.from, to: $0.to) }");
    expect(nutrition).toContain("mark: ring.mark, thin: ring.goal == nil");
  });

  it("uses Train's proportions for the week: seven slices, Monday first", () => {
    const [, r, stroke, gap] = trainTsx.match(/R = (\d+), STROKE = (\d+), ROUND = 2 \* Math\.PI \* R, GAP = (\d+)/)!;
    const across = 2 * Number(r) + Number(stroke), dial = block(kit, "struct WeekDial<Content: View>: View {");
    expect(dial).toContain(`diameter * ${stroke} / ${across}`);
    expect(dial).toContain(`${gap} / ${across} * Double(diameter)`);
    expect(dial).toContain("ForEach(0..<7, id: \\.self)");
    expect(dial).toMatch(/\.rotationEffect\(\.degrees\(-90\)\)/);
  });

  it("fills one piece for each nutrient on target, in each family", () => {
    expect(nutrition).toContain("PieceBar(count: family.covered, total: family.total, color: theme.family(family.id), track: theme.track)");
    expect(block(kit, "struct PieceBar: View {")).toContain("index < count ? color : track");
    expect(snapshot).toMatch(/let families: \[Family\]/);
    expect(snapshot).toMatch(/let group: String\?/);
  });

  it("still draws a day an earlier build saved, or asks to open Mike instead of drawing half of one", () => {
    expect(snapshot).toContain("(try? c.decodeIfPresent([Family].self, forKey: .families)) ?? []");
    expect(snapshot).toContain("var ring: Ring? = nil");
    expect(block(nutrition, "var card: Ring? {")).toMatch(/ring \?\? earlierRing[\s\S]*macros\.isEmpty \? nil : card/);
    // Before the three groups were saved there is one number for all of them.
    for (const part of ["struct FamilyBars: View {", "struct VitaminsWidgetView: View {"]) expect(block(nutrition, part), part).toMatch(/if (snapshot\.micro|score)\.families\.isEmpty \{\s+OnTarget\(score: /);
    expect(block(nutrition, "struct OnTarget: View {")).toMatch(/score\.covered[\s\S]*of \\\(score\.total\) on target/);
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

describe("the Xcode project", () => {
  const section = (name: string) => pbxproj.split(`/* Begin ${name} section */`)[1]!.split(`/* End ${name} section */`)[0]!;
  const APP = "504EC3001FED79650016851F", WIDGETS_TARGET = "AA0000080000000000000008";
  const defined = [...pbxproj.matchAll(/^\t\t([0-9A-F]{24}) (?:\/\* .*? \*\/ )?= \{/gm)].map((m) => m[1]!);
  const refs = new Map([...section("PBXFileReference").matchAll(/^\t\t([0-9A-F]{24}) \/\* (.*?) \*\/ = \{(.*)\};$/gm)].map((m) => [m[1]!, { name: m[2]!, path: m[3]!.match(/\bpath = "?([^;"]+)/)![1]! }]));
  const built = new Map([...section("PBXBuildFile").matchAll(/^\t\t([0-9A-F]{24}) \/\* (.*?) \*\/ = \{.*?(?:fileRef|productRef) = ([0-9A-F]{24})/gm)].map((m) => [m[1]!, { label: m[2]!, ref: m[3]! }]));
  /** The Swift files a target compiles, by file reference. */
  const sources = (phase: string) => [...section("PBXSourcesBuildPhase").split(`${phase} /*`)[1]!.split("files = (")[1]!.split(");")[0]!.matchAll(/([0-9A-F]{24}) \/\*/g)]
    .map((m) => refs.get(built.get(m[1]!)!.ref)!.path);

  it("defines every id once, and points at nothing that is not there", () => {
    expect(defined.length).toBeGreaterThan(100);
    expect(defined.filter((id, i) => defined.indexOf(id) !== i)).toEqual([]);
    const known = new Set(defined);
    expect([...new Set(pbxproj.match(/\b[0-9A-F]{24}\b/g))].filter((id) => !known.has(id))).toEqual([]);
  });

  it("puts every built file in exactly one build phase, under its own name", () => {
    const phases = ["PBXSourcesBuildPhase", "PBXResourcesBuildPhase", "PBXFrameworksBuildPhase", "PBXCopyFilesBuildPhase"].map(section).join("");
    for (const [id, { label, ref }] of built) {
      expect(phases.split(id).length - 1, label).toBe(1);
      if (refs.has(ref)) expect(label).toContain(refs.get(ref)!.name);
    }
  });

  it("compiles every Swift file of the widgets into the widgets, once", () => {
    const files = readdirSync(WIDGETS_DIR).filter((name) => name.endsWith(".swift")).sort();
    expect(sources(WIDGETS_TARGET).sort()).toEqual(files);
    const group = pbxproj.match(/\/\* MikeWidgets \*\/ = \{\s+isa = PBXGroup;\s+children = \(([\s\S]*?)\);/)![1]!;
    for (const file of files) expect(group.split(`/* ${file} */`).length - 1, file).toBe(1);
  });

  it("gives the app the widget files it uses, and no views", () => {
    const shared = sources(APP).filter((name) => readdirSync(WIDGETS_DIR).includes(name)).sort();
    expect(shared).toEqual(["MikeWorkoutAttributes.swift", "TodayWidgetSnapshot.swift", "TrainingWidgetSnapshot.swift", "WidgetGallery.swift"]);
    expect(new Set(sources(APP)).size).toBe(sources(APP).length);
    // The app still runs on iOS 15, where none of WidgetKit's newer views exist.
    for (const file of shared.filter((name) => name !== "MikeWorkoutAttributes.swift")) expect(readWidget(file).match(/^import .*/gm)).toEqual(["import Foundation"]);
  });
});

describe("deployment targets", () => {
  it("raises only the widget extension to iOS 17", () => {
    // MikeWidgets extension Debug + Release configs
    const widgetConfigs = pbxproj.split("MikeWidgets/Info.plist");
    expect(widgetConfigs).toHaveLength(3);
    // Each occurrence of the widget Info.plist is followed by its deployment target
    for (let i = 1; i < widgetConfigs.length; i++) {
      const after = widgetConfigs[i]!.slice(0, 200);
      expect(after).toMatch(/IPHONEOS_DEPLOYMENT_TARGET = 17\.0/);
    }
  });

  it("preserves the app deployment target at 15.0", () => {
    const appConfigs = pbxproj.split("App/Info.plist");
    expect(appConfigs).toHaveLength(3);
    for (let i = 1; i < appConfigs.length; i++) {
      const after = appConfigs[i]!.slice(0, 200);
      expect(after).toMatch(/IPHONEOS_DEPLOYMENT_TARGET = 15\.0/);
    }
  });

  it("needs no permission the app does not already have", () => {
    for (const file of ["App/App.entitlements", "MikeWidgets/MikeWidgets.entitlements"]) expect(read(`native/ios/App/${file}`)).toContain("<string>group.com.bootsphotography.Mike</string>");
    expect(read("native/ios/App/MikeWidgets/MikeWidgets.entitlements").match(/<key>/g)).toHaveLength(1);
  });
});

describe("colours", () => {
  const full = kit.slice(kit.indexOf("return RingTheme(", kit.indexOf("return RingTheme(") + 1), kit.indexOf("func macro("));
  const tinted = kit.slice(kit.indexOf("guard fullColor else {"), kit.indexOf("return RingTheme(", kit.indexOf("return RingTheme(") + 1));
  const hex = (css: string) => `0x${css.replace("#", "").toUpperCase()}`;
  /** The values a CSS custom property has in a file, in order. */
  const tokens = (file: string, name: string) => [...read(file).matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`, "g"))].map((m) => hex(m[1]!));
  const expectPair = (field: string, dark: string | undefined, light: string | undefined) => expect(full).toContain(`${field}: Color(rgb: dark ? ${dark} : ${light})`);
  const RING = "src/styles/canvas/ring.css", CARDS = "src/styles/canvas/surface.css", HYBRID = "src/styles/glass/elevated-hybrid.css", MAP = "src/components/train/muscle-map.css";

  it("draws the macros in Today's macro colours, the same in light and dark", () => {
    expect(full).toContain(`protein: Color(rgb: ${hex(MACRO_COLORS.protein)})`);
    expect(full).toContain(`carbs: Color(rgb: ${hex(MACRO_COLORS.carbohydrates)})`);
    expect(full).toContain(`fat: Color(rgb: ${hex(MACRO_COLORS.totalFat)})`);
    expect(kit).toMatch(/case "protein": return protein/);
    expect(kit).toMatch(/case "carbohydrates": return carbs/);
    expect(kit).toMatch(/case "totalFat": return fat/);
  });

  it("takes the card, the track and the quiet words from the Ring cards", () => {
    const track = tokens(CARDS, "cv-track");
    expectPair("track", track[1], track[0]);
    const quiet = tokens(HYBRID, "gl-quiet");
    expectPair("quiet", quiet[1], quiet[0]);
    expect(full).toContain(`card: Color(rgb: dark ? ${tokens(HYBRID, "gl-card-hero").at(-1)} : 0xFFFFFF)`);
    expect(tokens("src/styles/v7/hybrid-dark.css", "mike-ink")).toContain("0xECE8E2");
    expectPair("ink", "0xECE8E2", "0x000000");
  });

  it("takes the three families from the page behind Score & vitamins", () => {
    const [vitamin] = tokens(RING, "cvg-vitamins"), minerals = tokens(RING, "cvg-minerals"), electrolytes = tokens(RING, "cvg-electrolytes");
    expect(full).toContain(`vitamin: Color(rgb: ${vitamin})`);
    expectPair("mineral", minerals[1], minerals[0]);
    expectPair("electrolyte", electrolytes[1], electrolytes[0]);
  });

  it("takes training's green and the muscle levels from Train, and no macro colour", () => {
    const done = tokens(RING, "cvg-done"), onDone = tokens(RING, "cvg-on-done");
    expectPair("done", done[1], done[0]);
    expectPair("onDone", onDone[1], onDone[0]);
    expect(full).toContain(`levels: [${[1, 2, 3, 4].map((n) => `Color(rgb: ${tokens(MAP, `mm-${n}`)[0]})`).join(", ")}]`);
    const [, body] = read(MAP).match(/--mm-body: light-dark\((#\w+)/)!, [, idle] = read(MAP).match(/--mm-idle: light-dark\((#\w+)/)!;
    expectPair("figure", tokens("src/styles/v7/hybrid-dark.css", "mm-body")[0], hex(body!));
    expectPair("resting", tokens("src/styles/v7/hybrid-dark.css", "mm-idle")[0], hex(idle!));
    expect(training).not.toMatch(/theme\.(protein|carbs|fat|macro)\b/);
  });

  it("writes the macro letters in the app's own text colours for them", () => {
    const letters = block(today, "private struct MacroLetters: View {");
    for (const [id, name] of [["protein", "protein"], ["carbohydrates", "carbs"], ["totalFat", "fat"]]) {
      const [light, dark] = tokens("src/styles/food-columns.css", `food-${name}-text`);
      expect(letters).toContain(`case "${id}": return Color(rgb: dark ? ${dark} : ${light})`);
    }
  });

  it("has a hairline and a lit top edge on the card, in light and dark", () => {
    expect(full).toContain("line: dark ? Color(rgb: 0x050504) : Color(rgb: 0x100F0E).opacity(0.15)");
    expect(block(kit, "struct RingCard<Content: View>: View {")).toMatch(/theme\.catchlight[\s\S]*strokeBorder\(theme\.line, lineWidth: 1\)/);
  });

  it("stays readable tinted: filled parts are accented and the track differs by opacity", () => {
    expect(tinted).toContain("track: .primary.opacity(0.22)");
    expect(tinted).not.toContain("Color(rgb:");
    expect(kit).toContain("RingTheme.make(colorScheme, fullColor: renderingMode == .fullColor)");
    expect(kit).toContain(".widgetAccentable(index < count)");
    expect(kit).toContain(".widgetAccentable(days[day])");
    expect((kit + views).match(/\.widgetAccentable\(\)/g)!.length).toBeGreaterThanOrEqual(3);
    // Every colour a view adds of its own steps aside there.
    for (const name of ["MacroLetters", "WaterWidgetView"]) expect(block(today, `struct ${name}: View {`)).toContain("renderingMode == .fullColor else");
  });

  it("leaves the workout Live Activity its own theme", () => {
    const shared = block(today, "struct WidgetTheme {");
    for (const value of ["0x191815", "0xF5F1E9", "0xB8B2A9", "0x2E2B26", "0xE8A87C", "0xFAF7F2", "0x1C1A17", "0x78716C", "0xE8E2D9", "0xC97B4A"]) {
      expect(shared).toContain(value);
    }
    for (const [, member] of readWidget("MikeWorkoutLiveActivity.swift").matchAll(/\btheme\.(\w+)/g)) {
      expect(shared).toContain(`let ${member}: Color`);
    }
  });
});

describe("preserved contracts", () => {
  it("hides personal numbers on a locked screen, on every widget", () => {
    // In the parts the widgets are made of ...
    for (const [source, part] of [[kit, "struct NumberColumns: View {"], [nutrition, "struct CalorieRing: View {"], [nutrition, "struct ScoreRing: View {"], [nutrition, "struct BarRows<Bar: View>: View {"],
      [today, "private struct MacroLetters: View {"], [today, "private struct ScoreLink: View {"], [training, "private struct WeekRing: View {"],
      [nutrition, "struct OnTarget: View {"], [training, "private struct MuscleFigures: View {"], [training, "private struct VolumeBars: View {"]] as const) {
      expect(block(source, part), part).toContain(".privacySensitive()");
    }
    // ... and where a widget writes a number itself.
    expect(block(today, "struct WaterWidgetView: View {").match(/\.privacySensitive\(\)/g)).toHaveLength(3);
    expect(block(training, "private struct StartView: View {")).toContain(".privacySensitive(running != nil)");
    expect((kit + views).match(/\.privacySensitive\(/g)!.length).toBeGreaterThanOrEqual(16);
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
    expect(readWidget("TrainingWidgetSnapshot.swift")).toContain('static let defaultsKey = "mike.widget.training.v1"');
  });

  it("handles missing data with an empty state, on every widget", () => {
    // The same words on every widget of a group, written once.
    expect(views.match(/"Open Mike[^"]*"/g)!.sort()).toEqual(['"Open Mike once to see your day"', '"Open Mike once to see your week"']);
    expect(block(nutrition, "struct OpenMikeFirst: View {")).toContain('Text("Open Mike once to see your day")');
    expect(training).toContain('private let openMike = "Open Mike once to see your week"');
    for (const title of ['entry.content == .micro ? "Vitamins" : "Today"', '"Macros"', '"Vitamins"', '"Water"']) expect(views).toContain(`OpenMikeFirst(title: ${title}, theme: theme)`);
    for (const view of ["WeekView", "MuscleSummary", "MusclesView", "NumbersView"]) expect(block(training, `struct ${view}: View {`), view).toMatch(/Sentence\(line: (entry\.snapshot == nil \? |week == nil \? )?openMike\b/);
    // A quiet week is not missing data.
    expect(training).toContain("Finish a workout and the muscles it worked light up here.");
  });

  it("preserves the cutoff-aware timeline refresh", () => {
    for (const [source, provider] of [[nutrition, "struct NutritionProvider: TimelineProvider {"], [today, "struct WaterWidgetProvider: TimelineProvider {"], [training, "struct TrainingProvider: TimelineProvider {"]] as const) {
      const timeline = block(source, provider);
      expect(timeline).toMatch(/nextDay\(after: now\)|WidgetDay\.next\(after: now, cutoffHour: cutoffHour\)/);
      expect(timeline).toMatch(/\.after\(now\.addingTimeInterval\(15 \* 60\)\)/);
      expect(timeline).toMatch(/entries: \[[^\]]*, [^\]]*\], policy: \.after\((nextDay|next)\)/);
      expect(timeline).not.toContain(".never");
    }
    expect(today).toContain("NutritionProvider.timeline { TodayWidgetEntry(");
  });

  it("speaks for VoiceOver what the rings, rows and buttons show", () => {
    for (const part of ["calories eaten", "of 100, \\(score.covered) of \\(score.total) nutrients on target", "grams\"", "on target\""]) expect(nutrition).toContain(part);
    expect(kit).toContain('.accessibilityLabel(rows.map(\\.spoken).joined(separator: ", "))');
    expect(today).toContain('.accessibilityLabel("Add \\(amount) \\(state.unitLabel) of water")');
    expect(today).toContain("of water\\(complete ? \", goal met\" : \"\")");
    expect(training).toContain('.accessibilityLabel(entry.snapshot?.spokenWeek ?? openMike)');
    expect(training.match(/spokenMuscles\(\w+\) \?\? openMike\)/g)).toHaveLength(3);
    expect(training).toContain("Start workout. Opens the page where you choose and start one.");
    expect(training).toContain('Text(running == nil ? "Start workout" : "Resume")');
    // The figure's colours are named too.
    expect(training).toContain('let levels = ["", "light", "moderate", "strong", "max"]');
  });
});
