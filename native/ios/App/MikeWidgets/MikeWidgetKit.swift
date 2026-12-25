import SwiftUI
import WidgetKit

// The parts every Mike widget is made of, so they look like the Ring cards on Today, Trends and Train
// (docs/design/ring-today-and-trends-2026-12-24.md). Two weights: bold for the amounts that matter, medium for every word.
// Goals are quieter. Names, amounts and goals stand in columns. Every gap is on the 4 pt grid.

// MARK: - Colours

struct RingTheme {
    /// The card a widget is. The same colour as the top cards in the app.
    let card: Color
    let ink: Color
    let quiet: Color
    let track: Color
    let line: Color
    /// The light along a card's top edge.
    let catchlight: Color
    /// Training's own green. Macro colours are for food only.
    let done: Color
    let onDone: Color
    let protein: Color
    let carbs: Color
    let fat: Color
    let vitamin: Color
    let mineral: Color
    let electrolyte: Color
    /// The muscle figure: its outline, a resting muscle, then light, moderate, strong and max.
    let figure: Color
    let resting: Color
    let levels: [Color]

    /// Tinted and clear Home Screens keep only each colour's opacity, so there the quiet parts differ from the filled ones by opacity alone.
    static func make(_ colorScheme: ColorScheme, fullColor: Bool) -> RingTheme {
        let dark = colorScheme == .dark
        guard fullColor else {
            return RingTheme(
                card: .clear, ink: .primary, quiet: .primary.opacity(0.65), track: .primary.opacity(0.22), line: .clear, catchlight: .clear,
                done: .primary, onDone: dark ? .black : .white, protein: .primary, carbs: .primary.opacity(0.75), fat: .primary.opacity(0.5),
                vitamin: .primary, mineral: .primary, electrolyte: .primary, figure: .primary.opacity(0.12), resting: .primary.opacity(0.22),
                levels: [.primary.opacity(0.4), .primary.opacity(0.6), .primary.opacity(0.8), .primary]
            )
        }
        return RingTheme(
            card: Color(rgb: dark ? 0x262422 : 0xFFFFFF),
            ink: Color(rgb: dark ? 0xECE8E2 : 0x000000),
            quiet: Color(rgb: dark ? 0xBAB5AD : 0x565B60),
            track: Color(rgb: dark ? 0x36332E : 0xDEDEDE),
            line: dark ? Color(rgb: 0x050504) : Color(rgb: 0x100F0E).opacity(0.15),
            catchlight: dark ? Color(rgb: 0xFFFCF6).opacity(0.36) : Color(rgb: 0xFFFFFF),
            done: Color(rgb: dark ? 0x39CB86 : 0x0D7645),
            onDone: Color(rgb: dark ? 0x11100F : 0xFFFFFF),
            protein: Color(rgb: 0x5DBB3F),
            carbs: Color(rgb: 0x4C7DF0),
            fat: Color(rgb: 0xF0604D),
            vitamin: Color(rgb: 0xFF8A3D),
            mineral: Color(rgb: dark ? 0x4DA3FF : 0x1E7FE8),
            electrolyte: Color(rgb: dark ? 0xAFF36A : 0x1F9254),
            figure: Color(rgb: dark ? 0x3B3733 : 0xE4E7EA),
            resting: Color(rgb: dark ? 0x8F887F : 0xC9CED3),
            levels: [Color(rgb: 0xE9CD4C), Color(rgb: 0xA8E27C), Color(rgb: 0x3FCA72), Color(rgb: 0x14864A)]
        )
    }

    func macro(_ id: String) -> Color {
        switch id {
        case "protein": return protein
        case "carbohydrates": return carbs
        case "totalFat": return fat
        default: return ink
        }
    }

    func family(_ id: String?) -> Color {
        switch id {
        case "vitamin": return vitamin
        case "mineral": return mineral
        case "electrolyte": return electrolyte
        default: return ink
        }
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(red: Double((rgb >> 16) & 255) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

// MARK: - The card

/// The whole widget: content drawn at one reference size per family and scaled to the widget it lands in, on Mike's raised card.
/// The configuration must call `.contentMarginsDisabled()`.
@available(iOS 17.0, *)
struct RingCard<Content: View>: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    let content: (RingTheme) -> Content

    init(@ViewBuilder content: @escaping (RingTheme) -> Content) {
        self.content = content
    }

    static func reference(_ family: WidgetFamily) -> CGSize {
        switch family {
        case .systemMedium: return CGSize(width: 338, height: 158)
        case .systemLarge: return CGSize(width: 338, height: 354)
        default: return CGSize(width: 158, height: 158)
        }
    }

    var body: some View {
        let theme = RingTheme.make(colorScheme, fullColor: renderingMode == .fullColor)
        GeometryReader { geometry in
            let size = Self.reference(family)
            let fit = min(geometry.size.width / size.width, geometry.size.height / size.height)
            content(theme)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(16)
                .frame(width: size.width, height: size.height)
                .scaleEffect(fit.isFinite && fit > 0.01 ? fit : 1)
                .frame(width: max(0, geometry.size.width), height: max(0, geometry.size.height))
        }
        .containerBackground(for: .widget) {
            ContainerRelativeShape()
                .fill(theme.card)
                .overlay {
                    // A light that fades down from the top edge, inside the hairline.
                    ContainerRelativeShape()
                        .inset(by: 1)
                        .strokeBorder(LinearGradient(colors: [theme.catchlight, theme.catchlight.opacity(0)], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.3)), lineWidth: 1)
                }
                .overlay { ContainerRelativeShape().strokeBorder(theme.line, lineWidth: 1) }
        }
    }
}

// MARK: - Words

@available(iOS 17.0, *)
extension Text {
    /// A word: medium weight, on one line.
    func word(_ size: CGFloat = 13, _ color: Color) -> some View {
        font(.system(size: size, weight: .medium)).tracking(-0.01 * size).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.75)
    }

    /// An amount: the only bold thing on a card.
    func amount(_ size: CGFloat, _ color: Color) -> some View {
        font(.system(size: size, weight: .bold)).tracking(-0.02 * size).monospacedDigit().foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.6)
    }
}

// MARK: - Rings

/// A part of a circle, from 12 o'clock and clockwise, 0 to 1.
struct RingPart: Identifiable {
    let id: String
    let color: Color
    let from: Double
    let to: Double
}

/// Today's ring: 12 pt of line on 124, a gap of 2 between the parts, and a line across it where the goal was once the day is past it.
/// Without a goal the line is thin, because the circle then means nothing but "eaten".
@available(iOS 17.0, *)
struct RingDial<Content: View>: View {
    let diameter: CGFloat
    let theme: RingTheme
    let parts: [RingPart]
    var mark: Double? = nil
    var thin = false
    @ViewBuilder let content: () -> Content

    var body: some View {
        let width = diameter * (thin ? 6 : 12) / 124
        let round = Double.pi * Double(diameter - width)
        let gap = 2 / 124 * Double(diameter) / round
        // The goal's line is 3 pt with 2 free on each side.
        let cut = mark == nil ? 0 : 3.5 / round
        ZStack {
            if let mark {
                Circle()
                    .inset(by: width / 2)
                    .trim(from: cut, to: 1 - cut)
                    .stroke(theme.track, style: StrokeStyle(lineWidth: width, lineCap: .butt))
                    .rotationEffect(.degrees(mark * 360 - 90))
            } else {
                Circle().inset(by: width / 2).stroke(theme.track, lineWidth: width)
            }
            ForEach(arcs(gap: gap, cut: cut)) { arc in
                Circle()
                    .inset(by: width / 2)
                    .trim(from: arc.from, to: arc.to)
                    .stroke(arc.color, style: StrokeStyle(lineWidth: width, lineCap: .butt))
                    .rotationEffect(.degrees(-90))
                    .widgetAccentable()
            }
            if let mark {
                Rectangle().fill(theme.ink).frame(width: 3, height: width + 2)
                    .offset(y: -(diameter - width) / 2)
                    .rotationEffect(.degrees(mark * 360))
            }
            content()
        }
        .frame(width: diameter, height: diameter)
    }

    /// The parts with their gaps, cut open around the goal's line. A real opening and not a card-coloured patch, because a tinted widget has no card colour.
    private func arcs(gap: Double, cut: Double) -> [RingPart] {
        parts.flatMap { part -> [RingPart] in
            let from = part.from + gap / 2, to = part.to - gap / 2
            guard let mark, from < mark + cut, to > mark - cut else {
                return [RingPart(id: part.id, color: part.color, from: from, to: to)]
            }
            return [
                RingPart(id: part.id, color: part.color, from: from, to: mark - cut),
                RingPart(id: part.id + " past the goal", color: part.color, from: mark + cut, to: to),
            ]
        }
        .filter { $0.to - $0.from > gap / 2 }
    }
}

/// Train's ring: seven slices, Monday first, filled where there was a lift. It is not a goal.
@available(iOS 17.0, *)
struct WeekDial<Content: View>: View {
    /// The ring itself; the letters stand outside it, so the whole is three letter sizes wider when they show.
    let diameter: CGFloat
    let theme: RingTheme
    let days: [Bool]
    let letters: [String]
    /// 0 for Monday to 6 for Sunday.
    let today: Int
    var showsLetters = true
    var letterSize: CGFloat = 12
    @ViewBuilder let content: () -> Content

    var body: some View {
        let width = diameter * 11 / 103
        let round = Double.pi * Double(diameter - width)
        let gap = 4 / 103 * Double(diameter) / round
        let reach = diameter / 2 + letterSize * 0.75
        ZStack {
            ForEach(0..<7, id: \.self) { day in
                Circle()
                    .inset(by: width / 2)
                    .trim(from: Double(day) / 7 + gap / 2, to: Double(day + 1) / 7 - gap / 2)
                    .stroke(days[day] ? theme.done : theme.track, style: StrokeStyle(lineWidth: width, lineCap: .butt))
                    .rotationEffect(.degrees(-90))
                    .widgetAccentable(days[day])
            }
            .frame(width: diameter, height: diameter)
            if showsLetters {
                ForEach(0..<7, id: \.self) { day in
                    let turn = (Double(day) + 0.5) / 7 * 2 * Double.pi
                    Text(letters[day])
                        .font(.system(size: letterSize, weight: day == today ? .bold : .medium))
                        .foregroundStyle(day == today ? theme.ink : theme.quiet)
                        .offset(x: CGFloat(sin(turn)) * reach, y: -CGFloat(cos(turn)) * reach)
                }
            }
            content()
        }
        .frame(width: showsLetters ? diameter + letterSize * 3 : diameter, height: showsLetters ? diameter + letterSize * 3 : diameter)
    }
}

// MARK: - Columns

/// One line of a card: a name, the amount, and its goal or unit.
struct ColumnRow: Identifiable {
    let id: String
    let name: String
    var dot: Color? = nil
    let amount: String
    var detail = ""
    var amountColor: Color? = nil
    /// Read by VoiceOver in place of the three parts.
    let spoken: String
}

/// Names from one edge, amounts ending at a second and details at a third, as on the Ring cards.
@available(iOS 17.0, *)
struct NumberColumns: View {
    let rows: [ColumnRow]
    let theme: RingTheme
    var size: CGFloat = 13
    var amountSize: CGFloat = 15
    var rowHeight: CGFloat = 24

    var body: some View {
        HStack(spacing: 0) {
            column(.leading) { row in
                HStack(spacing: 6) {
                    if let dot = row.dot {
                        Circle().fill(dot).frame(width: 8, height: 8).widgetAccentable()
                    }
                    Text(row.name).word(size, theme.ink)
                }
            }
            Spacer(minLength: 8)
            column(.trailing) { row in Text(row.amount).amount(amountSize, row.amountColor ?? theme.ink) }
                .layoutPriority(1)
            if rows.contains(where: { !$0.detail.isEmpty }) {
                column(.trailing) { row in Text(row.detail).word(size, theme.quiet) }
                    .padding(.leading, 4)
                    .layoutPriority(1)
            }
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(rows.map(\.spoken).joined(separator: ", "))
    }

    private func column<Cell: View>(_ edge: HorizontalAlignment, @ViewBuilder cell: @escaping (ColumnRow) -> Cell) -> some View {
        VStack(alignment: edge, spacing: 0) {
            ForEach(rows) { row in cell(row).frame(height: rowHeight) }
        }
    }
}

// MARK: - Bars

/// One bar, filled from the left.
@available(iOS 17.0, *)
struct MeterBar: View {
    let fill: Double
    let color: Color
    let track: Color
    var height: CGFloat = 6

    var body: some View {
        let part = fill.isFinite ? min(1, max(0, fill)) : 0
        Capsule()
            .fill(track)
            .frame(height: height)
            .overlay(alignment: .leading) {
                GeometryReader { geometry in
                    if part > 0 {
                        Capsule().fill(color).frame(width: max(height, geometry.size.width * part)).widgetAccentable()
                    }
                }
            }
            .accessibilityHidden(true)
    }
}

/// One piece for each of `total`, `count` of them filled, as on the Score & vitamins page.
@available(iOS 17.0, *)
struct PieceBar: View {
    let count: Int
    let total: Int
    let color: Color
    let track: Color
    var height: CGFloat = 6

    var body: some View {
        HStack(spacing: 2) {
            ForEach(0..<max(1, total), id: \.self) { index in
                RoundedRectangle(cornerRadius: 2).fill(index < count ? color : track).frame(maxWidth: .infinity).widgetAccentable(index < count)
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}
