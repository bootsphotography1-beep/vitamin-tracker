import SwiftUI
import WidgetKit

// What the nutrition widgets share: the calorie ring, the score ring and their rows, as on Today and on the page behind "Score & vitamins".
// MikeTodayWidget.swift puts the same parts together for the Today widget.

// MARK: - Entry

@available(iOS 17.0, *)
struct NutritionEntry: TimelineEntry {
    let date: Date
    let snapshot: TodayWidgetSnapshot?
}

/// The saved snapshot now, and again when the day turns, so an unopened app never shows yesterday.
@available(iOS 17.0, *)
struct NutritionProvider: TimelineProvider {
    func placeholder(in context: Context) -> NutritionEntry {
        NutritionEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (NutritionEntry) -> Void) {
        let now = Date()
        completion(NutritionEntry(date: now, snapshot: context.isPreview ? .galleryExample : .current(at: now)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NutritionEntry>) -> Void) {
        completion(Self.timeline { NutritionEntry(date: $0, snapshot: $1) })
    }

    static func timeline<Item: TimelineEntry>(_ entry: (Date, TodayWidgetSnapshot?) -> Item) -> Timeline<Item> {
        let now = Date()
        let snapshot = TodayWidgetSnapshot.current(at: now)
        guard let nextDay = snapshot?.nextDay(after: now) else {
            // Mike has not saved anything yet: look again soon instead of never.
            return Timeline(entries: [entry(now, nil)], policy: .after(now.addingTimeInterval(15 * 60)))
        }
        return Timeline(entries: [entry(now, snapshot), entry(nextDay, .current(at: nextDay))], policy: .after(nextDay))
    }
}

extension TodayWidgetSnapshot {
    /// Made-up numbers for Apple's widget gallery only. Protein and carbs count 4 calories a gram and fat 9, and the arcs are their shares of 2,000.
    static let galleryExample = TodayWidgetSnapshot(
        date: "", cutoffHour: 0, updatedAt: 0,
        micro: Score(score: 71, covered: 17, total: 28, families: [
            Family(id: "vitamin", covered: 9, total: 14),
            Family(id: "mineral", covered: 7, total: 12),
            Family(id: "electrolyte", covered: 1, total: 2)
        ]),
        calories: Calories(value: "1,480", target: "2,000", fill: 0.74),
        lowest: [
            Reading(id: "vitaminD", label: "Vitamin D", value: "35%", fill: 0.35, group: "vitamin"),
            Reading(id: "magnesium", label: "Magnesium", value: "48%", fill: 0.48, group: "mineral"),
            Reading(id: "potassium", label: "Potassium", value: "56%", fill: 0.56, group: "electrolyte"),
            Reading(id: "folate", label: "Folate", value: "64%", fill: 0.64, group: "vitamin")
        ],
        macros: [
            Macro(id: "protein", label: "Protein", value: "112 / 150 g", fill: 112.0 / 150, grams: 112, targetGrams: 150),
            Macro(id: "carbohydrates", label: "Carbs", value: "150 / 200 g", fill: 150.0 / 200, grams: 150, targetGrams: 200),
            Macro(id: "totalFat", label: "Fat", value: "48 / 65 g", fill: 48.0 / 65, grams: 48, targetGrams: 65)
        ],
        ring: Ring(
            state: "under", eaten: "1,480", goal: "2,000",
            arcs: [
                Ring.Arc(id: "protein", from: 0, to: 0.224),
                Ring.Arc(id: "carbohydrates", from: 0.224, to: 0.524),
                Ring.Arc(id: "totalFat", from: 0.524, to: 0.74)
            ],
            mark: nil,
            macros: [
                Ring.Row(id: "protein", label: "Protein", grams: 112, goal: 150),
                Ring.Row(id: "carbohydrates", label: "Carbs", grams: 150, goal: 200),
                Ring.Row(id: "totalFat", label: "Fat", grams: 48, goal: 65)
            ]
        )
    )

    /// The Ring card, unless an earlier build saved a day it cannot be drawn from. Then Mike has to be opened once.
    var card: Ring? {
        let card = ring ?? earlierRing
        return card.macros.isEmpty ? nil : card
    }
}

// MARK: - First time

/// Before Mike has saved a day.
@available(iOS 17.0, *)
struct OpenMikeFirst: View {
    let title: String
    let theme: RingTheme

    var body: some View {
        VStack(spacing: 4) {
            Text(title).word(15, theme.ink)
            Text("Open Mike once to see your day")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(theme.quiet)
                .multilineTextAlignment(.center)
                .lineLimit(4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Calories

/// Calories eaten in Today's ring, with the goal under them.
@available(iOS 17.0, *)
struct CalorieRing: View {
    let ring: TodayWidgetSnapshot.Ring
    let diameter: CGFloat
    let theme: RingTheme
    var amountSize: CGFloat = 28
    var wordSize: CGFloat = 14

    private var there: Bool { ring.state == "reached" || ring.state == "past" }
    private var eaten: String { ring.eaten == "—" ? "–" : ring.eaten }
    private var goalWords: String {
        guard let goal = ring.goal else { return "eaten" }
        switch ring.state {
        case "reached": return "goal met"
        case "past": return "past goal"
        default: return "of \(goal)"
        }
    }

    var body: some View {
        RingDial(
            diameter: diameter, theme: theme,
            parts: ring.arcs.map { RingPart(id: $0.id, color: theme.macro($0.id), from: $0.from, to: $0.to) },
            mark: ring.mark, thin: ring.goal == nil
        ) {
            VStack(spacing: 0) {
                Text(eaten).amount(amountSize, theme.ink)
                Text("calories").word(wordSize, theme.ink)
                if there {
                    Text(goalWords).amount(wordSize, theme.ink)
                } else {
                    Text(goalWords).word(wordSize, theme.quiet)
                }
            }
            .frame(width: diameter * 0.68)
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(ring.eaten == "—" ? "Unknown" : ring.eaten)\(ring.goal.map { " of \($0)" } ?? "") calories eaten\(there ? ", \(goalWords)" : "")")
    }
}

// MARK: - Macros

@available(iOS 17.0, *)
private extension TodayWidgetSnapshot.Ring.Row {
    /// A goal of 0 is no goal: there is nothing to fill or to go past.
    var aim: Int? { goal.flatMap { $0 > 0 ? $0 : nil } }
}

@available(iOS 17.0, *)
extension TodayWidgetSnapshot.Ring {
    /// Name, grams eaten and the goal, for the columns.
    func rows(_ theme: RingTheme, dots: Bool, unit: String = " g", goals: Bool = true) -> [ColumnRow] {
        // Beside "of 150 g" a lone "g" would stand far from its amount, so a macro without a goal shows the amount alone there.
        let alone = goals && macros.contains { $0.aim != nil } ? "" : "g"
        return macros.map { macro in
            let eaten = macro.grams.map { "\($0)" }
            return ColumnRow(
                id: macro.id, name: macro.label, dot: dots ? theme.macro(macro.id) : nil, amount: eaten ?? "–",
                detail: goals ? macro.aim.map { "of \($0)\(unit)" } ?? alone : alone,
                spoken: "\(macro.label) \(eaten ?? "unknown")\(macro.aim.map { " of \($0)" } ?? "") grams"
            )
        }
    }
}

/// How far one amount is on the way to its goal. Past the goal the bar is everything eaten and a line stands where the goal was, as on the ring.
/// Without a goal it is an empty track.
@available(iOS 17.0, *)
struct GoalBar: View {
    let amount: Double
    let goal: Double
    let color: Color
    let theme: RingTheme

    var body: some View {
        // The ring's own rule: a few more bites do not take "goal met" back.
        if goal > 0, amount > goal * 1.05 {
            GeometryReader { geometry in
                let at = geometry.size.width * goal / amount
                ZStack(alignment: .leading) {
                    HStack(spacing: 7) {
                        Rectangle().fill(color).frame(width: max(0, at - 3.5)).widgetAccentable()
                        Rectangle().fill(color).widgetAccentable()
                    }
                    .frame(height: 6)
                    .clipShape(Capsule())
                    Rectangle().fill(theme.ink).frame(width: 3, height: 10).offset(x: at - 1.5)
                }
            }
            .frame(height: 10)
            .accessibilityHidden(true)
        } else {
            MeterBar(fill: goal > 0 ? amount / goal : 0, color: color, track: theme.track).frame(height: 10)
        }
    }
}

/// Columns with a bar under each row. The words and their bar stand together in the middle of a row, so the wider gap is always between two rows.
@available(iOS 17.0, *)
struct BarRows<Bar: View>: View {
    let rows: [ColumnRow]
    let theme: RingTheme
    var size: CGFloat = 13
    var amountSize: CGFloat = 16
    let rowHeight: CGFloat
    @ViewBuilder let bar: (Int) -> Bar

    var body: some View {
        NumberColumns(rows: rows, theme: theme, size: size, amountSize: amountSize, rowHeight: rowHeight)
            .offset(y: -6)
            .overlay {
                VStack(spacing: 0) {
                    ForEach(0..<rows.count, id: \.self) { index in
                        bar(index).padding(.top, 22).frame(height: rowHeight)
                    }
                }
                .privacySensitive()
                .accessibilityHidden(true)
            }
    }
}

/// Name, amount and goal in Today's grid. A long name, as in German, takes the room of the unit.
@available(iOS 17.0, *)
struct MacroGrid: View {
    let ring: TodayWidgetSnapshot.Ring
    let theme: RingTheme
    let rowHeight: CGFloat

    var body: some View {
        ViewThatFits(in: .horizontal) {
            NumberColumns(rows: ring.rows(theme, dots: true), theme: theme, amountSize: 16, rowHeight: rowHeight)
            NumberColumns(rows: ring.rows(theme, dots: true, unit: ""), theme: theme, size: 12, amountSize: 14, rowHeight: rowHeight)
        }
    }
}

/// Protein, carbs and fat, each with a bar to its goal. Without goals there is nothing to fill, so only the amounts stay.
/// Where the words do not fit, the unit goes first, then the goal: the bar still shows it.
@available(iOS 17.0, *)
struct MacroBars: View {
    let ring: TodayWidgetSnapshot.Ring
    let theme: RingTheme
    var size: CGFloat = 13
    var amountSize: CGFloat = 16
    let rowHeight: CGFloat
    /// A small widget never has room for the unit. Leaving it out from the start keeps the words from changing size during the day.
    var showsUnit = true

    var body: some View {
        if ring.macros.contains(where: { $0.aim != nil }) {
            ViewThatFits(in: .horizontal) {
                if showsUnit { bars(ring.rows(theme, dots: false), size) }
                bars(ring.rows(theme, dots: false, unit: ""), 12)
                bars(ring.rows(theme, dots: false, goals: false), 12)
            }
        } else {
            NumberColumns(rows: ring.rows(theme, dots: true), theme: theme, size: size, amountSize: amountSize, rowHeight: rowHeight)
        }
    }

    private func bars(_ rows: [ColumnRow], _ size: CGFloat) -> some View {
        BarRows(rows: rows, theme: theme, size: size, amountSize: amountSize, rowHeight: rowHeight) { index in
            let macro = ring.macros[index]
            GoalBar(amount: Double(macro.grams ?? 0), goal: Double(macro.aim ?? 0), color: theme.macro(macro.id), theme: theme)
        }
    }
}

// MARK: - Score

/// The score out of 100 in a ring of its own, in ink: it is no macro.
@available(iOS 17.0, *)
struct ScoreRing: View {
    let score: TodayWidgetSnapshot.Score
    let diameter: CGFloat
    let theme: RingTheme
    var amountSize: CGFloat = 28
    var wordSize: CGFloat = 14
    /// A small ring holds the number alone, with the words beside it.
    var showsWords = true

    var body: some View {
        RingDial(diameter: diameter, theme: theme, parts: [RingPart(id: "score", color: theme.ink, from: 0, to: min(1, max(0, Double(score.score ?? 0) / 100)))]) {
            VStack(spacing: 0) {
                Text(score.score.map { "\($0)" } ?? "–").amount(amountSize, theme.ink)
                if showsWords {
                    Text("score").word(wordSize, theme.ink)
                    Text("of 100").word(wordSize, theme.quiet)
                }
            }
            .frame(width: diameter * 0.68)
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(score.score.map { "Score \($0) of 100, \(score.covered) of \(score.total) nutrients on target" } ?? "No score yet")
    }
}

/// Vitamins, minerals and electrolytes: how many are on target.
@available(iOS 17.0, *)
extension TodayWidgetSnapshot.Score {
    func rows(_ theme: RingTheme, dots: Bool) -> [ColumnRow] {
        let names = ["vitamin": "Vitamins", "mineral": "Minerals", "electrolyte": "Electrolytes"]
        return families.map { family in
            let name = names[family.id] ?? "Nutrients"
            return ColumnRow(id: family.id, name: name, dot: dots ? theme.family(family.id) : nil, amount: "\(family.covered)", detail: "of \(family.total)",
                             spoken: "\(name) \(family.covered) of \(family.total) on target")
        }
    }
}

/// How many nutrients are on target, for a snapshot from before the three groups were saved. Mike saves them the next time it opens.
@available(iOS 17.0, *)
struct OnTarget: View {
    let score: TodayWidgetSnapshot.Score
    let theme: RingTheme
    var size: CGFloat = 13
    var amountSize: CGFloat = 16

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text("\(score.covered)").amount(amountSize, theme.ink)
            Text("of \(score.total) on target").word(size, theme.quiet)
        }
        .privacySensitive()
        .accessibilityElement(children: .combine)
    }
}

/// The three groups with one piece for each nutrient.
@available(iOS 17.0, *)
struct FamilyBars: View {
    let score: TodayWidgetSnapshot.Score
    let theme: RingTheme
    var size: CGFloat = 13
    var amountSize: CGFloat = 16
    var rowHeight: CGFloat = 40

    var body: some View {
        if score.families.isEmpty {
            OnTarget(score: score, theme: theme, size: size, amountSize: amountSize)
                .frame(maxWidth: .infinity)
                .frame(height: rowHeight * 3)
        } else {
            BarRows(rows: score.rows(theme, dots: false), theme: theme, size: size, amountSize: amountSize, rowHeight: rowHeight) { index in
                let family = score.families[index]
                PieceBar(count: family.covered, total: family.total, color: theme.family(family.id), track: theme.track).frame(height: 10)
            }
        }
    }
}

/// The nutrients furthest from their daily goal, said as a fact.
@available(iOS 17.0, *)
struct LowestNutrients: View {
    let snapshot: TodayWidgetSnapshot
    let theme: RingTheme
    let count: Int
    var size: CGFloat = 13
    var amountSize: CGFloat = 15
    var rowHeight: CGFloat = 24
    var showsBars = false

    /// Food can say nothing about vitamins. Then nothing is low, and nothing is on target either.
    private var noneWords: String {
        if snapshot.micro.score == nil { return "Nothing logged yet" }
        if snapshot.micro.covered == 0 { return "No vitamin data yet" }
        return snapshot.micro.covered == snapshot.micro.total ? "None, all on target" : "No data for the rest"
    }

    var body: some View {
        let shown = Array(snapshot.lowest.prefix(count))
        VStack(alignment: .leading, spacing: 0) {
            Text("Lowest so far").word(size, theme.quiet).frame(height: rowHeight < 20 ? 18 : 20)
            if shown.isEmpty {
                Text(noneWords).word(size, theme.ink).frame(height: min(rowHeight, 24)).privacySensitive()
            } else if showsBars {
                BarRows(rows: rows(shown), theme: theme, size: size, amountSize: amountSize, rowHeight: rowHeight) { index in
                    MeterBar(fill: shown[index].fill, color: theme.family(shown[index].group), track: theme.track).frame(height: 10)
                }
            } else {
                NumberColumns(rows: rows(shown), theme: theme, size: size, amountSize: amountSize, rowHeight: rowHeight)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func rows(_ readings: [TodayWidgetSnapshot.Reading]) -> [ColumnRow] {
        readings.map { ColumnRow(id: $0.id, name: $0.label, dot: showsBars ? nil : theme.family($0.group), amount: $0.value, spoken: "\($0.label) \($0.value)") }
    }
}

@available(iOS 17.0, *)
struct Hairline: View {
    let theme: RingTheme

    var body: some View {
        Rectangle().fill(theme.track).frame(height: 1).accessibilityHidden(true)
    }
}

/// Everything about nutrients on one large card: the score, the three groups, and the lowest.
/// With no lowest to name, as before the first food or with all on target, the score and the groups take the whole card, as large Macros does.
@available(iOS 17.0, *)
struct LargeVitamins: View {
    let snapshot: TodayWidgetSnapshot
    let theme: RingTheme

    var body: some View {
        if snapshot.lowest.isEmpty {
            VStack(spacing: 0) {
                ScoreRing(score: snapshot.micro, diameter: 164, theme: theme, amountSize: 38, wordSize: 17)
                Spacer(minLength: 0)
                FamilyBars(score: snapshot.micro, theme: theme, size: 15, amountSize: 18, rowHeight: 46)
            }
        } else {
            VStack(spacing: 16) {
                HStack(spacing: 16) {
                    ScoreRing(score: snapshot.micro, diameter: 124, theme: theme)
                    FamilyBars(score: snapshot.micro, theme: theme)
                }
                Hairline(theme: theme)
                LowestNutrients(snapshot: snapshot, theme: theme, count: 4, amountSize: 16, rowHeight: 36, showsBars: true)
                    .frame(maxHeight: .infinity, alignment: .top)
            }
        }
    }
}

// MARK: - Macros widget

@available(iOS 17.0, *)
struct MikeMacrosWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.macros.kind, provider: NutritionProvider()) { entry in
            MacrosWidgetView(entry: entry)
                .widgetURL(URL(string: WidgetGallery.macros.url))
        }
        .configurationDisplayName(WidgetGallery.macros.name)
        .description(WidgetGallery.macros.about)
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct MacrosWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NutritionEntry

    var body: some View {
        RingCard { theme in
            if let ring = entry.snapshot?.card {
                if family == .systemMedium {
                    MacroBars(ring: ring, theme: theme, size: 15, amountSize: 18, rowHeight: 42)
                } else {
                    MacroBars(ring: ring, theme: theme, rowHeight: 42, showsUnit: false)
                }
            } else {
                OpenMikeFirst(title: "Macros", theme: theme)
            }
        }
    }
}

// MARK: - Vitamins widget

@available(iOS 17.0, *)
struct MikeVitaminsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.vitamins.kind, provider: NutritionProvider()) { entry in
            VitaminsWidgetView(entry: entry)
                .widgetURL(URL(string: WidgetGallery.vitamins.url))
        }
        .configurationDisplayName(WidgetGallery.vitamins.name)
        .description(WidgetGallery.vitamins.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct VitaminsWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NutritionEntry

    var body: some View {
        RingCard { theme in
            if let snapshot = entry.snapshot {
                switch family {
                case .systemLarge:
                    LargeVitamins(snapshot: snapshot, theme: theme)
                case .systemMedium:
                    HStack(spacing: 16) {
                        ScoreRing(score: snapshot.micro, diameter: 124, theme: theme)
                        FamilyBars(score: snapshot.micro, theme: theme)
                    }
                default:
                    VStack(spacing: 8) {
                        SmallScore(score: snapshot.micro, theme: theme)
                        if snapshot.micro.families.isEmpty {
                            OnTarget(score: snapshot.micro, theme: theme, amountSize: 14).frame(height: 60)
                        } else {
                            // "14 of 14" leaves "Electrolytes" too little room: then the dots go, not the size of the words.
                            ViewThatFits(in: .horizontal) {
                                NumberColumns(rows: snapshot.micro.rows(theme, dots: true), theme: theme, size: 12, amountSize: 14, rowHeight: 20)
                                NumberColumns(rows: snapshot.micro.rows(theme, dots: true), theme: theme, size: 11.5, amountSize: 13, rowHeight: 20)
                                NumberColumns(rows: snapshot.micro.rows(theme, dots: false), theme: theme, size: 12, amountSize: 14, rowHeight: 20)
                            }
                        }
                    }
                }
            } else {
                OpenMikeFirst(title: "Vitamins", theme: theme)
            }
        }
    }
}

/// The score on a small widget: the number in the ring, its words beside it.
@available(iOS 17.0, *)
struct SmallScore: View {
    let score: TodayWidgetSnapshot.Score
    let theme: RingTheme

    var body: some View {
        HStack(spacing: 8) {
            ScoreRing(score: score, diameter: 52, theme: theme, amountSize: 20, showsWords: false)
            VStack(alignment: .leading, spacing: 0) {
                Text("score").word(13, theme.ink)
                Text("of 100").word(13, theme.quiet)
            }
            .accessibilityHidden(true)
            Spacer(minLength: 0)
        }
    }
}
