import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Content

@available(iOS 17.0, *)
enum TodayWidgetContent: String, AppEnum {
    case micro, macro, both

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Nutrients"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .micro: DisplayRepresentation(title: "Micronutrients", subtitle: "Micro score and what is still to go"),
        .macro: DisplayRepresentation(title: "Macronutrients", subtitle: "Protein, carbs and fat"),
        .both: DisplayRepresentation(title: "Both", subtitle: "Macros with the micro score ring")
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
        micro: .init(score: 68, covered: 14, total: 28, families: [
            .init(id: "vitamin", covered: 8, total: 14),
            .init(id: "mineral", covered: 5, total: 12),
            .init(id: "electrolyte", covered: 1, total: 2)
        ]),
        calories: .init(value: "1,420", target: "2,000", fill: 0.71),
        lowest: [
            .init(id: "vitaminD", label: "Vitamin D", value: "40%", fill: 0.4, group: "vitamin"),
            .init(id: "magnesium", label: "Magnesium", value: "55%", fill: 0.55, group: "mineral"),
            .init(id: "potassium", label: "Potassium", value: "58%", fill: 0.58, group: "electrolyte"),
            .init(id: "folate", label: "Folate", value: "66%", fill: 0.66, group: "vitamin")
        ],
        macros: [
            .init(id: "protein", label: "Protein", value: "92 / 100 g", fill: 0.92, grams: 92, targetGrams: 100),
            .init(id: "carbohydrates", label: "Carbs", value: "156 / 200 g", fill: 0.78, grams: 156, targetGrams: 200),
            .init(id: "totalFat", label: "Fat", value: "42 / 60 g", fill: 0.7, grams: 42, targetGrams: 60)
        ]
    )
}

// MARK: - Theme

/// The colours of the Water widget and the workout Live Activity.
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

/// The Today widget's Paper Light colours. Macro, ring and track colours are the Today screen's own:
/// src/lib/macroColors.ts, and the summary card's tokens in today-summary.css and hybrid-dark.css.
struct PaperTheme {
    let paper: Color
    let ink: Color
    let muted: Color
    let track: Color
    let accent: Color
    let protein: Color
    let carbs: Color
    let fat: Color
    let vitamin: Color
    let mineral: Color
    let electrolyte: Color

    /// Tinted and clear Home Screens keep only each colour's opacity. There the track and the quiet
    /// text have to differ from the filled parts by opacity alone.
    static func make(_ colorScheme: ColorScheme, fullColor: Bool) -> PaperTheme {
        let dark = colorScheme == .dark
        if !fullColor {
            return PaperTheme(
                paper: Color(hex: dark ? 0x141210 : 0xFBF9F5),
                ink: .primary,
                muted: .primary.opacity(0.65),
                track: .primary.opacity(0.22),
                accent: .primary,
                protein: .primary,
                carbs: .primary,
                fat: .primary,
                vitamin: .primary,
                mineral: .primary,
                electrolyte: .primary
            )
        }
        return PaperTheme(
            paper: Color(hex: dark ? 0x141210 : 0xFBF9F5),
            ink: Color(hex: dark ? 0xF5F2ED : 0x101010),
            muted: Color(hex: dark ? 0xADA79F : 0x5D5D5D),
            track: Color(hex: dark ? 0x36332E : 0xDEDEDE),
            accent: Color(hex: dark ? 0xE8A87C : 0xB4582F),
            protein: Color(hex: 0x5DBB3F),
            carbs: Color(hex: 0x4C7DF0),
            fat: Color(hex: 0xF0604D),
            vitamin: Color(hex: 0xFF8A3D),
            mineral: Color(hex: dark ? 0x4DA3FF : 0x1E7FE8),
            electrolyte: Color(hex: dark ? 0xAFF36A : 0x1F9254)
        )
    }

    func macroColor(for id: String) -> Color {
        switch id {
        case "protein": return protein
        case "carbohydrates": return carbs
        case "totalFat": return fat
        default: return accent
        }
    }

    func familyColor(for id: String?) -> Color {
        switch id {
        case "vitamin": return vitamin
        case "mineral": return mineral
        case "electrolyte": return electrolyte
        default: return accent
        }
    }
}

// MARK: - Score ring

/// Today's micronutrient score ring: a 6 pt line on a 78 pt circle, one arc per family, each as wide
/// as its share of the nutrients and filled by how many of them are on target, 4.6 degrees apart.
/// The same geometry as micronutrientGaugeGeometry.ts, scaled to `diameter`.
@available(iOS 17.0, *)
struct MicroScoreRing: View {
    let score: TodayWidgetSnapshot.Score?
    let diameter: CGFloat
    let theme: PaperTheme

    /// One family's slice of the circle, as fractions of a turn from 12 o'clock.
    private struct RingArc: Identifiable {
        let id: String
        let start: Double
        let span: Double
        let fill: Double
    }

    private var arcs: [RingArc] {
        let families = (score?.families ?? []).filter { $0.total > 0 }
        let total = families.reduce(0) { $0 + $1.total }
        guard total > 0 else { return [] }
        let gap = 4.6 / 360.0
        let usable = 1 - gap * Double(families.count)
        var cursor = gap / 2
        var result: [RingArc] = []
        for family in families {
            let span = usable * Double(family.total) / Double(total)
            let fill = min(1, max(0, Double(family.covered) / Double(family.total)))
            result.append(RingArc(id: family.id, start: cursor, span: span, fill: fill))
            cursor += span + gap
        }
        return result
    }

    var body: some View {
        let width = diameter * 6 / 78
        let compact = diameter < 64
        return ZStack {
            if arcs.isEmpty {
                // A snapshot from an earlier build has no families: one arc, as long as the score.
                stroke(from: 0, to: 1, color: theme.track, width: width)
                if let value = score?.score, value > 0 {
                    stroke(from: 0, to: min(1, Double(value) / 100), color: theme.accent, width: width)
                        .widgetAccentable()
                }
            } else {
                ForEach(arcs) { arc in
                    stroke(from: arc.start, to: arc.start + arc.span, color: theme.track, width: width)
                    if arc.fill > 0 {
                        stroke(from: arc.start, to: arc.start + arc.span * arc.fill, color: theme.familyColor(for: arc.id), width: width)
                            .widgetAccentable()
                    }
                }
            }
            VStack(spacing: 0) {
                Text(score?.score.map(String.init) ?? "—")
                    .font(.system(size: compact ? diameter * 0.32 : diameter * 21 / 78, weight: .semibold))
                    .foregroundStyle(theme.ink)
                    .monospacedDigit()
                if !compact {
                    Text("of 100")
                        .font(.system(size: diameter * 11 / 78, weight: .medium))
                        .foregroundStyle(theme.muted)
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .padding(width + 2)
        }
        .frame(width: diameter, height: diameter)
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Micro score")
        .accessibilityValue(spokenValue)
    }

    private func stroke(from start: Double, to end: Double, color: Color, width: CGFloat) -> some View {
        Circle()
            .inset(by: width / 2)
            .trim(from: start, to: end)
            .stroke(color, style: StrokeStyle(lineWidth: width, lineCap: .butt))
            .rotationEffect(.degrees(-90))
    }

    private var spokenValue: String {
        guard let score, let value = score.score else { return "Unavailable" }
        return "\(value) out of 100, \(score.covered) of \(score.total) on target"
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
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

// MARK: - View

@available(iOS 17.0, *)
struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    let entry: TodayWidgetEntry

    private var theme: PaperTheme { PaperTheme.make(colorScheme, fullColor: renderingMode == .fullColor) }
    private var micro: TodayWidgetSnapshot.Score? { entry.snapshot?.micro }
    private var calories: TodayWidgetSnapshot.Calories? { entry.snapshot?.calories }
    private var lowest: [TodayWidgetSnapshot.Reading] { entry.snapshot?.lowest ?? [] }
    private var macros: [TodayWidgetSnapshot.Macro] { entry.snapshot?.macros ?? [] }
    private var families: [TodayWidgetSnapshot.Family] { (micro?.families ?? []).filter { $0.total > 0 } }

    /// The size each family is drawn at; the drawing is then scaled to the widget it lands in.
    private var referenceSize: CGSize {
        switch family {
        case .systemMedium: return CGSize(width: 338, height: 158)
        case .systemLarge: return CGSize(width: 338, height: 354)
        default: return CGSize(width: 158, height: 158)
        }
    }

    private var margin: CGFloat { family == .systemSmall ? 14 : 16 }

    private var hasContent: Bool {
        let hasMicro = entry.content != .macro && micro?.score != nil
        let hasMacro = entry.content != .micro && macros.contains { $0.grams != nil }
        return hasMicro || hasMacro
    }

    var body: some View {
        GeometryReader { geometry in
            let reference = referenceSize
            let rawScale = min(geometry.size.width / reference.width, geometry.size.height / reference.height)
            let scale = rawScale.isFinite && rawScale > 0.01 ? rawScale : 1
            layout
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(margin)
                .frame(width: reference.width, height: reference.height)
                .scaleEffect(scale)
                .frame(width: max(0, geometry.size.width), height: max(0, geometry.size.height))
        }
        .containerBackground(for: .widget) {
            ContainerRelativeShape()
                .fill(theme.paper)
                .overlay {
                    ContainerRelativeShape()
                        .strokeBorder(colorScheme == .dark ? Color.white.opacity(0.1) : Color.black.opacity(0.05), lineWidth: 1)
                }
        }
    }

    @ViewBuilder
    private var layout: some View {
        if !hasContent {
            empty
        } else {
            switch family {
            case .systemMedium:
                switch entry.content {
                case .micro: mediumMicro
                case .macro: mediumMacro
                case .both: mediumBoth
                }
            case .systemLarge:
                switch entry.content {
                case .micro: largeMicro
                case .macro: largeMacro
                case .both: largeBoth
                }
            default:
                switch entry.content {
                case .micro: smallMicro
                case .macro: smallMacro
                case .both: smallBoth
                }
            }
        }
    }

    // MARK: Empty

    private var emptyMessage: String {
        if entry.snapshot == nil { return "Open Mike to update" }
        return macros.isEmpty ? "No food logged yet" : "No macros in today’s food"
    }

    private var emptyTitle: String {
        switch entry.content {
        case .micro: return "Micro score"
        case .macro: return "Macros"
        case .both: return "Today"
        }
    }

    private var emptyText: some View {
        VStack(alignment: .leading, spacing: 4) {
            line(emptyTitle, size: 15, weight: .semibold, color: theme.ink)
                .accessibilityAddTraits(.isHeader)
            line(emptyMessage, size: 12, color: theme.muted)
        }
    }

    private var emptyFigure: some View {
        Text("—")
            .font(.system(size: 32, weight: .semibold))
            .foregroundStyle(theme.muted)
    }

    @ViewBuilder
    private var empty: some View {
        switch family {
        case .systemMedium:
            HStack(spacing: 16) {
                emptyText
                    .frame(maxWidth: .infinity, alignment: .leading)
                if entry.content == .macro {
                    emptyFigure
                } else {
                    ring(100)
                }
            }
            .frame(maxHeight: .infinity)
        case .systemLarge:
            VStack(spacing: 24) {
                if entry.content == .macro {
                    emptyFigure
                } else {
                    ring(132)
                }
                VStack(spacing: 4) {
                    line(emptyTitle, size: 17, weight: .semibold, color: theme.ink)
                        .accessibilityAddTraits(.isHeader)
                    line(emptyMessage, size: 13, color: theme.muted)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        default:
            VStack(alignment: .leading, spacing: 0) {
                if entry.content == .macro {
                    emptyFigure
                } else {
                    ring(68)
                }
                Spacer(minLength: 8)
                emptyText
            }
        }
    }

    // MARK: Shared pieces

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

    private var hairline: some View {
        Rectangle()
            .fill(theme.track)
            .frame(height: 1)
            .accessibilityHidden(true)
    }

    private func ring(_ diameter: CGFloat) -> some View {
        MicroScoreRing(score: micro, diameter: diameter, theme: theme)
    }

    /// The ring with "8/28 on target" centred under it.
    private func ringColumn(_ diameter: CGFloat) -> some View {
        VStack(spacing: 8) {
            ring(diameter)
            if let micro, micro.score != nil {
                figure("\(micro.covered)/\(micro.total) on target", size: 11, weight: .medium, color: theme.muted)
                    .privacySensitive()
                    .accessibilityHidden(true)
            }
        }
        .frame(width: diameter)
    }

    /// A row of dashes filled up to `fill`, stretched over the width it is given.
    private func dashes(fill: Double, color: Color, count: Int) -> some View {
        let clamped = fill.isFinite ? min(1, max(0, fill)) : 0
        let filled = Int((clamped * Double(count)).rounded())
        return HStack(spacing: 2) {
            ForEach(0..<count, id: \.self) { index in
                Capsule()
                    .fill(index < filled ? color : theme.track)
                    .frame(maxWidth: .infinity)
                    .widgetAccentable(index < filled)
            }
        }
        .frame(height: 8)
        .privacySensitive()
        .accessibilityHidden(true)
    }

    /// Calories as a headline: "1,420 of 2,000 kcal", on one baseline or with the target beneath.
    private func kcalHeadline(size: CGFloat, unitSize: CGFloat, stacked: Bool) -> some View {
        let value = calories?.value ?? "—"
        let unit = calories?.target.map { "of \($0) kcal" } ?? "kcal"
        let stack = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 4))
        return stack {
            figure(value, size: size, weight: .bold, color: theme.ink)
                .layoutPriority(1)
            figure(unit, size: unitSize, weight: .medium, color: theme.muted)
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Calories")
        .accessibilityValue(spokenCalories)
    }

    private var spokenCalories: String {
        guard let calories else { return "Unavailable" }
        guard let target = calories.target else { return calories.value }
        return "\(calories.value) of \(target)"
    }

    /// "67" in bold ink, then " / 130 g" (or " g" without a target) in the quiet colour.
    private func amount(_ macro: TodayWidgetSnapshot.Macro, size: CGFloat, showsTarget: Bool = true) -> some View {
        let grams = macro.grams.map(String.init) ?? "—"
        let target = showsTarget ? macro.targetGrams : nil
        let rest = target.map { " / \($0) g" } ?? (macro.grams == nil ? "" : " g")
        return (Text(grams).font(.system(size: size, weight: .bold)).foregroundStyle(theme.ink)
            + Text(rest).font(.system(size: size, weight: .medium)).foregroundStyle(theme.muted))
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    private func spoken(_ macro: TodayWidgetSnapshot.Macro) -> String {
        guard let grams = macro.grams else { return "No amount yet" }
        guard let target = macro.targetGrams else { return "\(grams) grams" }
        return "\(grams) of \(target) grams"
    }

    /// Marks a macro that has no target, and so no dashes, with its colour.
    private func macroDot(_ macro: TodayWidgetSnapshot.Macro) -> some View {
        Circle()
            .fill(theme.macroColor(for: macro.id))
            .frame(width: 6, height: 6)
            .widgetAccentable()
    }

    /// Label, dashes and amount on one line.
    private func macroRow(_ macro: TodayWidgetSnapshot.Macro, size: CGFloat, labelWidth: CGFloat, valueWidth: CGFloat, count: Int) -> some View {
        HStack(spacing: 8) {
            if macro.targetGrams != nil {
                line(macro.label, size: size, weight: .medium, color: theme.muted)
                    .frame(width: labelWidth, alignment: .leading)
                dashes(fill: macro.fill, color: theme.macroColor(for: macro.id), count: count)
                amount(macro, size: size)
                    .frame(width: valueWidth, alignment: .trailing)
            } else {
                macroDot(macro)
                line(macro.label, size: size, weight: .medium, color: theme.muted)
                Spacer(minLength: 0)
                amount(macro, size: size)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(macro.label)
        .accessibilityValue(spoken(macro))
        .privacySensitive()
    }

    /// Label and amount, with the dashes beneath across the whole width.
    private func macroBlock(_ macro: TodayWidgetSnapshot.Macro, size: CGFloat, valueSize: CGFloat, count: Int, gap: CGFloat) -> some View {
        VStack(spacing: gap) {
            HStack(spacing: 6) {
                if macro.targetGrams == nil {
                    macroDot(macro)
                }
                line(macro.label, size: size, weight: .medium, color: theme.muted)
                Spacer(minLength: 0)
                amount(macro, size: valueSize)
            }
            if macro.targetGrams != nil {
                dashes(fill: macro.fill, color: theme.macroColor(for: macro.id), count: count)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(macro.label)
        .accessibilityValue(spoken(macro))
        .privacySensitive()
    }

    /// The three rows of a small widget: initial, dashes and grams.
    private var smallMacros: some View {
        VStack(spacing: 6) {
            ForEach(macros) { macro in
                HStack(spacing: 6) {
                    if macro.targetGrams != nil {
                        line(String(macro.label.prefix(1)), size: 11, weight: .semibold, color: theme.muted)
                            .frame(width: 9, alignment: .leading)
                        dashes(fill: macro.fill, color: theme.macroColor(for: macro.id), count: 12)
                        amount(macro, size: 11, showsTarget: false)
                            .frame(width: 36, alignment: .trailing)
                    } else {
                        macroDot(macro)
                        line(macro.label, size: 11, weight: .medium, color: theme.muted)
                        Spacer(minLength: 0)
                        amount(macro, size: 11)
                    }
                }
                .frame(height: 13)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(macro.label)
                .accessibilityValue(spoken(macro))
                .privacySensitive()
            }
        }
    }

    /// The nutrients furthest from target. With a label width each row also gets dashes.
    @ViewBuilder
    private func lowestRows(_ count: Int, size: CGFloat, spacing: CGFloat, labelWidth: CGFloat? = nil, segments: Int = 10) -> some View {
        if lowest.isEmpty {
            line("Nothing below target", size: size, color: theme.muted)
                .privacySensitive()
        } else {
            VStack(spacing: spacing) {
                ForEach(lowest.prefix(count)) { reading in
                    HStack(spacing: 8) {
                        if let labelWidth {
                            line(reading.label, size: size, weight: .medium, color: theme.muted)
                                .frame(width: labelWidth, alignment: .leading)
                            dashes(fill: reading.fill, color: theme.familyColor(for: reading.group), count: segments)
                            figure(reading.value, size: size, weight: .bold, color: theme.ink)
                                .frame(width: 36, alignment: .trailing)
                        } else {
                            line(reading.label, size: size, weight: .medium, color: theme.muted)
                            Spacer(minLength: 0)
                            figure(reading.value, size: size, weight: .bold, color: theme.ink)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .privacySensitive()
                }
            }
        }
    }

    /// "8/28" large with "on target" beside it or beneath it.
    private func onTarget(size: CGFloat, unitSize: CGFloat, stacked: Bool) -> some View {
        let stack = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 4))
        return stack {
            figure(micro.map { "\($0.covered)/\($0.total)" } ?? "—", size: size, weight: .bold, color: theme.ink)
                .layoutPriority(1)
            line("on target", size: unitSize, weight: .medium, color: theme.muted)
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(micro.map { "\($0.covered) of \($0.total) on target" } ?? "Unavailable")
    }

    private func familyName(_ id: String) -> String {
        switch id {
        case "vitamin": return "Vitamins"
        case "mineral": return "Minerals"
        case "electrolyte": return "Electrolytes"
        default: return "Nutrients"
        }
    }

    /// Today's legend: one row per family, one dash per nutrient.
    private var familyRows: some View {
        VStack(spacing: 10) {
            ForEach(families) { group in
                VStack(spacing: 4) {
                    HStack(spacing: 6) {
                        line(familyName(group.id), size: 12, weight: .medium, color: theme.ink)
                        Spacer(minLength: 0)
                        figure("\(group.covered)/\(group.total)", size: 12, weight: .semibold, color: theme.ink)
                    }
                    dashes(fill: Double(group.covered) / Double(group.total), color: theme.familyColor(for: group.id), count: group.total)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(familyName(group.id)), \(group.covered) of \(group.total) on target")
                .privacySensitive()
            }
        }
    }

    // MARK: Small

    /// Calories beside the ring, three macro rows beneath.
    private var smallBoth: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                kcalHeadline(size: 24, unitSize: 10.5, stacked: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ring(56)
            }
            Spacer(minLength: 8)
            smallMacros
        }
    }

    private var smallMacro: some View {
        VStack(alignment: .leading, spacing: 0) {
            kcalHeadline(size: 30, unitSize: 11, stacked: true)
            Spacer(minLength: 8)
            smallMacros
        }
    }

    private var smallMicro: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                ring(68)
                onTarget(size: 18, unitSize: 11, stacked: true)
            }
            Spacer(minLength: 8)
            lowestRows(3, size: 11, spacing: 5)
        }
    }

    // MARK: Medium

    /// Macros on the left, the ring on the right.
    private var mediumBoth: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 0) {
                kcalHeadline(size: 28, unitSize: 12, stacked: false)
                Spacer(minLength: 8)
                hairline
                Spacer(minLength: 8)
                VStack(spacing: 8) {
                    ForEach(macros) { macro in
                        macroRow(macro, size: 12, labelWidth: 46, valueWidth: 70, count: 10)
                    }
                }
            }
            ringColumn(100)
        }
    }

    private var mediumMacro: some View {
        VStack(alignment: .leading, spacing: 0) {
            kcalHeadline(size: 30, unitSize: 13, stacked: false)
            Spacer(minLength: 8)
            hairline
            Spacer(minLength: 8)
            VStack(spacing: 10) {
                ForEach(macros) { macro in
                    macroRow(macro, size: 13, labelWidth: 52, valueWidth: 84, count: 22)
                }
            }
        }
    }

    private var mediumMicro: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 0) {
                onTarget(size: 26, unitSize: 12, stacked: false)
                Spacer(minLength: 8)
                hairline
                Spacer(minLength: 8)
                lowestRows(4, size: 12, spacing: 4, labelWidth: 82, segments: 8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            ring(104)
        }
    }

    // MARK: Large

    /// The ring beside the macros, then the nutrients furthest from target.
    private var largeBoth: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 20) {
                VStack(alignment: .leading, spacing: 10) {
                    kcalHeadline(size: 34, unitSize: 12, stacked: true)
                    ForEach(macros) { macro in
                        macroBlock(macro, size: 12, valueSize: 12, count: 20, gap: 4)
                    }
                }
                ringColumn(120)
            }
            Spacer(minLength: 12)
            hairline
            Spacer(minLength: 12)
            VStack(alignment: .leading, spacing: 10) {
                line("Furthest from target", size: 12, weight: .semibold, color: theme.ink)
                    .accessibilityAddTraits(.isHeader)
                lowestRows(4, size: 12, spacing: 7, labelWidth: 82, segments: 20)
            }
        }
    }

    private var largeMacro: some View {
        VStack(alignment: .leading, spacing: 0) {
            kcalHeadline(size: 44, unitSize: 15, stacked: false)
            if let calories, calories.target != nil {
                dashes(fill: calories.fill, color: theme.ink, count: 30)
                    .padding(.top, 12)
            }
            Spacer(minLength: 16)
            hairline
            ForEach(macros) { macro in
                Spacer(minLength: 16)
                macroBlock(macro, size: 15, valueSize: 17, count: 30, gap: 8)
            }
        }
    }

    private var largeMicro: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 20) {
                ring(124)
                if families.isEmpty {
                    onTarget(size: 28, unitSize: 13, stacked: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    familyRows
                }
            }
            Spacer(minLength: 16)
            hairline
            Spacer(minLength: 16)
            VStack(spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    line("Furthest from target", size: 13, weight: .semibold, color: theme.ink)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 0)
                    if let micro {
                        figure("\(micro.covered)/\(micro.total) on target", size: 11, weight: .medium, color: theme.muted)
                            .privacySensitive()
                    }
                }
                lowestRows(4, size: 13, spacing: 12, labelWidth: 88, segments: 18)
            }
        }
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
        // Leave room for the goal beside a grouped milliliter total on small widgets.
        let compact = family == .systemSmall && total >= 1_000
        let totalSize: CGFloat = compact ? (total >= 10_000 ? 20 : 24) : 30
        return VStack(alignment: .leading, spacing: 5) {
            header(complete: complete)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(total.formatted())
                    .font(.system(size: totalSize, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(theme.ink)
                    .contentTransition(.numericText())
                Text(complete ? "Goal met" : "of \(goal.formatted()) \(state.unitLabel)")
                    .font(.system(size: compact ? 11 : 12))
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
                            .frame(maxWidth: .infinity, minHeight: 28, maxHeight: 34)
                            .background(water.opacity(0.22), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Add \(amount) \(state.unitLabel) of water")
                }
            }
            // Full height where it fits; on the smallest widgets the buttons give way before anything is cut off.
            .layoutPriority(1)
        }
    }
}
