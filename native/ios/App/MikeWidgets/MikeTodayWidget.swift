import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Style

@available(iOS 17.0, *)
enum TodayWidgetStyle: String, AppEnum {
    case ledger, orbit, bands

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Style"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .ledger: DisplayRepresentation(title: "Ledger", subtitle: "Score with a segment meter, macros on the right"),
        .orbit: DisplayRepresentation(title: "Orbit", subtitle: "Calories ring around the score, macros on the right"),
        .bands: DisplayRepresentation(title: "Bands", subtitle: "Score row above three macro columns")
    ]
}

// MARK: - Content

@available(iOS 17.0, *)
enum TodayWidgetContent: String, AppEnum {
    case micro, macro, both

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Nutrients"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .micro: DisplayRepresentation(title: "Micronutrients", subtitle: "Micro score and what is still to go"),
        .macro: DisplayRepresentation(title: "Macronutrients", subtitle: "Protein, carbs and fat"),
        .both: DisplayRepresentation(title: "Both", subtitle: "Micros first, macros beside them")
    ]
}

// MARK: - Intent

@available(iOS 17.0, *)
struct TodayWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Mike"
    static let description = IntentDescription("Choose which scores this widget shows")

    @Parameter(title: "Show", default: .both)
    var show: TodayWidgetContent

    @Parameter(title: "Style", default: .orbit)
    var style: TodayWidgetStyle

    init() {
        self.show = .both
        self.style = .orbit
    }

    init(show: TodayWidgetContent, style: TodayWidgetStyle = .orbit) {
        self.show = show
        self.style = style
    }

    static var parameterSummary: some ParameterSummary {
        Summary("Show \(\.$show)") {
            \.$style
        }
    }
}

// MARK: - Entry

@available(iOS 17.0, *)
struct TodayWidgetEntry: TimelineEntry {
    let date: Date
    let content: TodayWidgetContent
    let style: TodayWidgetStyle
    let snapshot: TodayWidgetSnapshot?
}

// MARK: - Provider

@available(iOS 17.0, *)
struct TodayWidgetProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TodayWidgetEntry {
        TodayWidgetEntry(date: .now, content: .both, style: .orbit, snapshot: nil)
    }

    func snapshot(for configuration: TodayWidgetIntent, in context: Context) async -> TodayWidgetEntry {
        let now = Date()
        let snapshot = context.isPreview ? Self.galleryExample : TodayWidgetSnapshot.load(at: now)
        return TodayWidgetEntry(date: now, content: configuration.show, style: configuration.style, snapshot: snapshot)
    }

    func timeline(for configuration: TodayWidgetIntent, in context: Context) async -> Timeline<TodayWidgetEntry> {
        let now = Date()
        let snapshot = TodayWidgetSnapshot.load(at: now)
        let current = TodayWidgetEntry(date: now, content: configuration.show, style: configuration.style, snapshot: snapshot)
        guard let nextDay = snapshot?.nextDay(after: now) else {
            // Retry periodically instead of `.never` so a widget added before the
            // first snapshot (or after midnight rollover) refreshes automatically.
            return Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60)))
        }
        let expired = TodayWidgetEntry(date: nextDay, content: configuration.show, style: configuration.style, snapshot: nil)
        return Timeline(entries: [current, expired], policy: .after(nextDay))
    }

    // Illustrative values for the system gallery.
    private static let galleryExample = TodayWidgetSnapshot(
        date: "", cutoffHour: 0, updatedAt: 0,
        micro: .init(score: 68, covered: 14, total: 22),
        calories: .init(value: "1,420", target: "2,000", fill: 0.71),
        lowest: [
            .init(id: "vitaminD", label: "Vitamin D", value: "40%", fill: 0.4),
            .init(id: "magnesium", label: "Magnesium", value: "55%", fill: 0.55),
            .init(id: "potassium", label: "Potassium", value: "58%", fill: 0.58),
            .init(id: "folate", label: "Folate", value: "66%", fill: 0.66)
        ],
        macros: [
            .init(id: "protein", label: "Protein", value: "92 / 100 g", fill: 0.92, grams: 92, targetGrams: 100),
            .init(id: "carbohydrates", label: "Carbs", value: "156 / 200 g", fill: 0.78, grams: 156, targetGrams: 200),
            .init(id: "totalFat", label: "Fat", value: "42 / 60 g", fill: 0.7, grams: 42, targetGrams: 60)
        ]
    )
}

// MARK: - Theme

struct WidgetTheme {
    let background: Color
    let ink: Color
    let muted: Color
    let track: Color
    let clay: Color
    let protein: Color
    let carbs: Color
    let fat: Color

    static func palette(_ colorScheme: ColorScheme) -> WidgetTheme {
        if colorScheme == .dark {
            return WidgetTheme(
                background: Color(hex: 0x191815),
                ink: Color(hex: 0xF5F1E9),
                muted: Color(hex: 0xB8B2A9),
                track: Color(hex: 0x2E2B26),
                clay: Color(hex: 0xE8A87C),
                protein: Color(hex: 0x93AEE3),
                carbs: Color(hex: 0xE3B062),
                fat: Color(hex: 0xE2876F)
            )
        }
        return WidgetTheme(
            background: Color(hex: 0xFAF7F2),
            ink: Color(hex: 0x1C1A17),
            muted: Color(hex: 0x78716C),
            track: Color(hex: 0xE8E2D9),
            clay: Color(hex: 0xC97B4A),
            protein: Color(hex: 0x6B8CC7),
            carbs: Color(hex: 0xB8842E),
            fat: Color(hex: 0xC95F42)
        )
    }

    func macroColor(for id: String) -> Color {
        switch id {
        case "protein": return protein
        case "carbohydrates": return carbs
        case "totalFat": return fat
        default: return clay
        }
    }
}

// MARK: - Widget

@available(iOS 17.0, *)
struct MikeTodayWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "MikeToday", intent: TodayWidgetIntent.self, provider: TodayWidgetProvider()) { entry in
            TodayWidgetView(entry: entry)
                .widgetURL(URL(string: "mike://today"))
        }
        .configurationDisplayName("Today")
        .description("Choose which scores this widget shows")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

// MARK: - View

@available(iOS 17.0, *)
struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: TodayWidgetEntry

    private let referenceHeight: CGFloat = 158
    private var medium: Bool { family == .systemMedium }
    private var theme: WidgetTheme { WidgetTheme.palette(colorScheme) }
    private var micro: TodayWidgetSnapshot.Score? { entry.snapshot?.micro }
    private var calories: TodayWidgetSnapshot.Calories? { entry.snapshot?.calories }
    private var lowest: [TodayWidgetSnapshot.Reading] { entry.snapshot?.lowest ?? [] }
    private var macros: [TodayWidgetSnapshot.Macro] { entry.snapshot?.macros ?? [] }

    private var hasContent: Bool {
        let hasMicro = entry.content != .macro && micro?.score != nil
        let hasMacro = entry.content != .micro && macros.contains { $0.grams != nil }
        return hasMicro || hasMacro
    }

    var body: some View {
        GeometryReader { geometry in
            let width: CGFloat = medium ? 338 : 158
            let rawScale = min(geometry.size.width / width, geometry.size.height / referenceHeight)
            let scale = rawScale.isFinite && rawScale > 0.01 ? rawScale : 1
            layout
                .frame(width: width, height: referenceHeight)
                .scaleEffect(scale)
                .frame(width: max(0, geometry.size.width), height: max(0, geometry.size.height))
        }
        .containerBackground(for: .widget) {
            ContainerRelativeShape()
                .fill(theme.background)
                .overlay {
                    if colorScheme == .dark {
                        ContainerRelativeShape().strokeBorder(.white.opacity(0.08), lineWidth: 1)
                    }
                }
        }
    }

    @ViewBuilder
    private var layout: some View {
        if hasContent {
            switch (medium, entry.content, entry.style) {
            // Small
            case (false, .micro, .ledger): ledgerMicroSmall
            case (false, .micro, .orbit): orbitMicroSmall
            case (false, .micro, .bands): bandsMicroSmall
            case (false, .macro, .orbit): orbitMacroSmall
            case (false, .macro, _): macroSmall
            case (false, .both, .ledger): ledgerBothSmall
            case (false, .both, .orbit): orbitBothSmall
            case (false, .both, .bands): bandsBothSmall
            // Medium
            case (true, .micro, .ledger): ledgerMicroMedium
            case (true, .micro, .orbit): orbitMicroMedium
            case (true, .micro, .bands): bandsMicroMedium
            case (true, .macro, .ledger): ledgerMacroMedium
            case (true, .macro, .orbit): orbitMacroMedium
            case (true, .macro, .bands): bandsMacroMedium
            case (true, .both, .ledger): ledgerBothMedium
            case (true, .both, .orbit): orbitBothMedium
            case (true, .both, .bands): bandsBothMedium
            }
        } else {
            empty
        }
    }

    // MARK: Empty

    private var empty: some View {
        let syncedToday = entry.snapshot != nil
        return VStack(alignment: .leading, spacing: 12) {
            header(entry.content == .micro ? "Micro score" : entry.content == .macro ? "Macros" : "Today")
            if entry.content != .macro {
                Text("—")
                    .font(.system(size: 32, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .monospacedDigit()
            }
            line(syncedToday ? "No food logged yet" : "Open Mike to update", size: 12, color: theme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(16)
    }

    // MARK: - Shared components

    private func header(_ title: String, showsMark: Bool = true) -> some View {
        HStack(spacing: 6) {
            if showsMark {
                Image("WidgetMark")
                    .resizable()
                    .frame(width: 26.4, height: 26.4)
                    .frame(width: 20, height: 20)
                    .clipped()
                    .accessibilityHidden(true)
            }
            line(title, size: 13, weight: .semibold, color: theme.ink)
        }
        .accessibilityAddTraits(.isHeader)
    }

    private func line(_ title: String, size: CGFloat, weight: Font.Weight = .regular, color: Color) -> some View {
        Text(title)
            .font(.system(size: size, weight: weight))
            .foregroundStyle(color)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    private func figure(_ title: String, size: CGFloat, weight: Font.Weight = .regular, color: Color) -> some View {
        line(title, size: size, weight: weight, color: color).monospacedDigit()
    }

    /// A horizontal meter of thin vertical segments, filled clay up to the score percentage.
    private func segmentMeter(score: Int?, segmentCount: Int, height: CGFloat, segmentWidth: CGFloat = 3) -> some View {
        let progress = min(1, max(0, Double(score ?? 0) / 100))
        let filled = Int((progress * Double(segmentCount)).rounded())
        return HStack(spacing: 2) {
            ForEach(0..<segmentCount, id: \.self) { index in
                Capsule()
                    .fill(index < filled ? theme.clay : theme.track)
                    .frame(width: segmentWidth, height: height)
            }
        }
        .frame(height: height)
        .privacySensitive()
        .accessibilityHidden(true)
    }

    /// A circular progress ring with the score inside.
    private func progressRing(score: TodayWidgetSnapshot.Score?, size: CGFloat, weight: CGFloat, typeSize: CGFloat) -> some View {
        let progress = min(1, max(0, Double(score?.score ?? 0) / 100))
        return ZStack {
            Circle().strokeBorder(theme.track, lineWidth: weight)
            Circle()
                .inset(by: weight / 2)
                .trim(from: 0, to: progress)
                .stroke(theme.clay, lineWidth: weight)
                .rotationEffect(.degrees(-90))
                .widgetAccentable()
            figure(score?.score.map(String.init) ?? "—", size: typeSize, weight: .semibold, color: theme.ink)
        }
        .frame(width: size, height: size)
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Micro score")
        .accessibilityValue(score?.score.map { "\($0) out of 100" } ?? "Unavailable")
    }

    /// Orbit's rings: calories travel the outer track, the micro score the inner
    /// one. Without a calorie target there is nothing to orbit, so the micro ring
    /// takes the full size.
    @ViewBuilder
    private func orbitRings(size: CGFloat, weight: CGFloat, typeSize: CGFloat) -> some View {
        if let calories, calories.target != nil {
            ZStack {
                calorieRing(fill: calories.fill, size: size, weight: weight)
                progressRing(score: micro, size: size - 2 * (weight + 2), weight: weight, typeSize: typeSize)
            }
            .frame(width: size, height: size)
        } else {
            progressRing(score: micro, size: size, weight: weight, typeSize: typeSize)
        }
    }

    /// The calorie arc, in ink so it pairs with the calorie figure.
    private func calorieRing(fill: Double, size: CGFloat, weight: CGFloat) -> some View {
        ZStack {
            Circle().strokeBorder(theme.track, lineWidth: weight)
            Circle()
                .inset(by: weight / 2)
                .trim(from: 0, to: fill)
                .stroke(theme.ink, style: StrokeStyle(lineWidth: weight, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .frame(width: size, height: size)
        .privacySensitive()
        .accessibilityHidden(true)
    }

    /// Calories as a headline: "1,420" with "/ 2,000 kcal" beside it or "of 2,000 kcal" beneath.
    private func calorieFigure(_ calories: TodayWidgetSnapshot.Calories, size: CGFloat, unitSize: CGFloat, stacked: Bool = false) -> some View {
        let unit = calories.target.map { "\(stacked ? "of" : "/") \($0) kcal" } ?? "kcal"
        let stack = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 4))
        return stack {
            figure(calories.value, size: size, weight: .bold, color: theme.ink)
                .layoutPriority(1)
            figure(unit, size: unitSize, color: theme.muted)
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Calories")
        .accessibilityValue(calories.target.map { "\(calories.value) of \($0)" } ?? calories.value)
    }

    /// A slim horizontal bar filled with the macro's color.
    private func macroBar(fill: Double, color: Color, height: CGFloat) -> some View {
        let clamped = fill.isFinite ? min(1, max(0, fill)) : 0
        return GeometryReader { geometry in
            let barWidth = geometry.size.width.isFinite && geometry.size.width > 0 ? geometry.size.width * clamped : 0
            Capsule().fill(theme.track)
                .overlay(alignment: .leading) {
                    Capsule()
                        .fill(color)
                        .frame(width: barWidth)
                }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }

    /// One macro row: label on the left, value right-aligned, slim bar beneath.
    private func macroRow(_ macro: TodayWidgetSnapshot.Macro, compact: Bool) -> some View {
        let color = theme.macroColor(for: macro.id)
        return VStack(spacing: compact ? 2 : 3) {
            HStack(spacing: 5) {
                line(macro.label, size: compact ? 10 : 12, color: theme.muted)
                Spacer(minLength: 0)
                figure(macro.value, size: compact ? 10 : 12, weight: .semibold, color: theme.ink)
                    .layoutPriority(1)
            }
            if macro.targetGrams != nil {
                macroBar(fill: macro.fill, color: color, height: compact ? 3 : 4)
            }
        }
        .accessibilityElement(children: .combine)
        .privacySensitive()
    }

    /// Three stacked macro rows for the right panel of Ledger/Orbit medium.
    private func macroRowsStacked(compact: Bool = false) -> some View {
        VStack(spacing: compact ? 6 : 10) {
            ForEach(macros) { macro in
                macroRow(macro, compact: compact)
            }
        }
    }

    /// Compact macro rows for small widgets: label + value only, tiny bar.
    private func macroRowsCompact() -> some View {
        VStack(spacing: 4) {
            ForEach(macros) { macro in
                HStack(spacing: 6) {
                    Circle()
                        .fill(theme.macroColor(for: macro.id))
                        .frame(width: 6, height: 6)
                    line(macro.label, size: 10, color: theme.muted)
                    Spacer(minLength: 0)
                    figure(macro.value, size: 10, weight: .semibold, color: theme.ink)
                        .layoutPriority(1)
                }
                .accessibilityElement(children: .combine)
                .privacySensitive()
            }
        }
    }

    /// Target stat: "14/22" large with "on target" beneath.
    private func targetStat(_ score: TodayWidgetSnapshot.Score?, size: CGFloat) -> some View {
        Group {
            if let score, score.score != nil {
                VStack(alignment: .leading, spacing: 0) {
                    figure("\(score.covered)/\(score.total)", size: size, weight: .semibold, color: theme.ink)
                    line("on target", size: 11, color: theme.muted)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(score.covered) of \(score.total) on target")
                .privacySensitive()
            }
        }
    }

    /// Inline target text: "14/22 on target".
    private func targetInline(_ score: TodayWidgetSnapshot.Score?, size: CGFloat = 11) -> some View {
        Group {
            if let score, score.score != nil {
                figure("\(score.covered)/\(score.total) on target", size: size, color: theme.muted)
                    .privacySensitive()
            }
        }
    }

    // MARK: - Ledger style

    /// Ledger medium + both: left score panel with segment meter, right macro rows.
    private var ledgerBothMedium: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                header("Micro score")
                figure(micro?.score.map(String.init) ?? "—", size: 42, weight: .bold, color: theme.ink)
                    .privacySensitive()
                segmentMeter(score: micro?.score, segmentCount: 20, height: 22, segmentWidth: 4)
                    .frame(width: 130, alignment: .leading)
                targetInline(micro, size: 11)
            }
            .frame(width: 140, alignment: .leading)

            VStack(alignment: .leading, spacing: 4) {
                header("Macros", showsMark: false)
                macroRowsStacked()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(16)
    }

    /// Ledger medium + micro only: score panel full width, lowest nutrients below.
    private var ledgerMicroMedium: some View {
        VStack(alignment: .leading, spacing: 10) {
            header("Micro score")
            HStack(alignment: .bottom, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    figure(micro?.score.map(String.init) ?? "—", size: 42, weight: .bold, color: theme.ink)
                        .privacySensitive()
                    segmentMeter(score: micro?.score, segmentCount: 20, height: 22, segmentWidth: 4)
                        .frame(width: 180, alignment: .leading)
                    targetInline(micro, size: 11)
                }
                if !lowest.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        line("Still to go", size: 12, weight: .semibold, color: theme.muted)
                        ForEach(lowest.prefix(4)) { reading in
                            HStack(spacing: 6) {
                                line(reading.label, size: 12, color: theme.muted)
                                Spacer(minLength: 0)
                                figure(reading.value, size: 12, weight: .semibold, color: theme.ink)
                            }
                            .accessibilityElement(children: .combine)
                            .privacySensitive()
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(16)
    }

    /// Ledger medium + macro only: macro rows full width.
    private var ledgerMacroMedium: some View {
        VStack(alignment: .leading, spacing: 10) {
            header("Macros")
            macroRowsStacked()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    /// Ledger small + both: score + segments on top, compact macros below.
    private var ledgerBothSmall: some View {
        VStack(alignment: .leading, spacing: 4) {
            header("Micro score")
            HStack(alignment: .bottom, spacing: 8) {
                figure(micro?.score.map(String.init) ?? "—", size: 28, weight: .bold, color: theme.ink)
                    .privacySensitive()
                segmentMeter(score: micro?.score, segmentCount: 12, height: 16, segmentWidth: 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            targetInline(micro, size: 10)
            macroRowsCompact()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    /// Ledger small + micro only: score + segments + target.
    private var ledgerMicroSmall: some View {
        VStack(alignment: .leading, spacing: 3) {
            header("Micro score")
            figure(micro?.score.map(String.init) ?? "—", size: 26, weight: .bold, color: theme.ink)
                .privacySensitive()
            segmentMeter(score: micro?.score, segmentCount: 16, height: 14, segmentWidth: 3)
                .frame(maxWidth: .infinity, alignment: .leading)
            targetInline(micro, size: 11)
            if !lowest.isEmpty {
                ForEach(lowest.prefix(2)) { reading in
                    HStack(spacing: 6) {
                        line(reading.label, size: 11, color: theme.muted)
                        Spacer(minLength: 0)
                        figure(reading.value, size: 11, weight: .semibold, color: theme.ink)
                    }
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    // MARK: - Orbit style

    /// Orbit medium + both: calories orbit the micro score, and head the macro rows.
    private var orbitBothMedium: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                header("Micro score")
                HStack(spacing: 10) {
                    orbitRings(size: 92, weight: 7, typeSize: 24)
                    targetStat(micro, size: 18)
                }
            }
            .frame(width: 154, alignment: .leading)

            VStack(alignment: .leading, spacing: calories == nil ? 4 : 8) {
                if let calories {
                    calorieFigure(calories, size: 22, unitSize: 12)
                } else {
                    header("Macros", showsMark: false)
                }
                macroRowsStacked()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(16)
    }

    /// Orbit medium + micro only: ring + target, lowest nutrients beside.
    private var orbitMicroMedium: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                header("Micro score")
                progressRing(score: micro, size: 72, weight: 8, typeSize: 26)
                targetInline(micro, size: 11)
            }
            .frame(width: 120, alignment: .leading)

            if !lowest.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    line("Still to go", size: 12, weight: .semibold, color: theme.muted)
                    ForEach(lowest) { reading in
                        HStack(spacing: 8) {
                            line(reading.label, size: 12, color: theme.ink)
                                .frame(width: 72, alignment: .leading)
                            macroBar(fill: reading.fill, color: theme.clay, height: 4)
                                .frame(width: 52)
                            figure(reading.value, size: 12, weight: .semibold, color: theme.ink)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .accessibilityElement(children: .combine)
                        .privacySensitive()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(16)
    }

    /// Orbit medium + macro only: calories in their ring, macro rows beside it.
    @ViewBuilder
    private var orbitMacroMedium: some View {
        if let calories {
            HStack(spacing: 18) {
                if calories.target != nil {
                    ZStack {
                        calorieRing(fill: calories.fill, size: 116, weight: 9)
                        calorieFigure(calories, size: 24, unitSize: 11, stacked: true)
                            .frame(width: 84)
                    }
                } else {
                    calorieFigure(calories, size: 30, unitSize: 12, stacked: true)
                }
                macroRowsStacked()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(16)
        } else {
            ledgerMacroMedium
        }
    }

    /// Orbit small + macro only: calories head the macro rows.
    @ViewBuilder
    private var orbitMacroSmall: some View {
        if let calories {
            VStack(alignment: .leading, spacing: 8) {
                calorieFigure(calories, size: 22, unitSize: 11)
                Spacer(minLength: 0)
                macroRowsStacked()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(16)
        } else {
            macroSmall
        }
    }

    /// Orbit small + both: rings beside the calories, micros and macros below.
    private var orbitBothSmall: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let calories {
                HStack(spacing: 6) {
                    orbitRings(size: 56, weight: 5, typeSize: 16)
                    calorieFigure(calories, size: 20, unitSize: 10, stacked: true)
                }
                Spacer(minLength: 0)
                VStack(spacing: 4) {
                    microRowCompact
                    macroRowsCompact()
                }
            } else {
                HStack(spacing: 10) {
                    progressRing(score: micro, size: 44, weight: 5, typeSize: 16)
                    VStack(alignment: .leading, spacing: 0) {
                        line("Micro score", size: 12, weight: .semibold, color: theme.ink)
                        targetInline(micro, size: 10)
                    }
                }
                Spacer(minLength: 0)
                macroRowsCompact()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    /// The micro line above the compact macros: its clay dot names the clay ring.
    private var microRowCompact: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(theme.clay)
                .frame(width: 6, height: 6)
            line("Micros", size: 10, color: theme.muted)
            Spacer(minLength: 0)
            figure(micro?.score == nil ? "—" : "\(micro?.covered ?? 0)/\(micro?.total ?? 0) on target", size: 10, weight: .semibold, color: theme.ink)
                .layoutPriority(1)
        }
        .accessibilityElement(children: .combine)
        .privacySensitive()
    }

    /// Orbit small + micro only: mini ring + target + lowest.
    private var orbitMicroSmall: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                progressRing(score: micro, size: 54, weight: 6, typeSize: 20)
                targetStat(micro, size: 18)
            }
            if !lowest.isEmpty {
                ForEach(lowest.prefix(2)) { reading in
                    HStack(spacing: 6) {
                        line(reading.label, size: 11, color: theme.muted)
                        Spacer(minLength: 0)
                        figure(reading.value, size: 11, weight: .semibold, color: theme.ink)
                    }
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    // MARK: - Bands style

    /// Bands medium + both: full-width micro row on top, three macro columns below.
    private var bandsBothMedium: some View {
        VStack(alignment: .leading, spacing: 12) {
            // Top row: Micro score   68   14/22 on target
            HStack(spacing: 10) {
                header("Micro score", showsMark: true)
                figure(micro?.score.map(String.init) ?? "—", size: 24, weight: .bold, color: theme.ink)
                    .privacySensitive()
                targetInline(micro, size: 12)
                Spacer(minLength: 0)
            }

            // Three equal macro columns
            HStack(spacing: 12) {
                ForEach(macros) { macro in
                    VStack(alignment: .leading, spacing: 4) {
                        line(macro.label, size: 11, weight: .semibold, color: theme.muted)
                        if macro.targetGrams != nil {
                            macroBar(fill: macro.fill, color: theme.macroColor(for: macro.id), height: 6)
                        }
                        figure(macro.value, size: 11, weight: .semibold, color: theme.ink)
                            .layoutPriority(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
        .padding(16)
    }

    /// Bands medium + micro only: top row + lowest nutrients in columns.
    private var bandsMicroMedium: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                header("Micro score", showsMark: true)
                figure(micro?.score.map(String.init) ?? "—", size: 24, weight: .bold, color: theme.ink)
                    .privacySensitive()
                targetInline(micro, size: 12)
                Spacer(minLength: 0)
            }
            if !lowest.isEmpty {
                HStack(spacing: 12) {
                    ForEach(lowest.prefix(4)) { reading in
                        VStack(alignment: .leading, spacing: 4) {
                            line(reading.label, size: 11, weight: .semibold, color: theme.muted)
                            macroBar(fill: reading.fill, color: theme.clay, height: 6)
                            figure(reading.value, size: 11, weight: .semibold, color: theme.ink)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityElement(children: .combine)
                        .privacySensitive()
                    }
                }
            }
        }
        .padding(16)
    }

    /// Bands medium + macro only: three macro columns full width.
    private var bandsMacroMedium: some View {
        VStack(alignment: .leading, spacing: 12) {
            header("Macros")
            HStack(spacing: 12) {
                ForEach(macros) { macro in
                    VStack(alignment: .leading, spacing: 4) {
                        line(macro.label, size: 12, weight: .semibold, color: theme.muted)
                        if macro.targetGrams != nil {
                            macroBar(fill: macro.fill, color: theme.macroColor(for: macro.id), height: 8)
                        }
                        figure(macro.value, size: 12, weight: .semibold, color: theme.ink)
                            .layoutPriority(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    /// Bands small + both: inline micro row, compact macros below.
    private var bandsBothSmall: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                line("Micro", size: 11, weight: .semibold, color: theme.muted)
                figure(micro?.score.map(String.init) ?? "—", size: 18, weight: .bold, color: theme.ink)
                    .privacySensitive()
                targetInline(micro, size: 10)
                Spacer(minLength: 0)
            }
            Spacer(minLength: 0)
            macroRowsCompact()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    /// Bands small + micro only: inline micro row + lowest nutrients.
    private var bandsMicroSmall: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                line("Micro", size: 11, weight: .semibold, color: theme.muted)
                figure(micro?.score.map(String.init) ?? "—", size: 20, weight: .bold, color: theme.ink)
                    .privacySensitive()
                targetInline(micro, size: 10)
                Spacer(minLength: 0)
            }
            if !lowest.isEmpty {
                ForEach(lowest.prefix(3)) { reading in
                    HStack(spacing: 6) {
                        line(reading.label, size: 11, color: theme.muted)
                        Spacer(minLength: 0)
                        figure(reading.value, size: 11, weight: .semibold, color: theme.ink)
                    }
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    // MARK: - Macro-only small (shared across styles)

    private var macroSmall: some View {
        VStack(alignment: .leading, spacing: 10) {
            header("Macros")
            VStack(spacing: 8) {
                ForEach(macros) { macro in
                    VStack(spacing: 3) {
                        HStack(spacing: 5) {
                            line(macro.label, size: 12, color: theme.muted)
                            Spacer(minLength: 0)
                            figure(macro.value, size: 12, weight: .semibold, color: theme.ink)
                                .layoutPriority(1)
                        }
                        if macro.targetGrams != nil {
                            macroBar(fill: macro.fill, color: theme.macroColor(for: macro.id), height: 4)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }
}

// MARK: - Color helper

private extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 255) / 255,
            green: Double((hex >> 8) & 255) / 255,
            blue: Double(hex & 255) / 255
        )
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
                .widgetURL(URL(string: "mike://today"))
        }
        .configurationDisplayName("Water")
        .description("Log water with one tap and see today's goal")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@available(iOS 17.0, *)
struct WaterWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: WaterWidgetEntry

    private var theme: WidgetTheme { WidgetTheme.palette(colorScheme) }
    private var water: Color { colorScheme == .dark ? Color(hex: 0x7CC0DA) : Color(hex: 0x2F7E9E) }

    var body: some View {
        Group {
            if let state = entry.state {
                content(state)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    header(complete: false)
                    Text("Open Mike to update")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.muted)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .containerBackground(theme.background, for: .widget)
    }

    private func header(complete: Bool) -> some View {
        HStack(spacing: 6) {
            Image(systemName: complete ? "checkmark.circle.fill" : "drop.fill")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(water)
                .accessibilityHidden(true)
            Text("Water")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.ink)
            Spacer(minLength: 0)
        }
    }

    private func content(_ state: WaterWidgetState) -> some View {
        let total = state.shown(entry.totalMl)
        let goal = state.shown(state.goalMl)
        let complete = total >= goal
        let fill = complete ? 1 : min(1, max(0, entry.totalMl / state.goalMl))
        let amounts = family == .systemMedium ? state.quickAmounts : Array(state.quickAmounts.prefix(1))
        return VStack(alignment: .leading, spacing: 8) {
            header(complete: complete)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(total.formatted())
                    .font(.system(size: 30, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(theme.ink)
                    .contentTransition(.numericText())
                Text(complete ? "Goal met" : "of \(goal.formatted()) \(state.unitLabel)")
                    .font(.system(size: 12))
                    .foregroundStyle(theme.muted)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .privacySensitive()
            .accessibilityElement(children: .combine)
            Capsule()
                .fill(theme.track)
                .frame(height: 8)
                .overlay(alignment: .leading) {
                    GeometryReader { geometry in
                        Capsule()
                            .fill(water)
                            .frame(width: max(0, geometry.size.width * fill))
                    }
                }
                .privacySensitive()
                .accessibilityHidden(true)
            Spacer(minLength: 0)
            HStack(spacing: 8) {
                ForEach(amounts, id: \.self) { amount in
                    Button(intent: LogWaterIntent(milliliters: state.milliliters(for: amount))) {
                        Text("+ \(amount) \(state.unitLabel)")
                            .font(.system(size: 13, weight: .semibold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .foregroundStyle(theme.ink)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(water.opacity(0.22), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Add \(amount) \(state.unitLabel) of water")
                }
            }
        }
    }
}
