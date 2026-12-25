import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Content

/// The stored choices keep their names, so a widget placed before the Ring design comes back with the same choice.
@available(iOS 17.0, *)
enum TodayWidgetContent: String, AppEnum {
    case micro, macro, both

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Nutrients"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .micro: DisplayRepresentation(title: "Micronutrients", subtitle: "Your score and the lowest nutrients"),
        .macro: DisplayRepresentation(title: "Macronutrients", subtitle: "Calories, protein, carbs and fat"),
        .both: DisplayRepresentation(title: "Both", subtitle: "Calories and macros, with your score where there is room")
    ]
}

// MARK: - Intent

/// "Show" is the only setting. Widgets placed while there was also a "Style" setting keep working: the
/// intent's name and its `show` parameter are unchanged, and the stored style has no parameter to fill.
@available(iOS 17.0, *)
struct TodayWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Mike"
    static let description = IntentDescription("Choose which scores this widget shows")

    @Parameter(title: "Show", default: .both)
    var show: TodayWidgetContent

    init() {
        self.show = .both
    }

    init(show: TodayWidgetContent) {
        self.show = show
    }

    static var parameterSummary: some ParameterSummary {
        Summary("Show \(\.$show)")
    }
}

// MARK: - Entry

@available(iOS 17.0, *)
struct TodayWidgetEntry: TimelineEntry {
    let date: Date
    let content: TodayWidgetContent
    let snapshot: TodayWidgetSnapshot?
}

// MARK: - Provider

@available(iOS 17.0, *)
struct TodayWidgetProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TodayWidgetEntry {
        TodayWidgetEntry(date: .now, content: .both, snapshot: nil)
    }

    func snapshot(for configuration: TodayWidgetIntent, in context: Context) async -> TodayWidgetEntry {
        let now = Date()
        return TodayWidgetEntry(date: now, content: configuration.show, snapshot: context.isPreview ? .galleryExample : .current(at: now))
    }

    func timeline(for configuration: TodayWidgetIntent, in context: Context) async -> Timeline<TodayWidgetEntry> {
        NutritionProvider.timeline { TodayWidgetEntry(date: $0, content: configuration.show, snapshot: $1) }
    }
}

// MARK: - Widget

@available(iOS 17.0, *)
struct MikeTodayWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: WidgetGallery.today.kind, intent: TodayWidgetIntent.self, provider: TodayWidgetProvider()) { entry in
            TodayWidgetView(entry: entry)
                .widgetURL(URL(string: entry.content == .micro ? WidgetGallery.vitamins.url : WidgetGallery.today.url))
        }
        .configurationDisplayName(WidgetGallery.today.name)
        .description(WidgetGallery.today.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

// MARK: - View

/// Today's Ring card. "Both" is the card itself: the score is one tap away, as in the app, and open under it on the large size. "Macronutrients" leaves
/// the score out and gives the macros bars. "Micronutrients" is the score with the lowest nutrients.
@available(iOS 17.0, *)
struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TodayWidgetEntry

    var body: some View {
        RingCard { theme in
            if entry.content == .micro, let snapshot = entry.snapshot {
                micro(snapshot, theme)
            } else if entry.content != .micro, let snapshot = entry.snapshot, let ring = snapshot.card {
                switch family {
                case .systemLarge:
                    if entry.content == .macro { largeMacro(ring, theme) } else { largeBoth(ring, snapshot, theme) }
                case .systemMedium:
                    HStack(spacing: 16) {
                        CalorieRing(ring: ring, diameter: 124, theme: theme)
                        if entry.content == .macro {
                            MacroBars(ring: ring, theme: theme, rowHeight: 42)
                        } else {
                            VStack(spacing: 8) {
                                MacroGrid(ring: ring, theme: theme, rowHeight: 28)
                                ScoreLink(score: snapshot.micro, theme: theme)
                            }
                        }
                    }
                default:
                    VStack(spacing: 8) {
                        CalorieRing(ring: ring, diameter: 100, theme: theme, amountSize: 22, wordSize: 12)
                        MacroLetters(ring: ring, theme: theme)
                    }
                }
            } else {
                OpenMikeFirst(title: entry.content == .micro ? "Vitamins" : "Today", theme: theme)
            }
        }
    }

    private func largeMacro(_ ring: TodayWidgetSnapshot.Ring, _ theme: RingTheme) -> some View {
        VStack(spacing: 16) {
            CalorieRing(ring: ring, diameter: 164, theme: theme, amountSize: 38, wordSize: 17)
            MacroBars(ring: ring, theme: theme, size: 15, amountSize: 18, rowHeight: 46)
        }
    }

    /// The card, and under it what its button opens.
    private func largeBoth(_ ring: TodayWidgetSnapshot.Ring, _ snapshot: TodayWidgetSnapshot, _ theme: RingTheme) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 16) {
                CalorieRing(ring: ring, diameter: 124, theme: theme)
                MacroGrid(ring: ring, theme: theme, rowHeight: 32)
            }
            Spacer(minLength: 0)
            Hairline(theme: theme)
            Spacer(minLength: 0)
            if let url = URL(string: WidgetGallery.vitamins.url) {
                Link(destination: url) {
                    HStack(spacing: 16) {
                        ScoreRing(score: snapshot.micro, diameter: 124, theme: theme)
                        FamilyBars(score: snapshot.micro, theme: theme)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func micro(_ snapshot: TodayWidgetSnapshot, _ theme: RingTheme) -> some View {
        switch family {
        case .systemLarge:
            LargeVitamins(snapshot: snapshot, theme: theme)
        case .systemMedium:
            HStack(spacing: 16) {
                ScoreRing(score: snapshot.micro, diameter: 124, theme: theme)
                LowestNutrients(snapshot: snapshot, theme: theme, count: 4)
            }
        default:
            VStack(alignment: .leading, spacing: 4) {
                SmallScore(score: snapshot.micro, theme: theme)
                LowestNutrients(snapshot: snapshot, theme: theme, count: 3, size: 12, amountSize: 13, rowHeight: 17)
                    .frame(maxHeight: .infinity, alignment: .top)
            }
        }
    }
}

/// "P 112  C 150  F 48", as under a meal on Today. The letters carry the ring's colours in the app's text tones, and still tell the macros apart without them.
@available(iOS 17.0, *)
private struct MacroLetters: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    let ring: TodayWidgetSnapshot.Ring
    let theme: RingTheme

    private func color(_ id: String) -> Color {
        guard renderingMode == .fullColor else { return theme.quiet }
        let dark = colorScheme == .dark
        switch id {
        case "protein": return Color(rgb: dark ? 0x7ED35F : 0x2F7D1A)
        case "carbohydrates": return Color(rgb: dark ? 0x8FACFF : 0x2B55C9)
        case "totalFat": return Color(rgb: dark ? 0xFF9080 : 0xC23A28)
        default: return theme.quiet
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(ring.macros.enumerated()), id: \.element.id) { index, macro in
                if index > 0 { Spacer(minLength: 4) }
                HStack(spacing: 3) {
                    Text(String(macro.label.prefix(1))).amount(13, color(macro.id))
                    Text(macro.grams.map { "\($0)" } ?? "–").amount(14, theme.ink)
                }
            }
        }
        .frame(height: 18)
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ring.rows(theme, dots: false).map(\.spoken).joined(separator: ", "))
    }
}

/// The way to every vitamin and mineral: "Score & vitamins" on Today's card, with the score already on it.
@available(iOS 17.0, *)
private struct ScoreLink: View {
    let score: TodayWidgetSnapshot.Score
    let theme: RingTheme

    var body: some View {
        if let url = URL(string: WidgetGallery.vitamins.url) {
            Link(destination: url) {
                HStack(spacing: 8) {
                    Text("Vitamin score").word(13, theme.ink)
                    Spacer(minLength: 0)
                    Text(score.score.map { "\($0)" } ?? "–").amount(16, theme.ink).privacySensitive()
                    Chevron().stroke(theme.ink, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round)).frame(width: 5, height: 9)
                }
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(theme.track, in: Capsule())
            }
            .accessibilityLabel(score.score.map { "Vitamin score \($0) of 100" } ?? "Vitamin score, none yet")
        }
    }
}

private struct Chevron: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        return path
    }
}

// MARK: - Water

/// One tap on the Water widget. It never opens the app: the tap waits in the App Group until Mike is next open.
@available(iOS 17.0, *)
struct LogWaterIntent: AppIntent {
    static let title: LocalizedStringResource = "Log water"
    static let description = IntentDescription("Adds water to today's log")
    static let openAppWhenRun: Bool = false
    static let isDiscoverable: Bool = false

    @Parameter(title: "Milliliters", default: 250)
    var milliliters: Double

    init() {
        self.milliliters = 250
    }

    init(milliliters: Double) {
        self.milliliters = milliliters
    }

    func perform() async throws -> some IntentResult {
        WaterWidgetState.addTap(milliliters: milliliters, at: Date())
        return .result()
    }
}

@available(iOS 17.0, *)
struct WaterWidgetEntry: TimelineEntry {
    let date: Date
    let state: WaterWidgetState?
    let totalMl: Double
}

@available(iOS 17.0, *)
struct WaterWidgetProvider: TimelineProvider {
    private static let galleryState = WaterWidgetState(date: "", cutoffHour: 0, unit: "oz", goalMl: 1893, totalMl: 1183)

    func placeholder(in context: Context) -> WaterWidgetEntry {
        WaterWidgetEntry(date: Date(), state: Self.galleryState, totalMl: Self.galleryState.totalMl)
    }

    func getSnapshot(in context: Context, completion: @escaping (WaterWidgetEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : entry(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WaterWidgetEntry>) -> Void) {
        let now = Date()
        let current = entry(at: now)
        guard let cutoffHour = current.state?.cutoffHour,
              let nextDay = WidgetDay.next(after: now, cutoffHour: cutoffHour) else {
            completion(Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60))))
            return
        }
        completion(Timeline(entries: [current, entry(at: nextDay)], policy: .after(nextDay)))
    }

    private func entry(at date: Date) -> WaterWidgetEntry {
        let state = WaterWidgetState.load()
        return WaterWidgetEntry(date: date, state: state, totalMl: state?.total(at: date) ?? 0)
    }
}

@available(iOS 17.0, *)
struct MikeWaterWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WaterWidgetState.kind, provider: WaterWidgetProvider()) { entry in
            WaterWidgetView(entry: entry)
                .widgetURL(URL(string: WidgetGallery.water.url))
        }
        .configurationDisplayName(WidgetGallery.water.name)
        .description(WidgetGallery.water.about)
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct WaterWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    let entry: WaterWidgetEntry

    private var water: Color {
        guard renderingMode == .fullColor else { return .primary }
        return Color(rgb: colorScheme == .dark ? 0x7CC0DA : 0x2F7E9E)
    }

    var body: some View {
        RingCard { theme in
            if let state = entry.state {
                content(state, theme)
            } else {
                OpenMikeFirst(title: "Water", theme: theme)
            }
        }
    }

    private func content(_ state: WaterWidgetState, _ theme: RingTheme) -> some View {
        let total = state.shown(entry.totalMl)
        let goal = state.shown(state.goalMl)
        let complete = total >= goal
        let fill = complete ? 1 : min(1, max(0, entry.totalMl / state.goalMl))
        let medium = family == .systemMedium
        // Milliliters are long: on a small widget the amount steps back so the goal still fits beside it.
        let compact = !medium && total >= 1_000
        let wordSize: CGFloat = medium ? 15 : compact ? 12 : 13
        let amounts = medium ? state.quickAmounts : Array(state.quickAmounts.prefix(1))
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Drop().fill(water).frame(width: 10, height: 14).widgetAccentable().accessibilityHidden(true)
                Text("Water").word(14, theme.ink)
                if complete {
                    Spacer(minLength: 0)
                    Text("goal met").amount(13, theme.ink).privacySensitive().accessibilityHidden(true)
                }
            }
            .frame(height: 20)
            Spacer(minLength: 0)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(total.formatted()).amount(medium ? 32 : total >= 10_000 ? 17 : compact ? 20 : 26, theme.ink).contentTransition(.numericText()).layoutPriority(1)
                Text("of \(goal.formatted()) \(state.unitLabel)").word(wordSize, theme.quiet)
            }
            .frame(height: medium ? 36 : 32)
            .privacySensitive()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(total.formatted()) of \(goal.formatted()) \(state.unitLabel) of water\(complete ? ", goal met" : "")")
            MeterBar(fill: fill, color: water, track: theme.track, height: 8)
                .padding(.top, 4)
                .privacySensitive()
            Spacer(minLength: 0)
            HStack(spacing: 8) {
                ForEach(amounts, id: \.self) { amount in
                    Button(intent: LogWaterIntent(milliliters: state.milliliters(for: amount))) {
                        Text("+ \(amount) \(state.unitLabel)")
                            .word(14, theme.ink)
                            .frame(maxWidth: .infinity)
                            .frame(height: 36)
                            .background(water.opacity(0.22), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Add \(amount) \(state.unitLabel) of water")
                }
            }
        }
    }
}

/// Mike's water icon.
private struct Drop: Shape {
    func path(in rect: CGRect) -> Path {
        // Drawn on 12 x 18, from the icon's own path.
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x / 12 * rect.width, y: rect.minY + y / 18 * rect.height) }
        var path = Path()
        path.move(to: at(6, 0))
        path.addCurve(to: at(0, 12), control1: at(3, 5), control2: at(0, 8))
        path.addCurve(to: at(6, 18), control1: at(0, 15.3), control2: at(2.7, 18))
        path.addCurve(to: at(12, 12), control1: at(9.3, 18), control2: at(12, 15.3))
        path.addCurve(to: at(6, 0), control1: at(12, 8), control2: at(9, 5))
        path.closeSubpath()
        return path
    }
}

// MARK: - The workout Live Activity

/// The colours of the workout Live Activity.
struct WidgetTheme {
    let background: Color
    let ink: Color
    let muted: Color
    let track: Color
    let clay: Color

    static func palette(_ colorScheme: ColorScheme) -> WidgetTheme {
        if colorScheme == .dark {
            return WidgetTheme(
                background: Color(hex: 0x191815),
                ink: Color(hex: 0xF5F1E9),
                muted: Color(hex: 0xB8B2A9),
                track: Color(hex: 0x2E2B26),
                clay: Color(hex: 0xE8A87C)
            )
        }
        return WidgetTheme(
            background: Color(hex: 0xFAF7F2),
            ink: Color(hex: 0x1C1A17),
            muted: Color(hex: 0x78716C),
            track: Color(hex: 0xE8E2D9),
            clay: Color(hex: 0xC97B4A)
        )
    }
}

private extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 255) / 255,
            green: Double((hex >> 8) & 255) / 255,
            blue: Double(hex & 255) / 255
        )
    }
}
