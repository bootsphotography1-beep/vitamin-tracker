import AppIntents
import SwiftUI
import WidgetKit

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

@available(iOS 17.0, *)
struct TodayWidgetEntry: TimelineEntry {
    let date: Date
    let content: TodayWidgetContent
    let snapshot: TodayWidgetSnapshot?
}

@available(iOS 17.0, *)
struct TodayWidgetProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TodayWidgetEntry {
        TodayWidgetEntry(date: .now, content: .both, snapshot: nil)
    }

    func snapshot(for configuration: TodayWidgetIntent, in context: Context) async -> TodayWidgetEntry {
        let now = Date()
        let snapshot = context.isPreview ? Self.galleryExample : TodayWidgetSnapshot.load(at: now)
        return TodayWidgetEntry(date: now, content: configuration.show, snapshot: snapshot)
    }

    func timeline(for configuration: TodayWidgetIntent, in context: Context) async -> Timeline<TodayWidgetEntry> {
        let now = Date()
        let snapshot = TodayWidgetSnapshot.load(at: now)
        let current = TodayWidgetEntry(date: now, content: configuration.show, snapshot: snapshot)
        guard let nextDay = snapshot?.nextDay(after: now) else {
            // Retry periodically instead of `.never` so a widget added before the
            // first snapshot (or after midnight rollover) refreshes automatically.
            return Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60)))
        }
        let expired = TodayWidgetEntry(date: nextDay, content: configuration.show, snapshot: nil)
        return Timeline(entries: [current, expired], policy: .after(nextDay))
    }

    // Illustrative values for the system gallery.
    private static let galleryExample = TodayWidgetSnapshot(
        date: "", cutoffHour: 0, updatedAt: 0,
        micro: .init(score: 68, covered: 14, total: 22),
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

@available(iOS 17.0, *)
struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: TodayWidgetEntry

    private let referenceHeight: CGFloat = 158
    private var medium: Bool { family == .systemMedium }
    private var dark: Bool { colorScheme == .dark }
    private var ink: Color { dark ? Color(hex: 0xF4F5F6) : Color(hex: 0x111417) }
    private var muted: Color { dark ? Color(hex: 0x9BA3A3) : Color(hex: 0x5F6668) }
    private var track: Color { dark ? Color(hex: 0x273030) : Color(hex: 0xE3E8E9) }
    private var microColor: Color { dark ? Color(hex: 0xAFF36A) : Color(hex: 0x1F9254) }
    private var micro: TodayWidgetSnapshot.Score? { entry.snapshot?.micro }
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
                .fill(dark ? Color(hex: 0x101515) : .white)
                .overlay {
                    if dark {
                        ContainerRelativeShape().strokeBorder(.white.opacity(0.1), lineWidth: 1)
                    }
                }
        }
    }

    @ViewBuilder
    private var layout: some View {
        if hasContent {
            switch (medium, entry.content) {
            case (false, .micro): microSmall
            case (false, .macro): macroWidget
            case (false, .both): bothSmall
            case (true, .micro): microMedium
            case (true, .macro): macroWidget
            case (true, .both): bothMedium
            }
        } else {
            empty
        }
    }

    private var empty: some View {
        let syncedToday = entry.snapshot != nil
        return VStack(alignment: .leading, spacing: 12) {
            header(entry.content == .micro ? "Micro score" : entry.content == .macro ? "Macros" : "Today")
            if entry.content != .macro {
                ring(nil, size: 54, weight: 6, type: 19)
            }
            line(syncedToday ? "No food logged yet" : "Open Mike to update", size: 12, color: muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(16)
    }

    private var microSmall: some View {
        VStack(alignment: .leading, spacing: 8) {
            header("Micro score")
            HStack(spacing: 12) {
                ring(micro, size: 54, weight: 6, type: 19)
                targetStat(micro, size: 20)
            }
            VStack(spacing: 4) {
                ForEach(lowest.prefix(2)) { nutrient in
                    compactReading(nutrient)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    private var macroWidget: some View {
        VStack(alignment: .leading, spacing: 12) {
            header("Macros")
            // Medium: the rows share the spare height, so the last bar sits on the 16 pt bottom inset.
            macroRows(compact: false, justified: medium)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
    }

    private var bothSmall: some View {
        VStack(alignment: .leading, spacing: 7) {
            header("Today")
            HStack(spacing: 10) {
                ring(micro, size: 46, weight: 5, type: 16)
                VStack(alignment: .leading, spacing: 0) {
                    line("Micros", size: 13, weight: .semibold, color: ink)
                    if let micro, micro.score != nil {
                        figure("\(micro.covered)/\(micro.total) on target", size: 11, color: muted)
                            .privacySensitive()
                    }
                }
            }
            macroRows(compact: true)
                .padding(.trailing, 10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(EdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 6))
    }

    private var microMedium: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 10) {
                header("Micro score")
                ring(micro, size: 72, weight: 7, type: 26)
                if let micro, micro.score != nil {
                    figure("\(micro.covered) of \(micro.total) on target", size: 11, color: muted)
                        .privacySensitive()
                }
            }
            .frame(width: 118, alignment: .leading)

            VStack(alignment: .leading, spacing: 8) {
                if !lowest.isEmpty {
                    line("Still to go", size: 12, weight: .semibold, color: muted)
                }
                ForEach(lowest) { reading in
                    detailReading(reading)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(16)
    }

    private var bothMedium: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                header("Micro score")
                HStack(spacing: 12) {
                    ring(micro, size: 64, weight: 7, type: 22)
                    targetStat(micro, size: 20)
                }
                if let first = lowest.first {
                    compactReading(first)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Rectangle().fill(track).frame(width: 1, height: 110).accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 8) {
                header("Macros", showsSprig: false)
                macroRows(compact: true)
            }
            .frame(width: 124, alignment: .leading)
        }
        .padding(16)
    }

    private func header(_ title: String, showsSprig: Bool = true) -> some View {
        HStack(spacing: 6) {
            if showsSprig {
                Image("WidgetSprig")
                    .resizable()
                    .frame(width: 26.4, height: 26.4)
                    .frame(width: 20, height: 20)
                    .clipped()
                    .accessibilityHidden(true)
            }
            line(title, size: 13, weight: .semibold, color: ink)
        }
        .accessibilityAddTraits(.isHeader)
    }

    private func ring(_ score: TodayWidgetSnapshot.Score?, size: CGFloat, weight: CGFloat, type: CGFloat) -> some View {
        let progress = min(1, max(0, Double(score?.score ?? 0) / 100))
        return ZStack {
            Circle().strokeBorder(track, lineWidth: weight)
            Circle()
                .inset(by: weight / 2)
                .trim(from: 0, to: progress)
                .stroke(microColor, lineWidth: weight)
                .rotationEffect(.degrees(-90))
                .widgetAccentable()
            figure(score?.score.map(String.init) ?? "—", size: type, weight: .semibold, color: ink)
        }
        .frame(width: size, height: size)
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Micro score")
        .accessibilityValue(score?.score.map { "\($0) out of 100" } ?? "Unavailable")
    }

    @ViewBuilder
    private func targetStat(_ score: TodayWidgetSnapshot.Score?, size: CGFloat) -> some View {
        if let score, score.score != nil {
            VStack(alignment: .leading, spacing: 0) {
                figure("\(score.covered)/\(score.total)", size: size, weight: .semibold, color: ink)
                line("on target", size: 12, color: muted)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(score.covered) of \(score.total) on target")
            .privacySensitive()
        }
    }

    private func compactReading(_ reading: TodayWidgetSnapshot.Reading) -> some View {
        HStack(spacing: 6) {
            line(reading.label, size: 12, color: muted)
            Spacer(minLength: 0)
            figure(reading.value, size: 12, weight: .semibold, color: ink)
        }
        .accessibilityElement(children: .combine)
        .privacySensitive()
    }

    private func detailReading(_ reading: TodayWidgetSnapshot.Reading) -> some View {
        HStack(spacing: 8) {
            line(reading.label, size: 12, color: ink)
                .frame(width: 72, alignment: .leading)
            bar(reading.fill, isMicro: true, height: 4)
                .frame(width: 52)
            figure(reading.value, size: 12, weight: .semibold, color: ink)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .privacySensitive()
    }

    private func macroRows(compact: Bool, justified: Bool = false) -> some View {
        VStack(spacing: compact ? 3 : 8) {
            ForEach(macros) { reading in
                VStack(spacing: 3) {
                    HStack(spacing: 5) {
                        line(reading.label, size: compact ? 10 : 12, color: muted)
                            .frame(width: compact ? 34 : nil, alignment: .leading)
                        if compact, reading.targetGrams != nil {
                            bar(reading.fill, isMicro: false, height: 3)
                        } else {
                            Spacer(minLength: 0)
                        }
                        figure(reading.value, size: compact ? 10 : 12, weight: .semibold, color: ink)
                            .frame(width: compact ? 60 : nil, alignment: .trailing)
                            .layoutPriority(1)
                    }
                    if !compact, reading.targetGrams != nil {
                        bar(reading.fill, isMicro: false, height: 4)
                    }
                }
                .frame(maxHeight: justified ? .infinity : nil, alignment: .bottom)
                .accessibilityElement(children: .combine)
                .privacySensitive()
            }
        }
    }

    private func bar(_ fill: Double, isMicro: Bool, height: CGFloat) -> some View {
        let clampedFill = fill.isFinite ? min(1, max(0, fill)) : 0
        return GeometryReader { geometry in
            let barWidth = geometry.size.width.isFinite && geometry.size.width > 0 ? geometry.size.width * clampedFill : 0
            Capsule().fill(track)
                .overlay(alignment: .leading) {
                    Capsule()
                        .fill(isMicro ? microColor : ink)
                        .frame(width: barWidth)
                        .widgetAccentable(isMicro)
                }
        }
        .frame(height: height)
        .accessibilityHidden(true)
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
