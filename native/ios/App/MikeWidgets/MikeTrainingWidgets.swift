import SwiftUI
import WidgetKit

// The Training widgets, in the look of Ring Train (docs/design/ring-train-2026-12-25.md). There is no weekly goal anywhere, because nobody chose one,
// and a week without workouts is only a quiet one.

// MARK: - The week they show

@available(iOS 17.0, *)
struct TrainingEntry: TimelineEntry {
    let date: Date
    /// Nil until Mike has been opened once.
    let snapshot: TrainingWidgetSnapshot?
    /// 0 for Monday to 6 for Sunday.
    let today: Int

    static func saved(at date: Date) -> TrainingEntry {
        let snapshot = TrainingWidgetSnapshot.current(at: date)
        return TrainingEntry(date: date, snapshot: snapshot, today: snapshot?.today(at: date) ?? 0)
    }

    /// Sample data for Apple's widget gallery only: a Friday, after the third workout of the week. The figure and the unit are the person's own when known.
    static func gallery(at date: Date) -> TrainingEntry {
        let saved = TrainingWidgetSnapshot.current(at: date)
        let letters = Calendar.current.veryShortStandaloneWeekdaySymbols
        let muscles: [(String, String, String, Int)] = [
            ("upper-back", "Upper back", "12.5", 4), ("lats", "Lats", "10", 3), ("chest", "Chest", "9", 3), ("shoulders", "Shoulders", "8.5", 3),
            ("quads", "Quads", "7", 2), ("triceps", "Triceps", "6.5", 2), ("hamstrings", "Hamstrings", "6", 2), ("biceps", "Biceps", "5", 2),
            ("glutes", "Glutes", "3.5", 1), ("calves", "Calves", "3", 1), ("core", "Core", "2", 1),
        ]
        let sample = TrainingWidgetSnapshot(
            week: "2026-01-05", cutoffHour: 0, updatedAt: 0,
            letters: saved?.letters ?? Array(letters.dropFirst()) + Array(letters.prefix(1)),
            days: [true, false, true, false, true, false, false], bars: [0.72, 0, 0.86, 0, 1, 0, 0],
            lifts: 3, volume: "18,420", unit: saved?.unit ?? "lbs", sets: "42", records: "2",
            muscles: muscles.map { TrainingWidgetSnapshot.Muscle(id: $0.0, label: $0.1, sets: $0.2, level: $0.3) },
            body: saved?.body ?? "male", running: nil
        )
        return TrainingEntry(date: date, snapshot: sample, today: 4)
    }
}

/// The saved snapshot now, and again when the day turns, so an unopened app never shows last week.
@available(iOS 17.0, *)
struct TrainingProvider: TimelineProvider {
    func placeholder(in context: Context) -> TrainingEntry {
        TrainingEntry(date: Date(), snapshot: nil, today: 0)
    }

    func getSnapshot(in context: Context, completion: @escaping (TrainingEntry) -> Void) {
        completion(context.isPreview ? .gallery(at: Date()) : .saved(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TrainingEntry>) -> Void) {
        let now = Date()
        let current = TrainingEntry.saved(at: now)
        guard let snapshot = current.snapshot, let next = snapshot.nextDay(after: now) else {
            completion(Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60))))
            return
        }
        completion(Timeline(entries: [current, .saved(at: next)], policy: .after(next)))
    }
}

/// "1 set", and "sets" for every other amount: "0 sets", "1.5 sets".
private func setWord(_ amount: String) -> String { amount == "1" ? "set" : "sets" }

extension TrainingWidgetSnapshot {
    var workoutWord: String { lifts == 1 ? "workout" : "workouts" }

    var spokenRecords: String { records == "1" ? "1 new record" : "\(records) new records" }

    /// "3 workouts this week, on Monday, Wednesday, Friday."
    var spokenWeek: String {
        let names = Calendar.current.standaloneWeekdaySymbols
        let on = days.indices.filter { days[$0] }.map { names[($0 + 1) % 7] }
        return "\(lifts) \(workoutWord) this week" + (on.isEmpty ? "." : ", on " + on.joined(separator: ", ") + ".")
    }

    /// The top muscles by name, so the figure's colours are never the only way to know.
    func spokenMuscles(_ count: Int) -> String {
        guard !muscles.isEmpty else { return "No muscles worked yet this week." }
        let levels = ["", "light", "moderate", "strong", "max"]
        return "Muscles this week: " + muscles.prefix(count).map { "\($0.label) \($0.sets) \(setWord($0.sets)), \(levels[$0.level])" }.joined(separator: "; ") + "."
    }
}

// MARK: - Parts

/// Volume, sets and records in the grid of Train's week card. A new record is the one number in green.
@available(iOS 17.0, *)
private func weekNumbers(_ week: TrainingWidgetSnapshot, _ theme: RingTheme, words: Bool = true) -> [ColumnRow] {
    [
        ColumnRow(id: "volume", name: "Volume", amount: week.volume, detail: week.unit, spoken: "Volume \(week.volume) \(week.unit)"),
        ColumnRow(id: "sets", name: "Sets", amount: week.sets, detail: words ? "done" : "", spoken: "\(week.sets) \(setWord(week.sets))"),
        ColumnRow(id: "records", name: "Records", amount: week.records, detail: words ? "new" : "", amountColor: week.records == "0" ? nil : theme.done, spoken: week.spokenRecords),
    ]
}

/// Train's week ring with the number of workouts in it. Before the first opening it is the same ring, empty.
@available(iOS 17.0, *)
private struct WeekRing: View {
    let entry: TrainingEntry
    let theme: RingTheme
    var diameter: CGFloat = 90

    var body: some View {
        WeekDial(
            diameter: diameter, theme: theme,
            days: entry.snapshot?.days ?? Array(repeating: false, count: 7), letters: entry.snapshot?.letters ?? [],
            today: entry.today, showsLetters: entry.snapshot != nil
        ) {
            if let week = entry.snapshot {
                VStack(spacing: -2) {
                    Text("\(week.lifts)").amount(28, theme.ink)
                    Text(week.workoutWord).word(12, theme.ink)
                }
            }
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(entry.snapshot?.spokenWeek ?? openMike)
    }
}

/// What every Training widget says before Mike has been opened once.
private let openMike = "Open Mike once to see your week"

/// A line of words that may take several rows.
@available(iOS 17.0, *)
private struct Sentence: View {
    let line: String
    let theme: RingTheme
    var alignment: TextAlignment = .leading

    var body: some View {
        Text(line)
            .font(.system(size: 13, weight: .medium))
            .tracking(-0.13)
            .foregroundStyle(theme.quiet)
            .multilineTextAlignment(alignment)
            .lineLimit(4)
    }
}

/// Train's muscle figure, front and back, filled by the week's levels. What is not worked stays grey.
@available(iOS 17.0, *)
private struct MuscleFigures: View {
    let week: TrainingWidgetSnapshot?
    let theme: RingTheme
    let height: CGFloat
    var gap: CGFloat = 4

    var body: some View {
        let levels = Dictionary((week?.muscles ?? []).map { ($0.id, $0.level) }, uniquingKeysWith: { first, _ in first })
        HStack(spacing: gap) {
            figure(back: false, levels)
            figure(back: true, levels)
        }
        .privacySensitive()
    }

    private func figure(back: Bool, _ levels: [String: Int]) -> some View {
        ZStack {
            ForEach(MuscleFigure.parts(female: week?.body == "female", back: back)) { part in
                let level = levels[part.id] ?? 0
                MuscleShape(data: part.data)
                    .fill(part.id == "outline" ? theme.figure : level > 0 ? theme.levels[min(level, theme.levels.count) - 1] : theme.resting)
                    .widgetAccentable(level > 0)
            }
        }
        .frame(width: height * MuscleFigure.width / MuscleFigure.height, height: height)
    }
}

/// Muscles and their sets, most first. Where a language has long names, they get the room of the word "sets", then some of the number's.
@available(iOS 17.0, *)
private struct MuscleColumns: View {
    let muscles: [TrainingWidgetSnapshot.Muscle]
    let theme: RingTheme
    var rowHeight: CGFloat = 28

    var body: some View {
        ViewThatFits(in: .horizontal) {
            columns(unit: true)
            columns(unit: false)
            columns(unit: false, amountSize: 13)
        }
    }

    private func columns(unit: Bool, amountSize: CGFloat = 15) -> some View {
        NumberColumns(rows: muscles.map { ColumnRow(id: $0.id, name: $0.label, amount: $0.sets, detail: unit ? setWord($0.sets) : "", spoken: "") }, theme: theme, amountSize: amountSize, rowHeight: rowHeight)
    }
}

/// Train's barbell, from the app's own icons.
private struct Barbell: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = min(rect.width, rect.height) / 24
        let lines: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
            (2, 10, 2, 14), (5, 7, 5, 17), (8, 6, 8, 18), (8, 12, 16, 12), (16, 6, 16, 18), (19, 7, 19, 17), (22, 10, 22, 14),
        ]
        return Path { path in
            for line in lines {
                path.move(to: CGPoint(x: rect.minX + line.0 * unit, y: rect.minY + line.1 * unit))
                path.addLine(to: CGPoint(x: rect.minX + line.2 * unit, y: rect.minY + line.3 * unit))
            }
        }
    }
}

// MARK: - Week

@available(iOS 17.0, *)
private struct WeekView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TrainingEntry

    var body: some View {
        RingCard { theme in
            switch family {
            case .systemMedium: top(theme)
            case .systemLarge: large(theme)
            default:
                if entry.snapshot == nil {
                    VStack(spacing: 8) {
                        WeekRing(entry: entry, theme: theme, diameter: 80)
                        Sentence(line: openMike, theme: theme, alignment: .center).accessibilityHidden(true)
                    }
                } else {
                    WeekRing(entry: entry, theme: theme)
                }
            }
        }
    }

    private func top(_ theme: RingTheme) -> some View {
        HStack(spacing: 16) {
            WeekRing(entry: entry, theme: theme)
            if let week = entry.snapshot {
                // A volume of six figures needs the room of "done" and "new".
                ViewThatFits(in: .horizontal) {
                    NumberColumns(rows: weekNumbers(week, theme), theme: theme, size: 14, amountSize: 17, rowHeight: 28)
                    NumberColumns(rows: weekNumbers(week, theme, words: false), theme: theme, amountSize: 16, rowHeight: 28)
                    NumberColumns(rows: weekNumbers(week, theme, words: false), theme: theme, size: 12, amountSize: 14, rowHeight: 28)
                }
            } else {
                Sentence(line: openMike, theme: theme).frame(maxWidth: 128, alignment: .leading).accessibilityHidden(true)
                Spacer(minLength: 0)
            }
        }
    }

    private func large(_ theme: RingTheme) -> some View {
        VStack(spacing: 20) {
            top(theme)
            Rectangle().fill(theme.track).frame(height: 1)
            if let week = entry.snapshot, let url = URL(string: WidgetGallery.muscles.url) {
                Link(destination: url) {
                    MuscleSummary(week: week, theme: theme, figureHeight: 128, rows: 5)
                }
            } else {
                MuscleFigures(week: nil, theme: theme, height: 128, gap: 32).accessibilityHidden(true)
            }
        }
    }
}

@available(iOS 17.0, *)
struct MikeWeekWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.week.kind, provider: TrainingProvider()) { entry in
            WeekView(entry: entry)
                .widgetURL(URL(string: WidgetGallery.week.url))
        }
        .configurationDisplayName(WidgetGallery.week.name)
        .description(WidgetGallery.week.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

// MARK: - Muscles

/// The figures with the top muscles beside them, as on Train.
@available(iOS 17.0, *)
private struct MuscleSummary: View {
    let week: TrainingWidgetSnapshot?
    let theme: RingTheme
    let figureHeight: CGFloat
    let rows: Int

    var body: some View {
        HStack(spacing: 12) {
            MuscleFigures(week: week, theme: theme, height: figureHeight)
            if let week, !week.muscles.isEmpty {
                MuscleColumns(muscles: Array(week.muscles.prefix(rows)), theme: theme)
            } else {
                Sentence(line: week == nil ? openMike : "Finish a workout and the muscles it worked light up here.", theme: theme)
                Spacer(minLength: 0)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(week?.spokenMuscles(rows) ?? openMike)
    }
}

@available(iOS 17.0, *)
private struct MusclesView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TrainingEntry

    var body: some View {
        RingCard { theme in
            switch family {
            case .systemMedium: MuscleSummary(week: entry.snapshot, theme: theme, figureHeight: 126, rows: 4)
            case .systemLarge: large(theme)
            default: small(theme)
            }
        }
    }

    private func small(_ theme: RingTheme) -> some View {
        VStack(spacing: 8) {
            MuscleFigures(week: entry.snapshot, theme: theme, height: entry.snapshot == nil ? 84 : 100, gap: 12)
            if let first = entry.snapshot?.muscles.first {
                // A long name keeps its size: first the word "sets" goes, then the number.
                ViewThatFits(in: .horizontal) {
                    top(first, unit: true, theme)
                    top(first, unit: false, theme)
                    Text(first.label).word(12, theme.ink)
                }
                .privacySensitive()
            } else {
                Sentence(line: entry.snapshot == nil ? openMike : "Fills in as you train", theme: theme, alignment: .center)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(entry.snapshot?.spokenMuscles(3) ?? openMike)
    }

    private func top(_ muscle: TrainingWidgetSnapshot.Muscle, unit: Bool, _ theme: RingTheme) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(muscle.label).word(12, theme.ink)
            Text(muscle.sets).amount(13, theme.ink).layoutPriority(1)
            if unit { Text(setWord(muscle.sets)).word(12, theme.quiet).layoutPriority(1) }
        }
    }

    private func large(_ theme: RingTheme) -> some View {
        let worked = !(entry.snapshot?.muscles ?? []).isEmpty
        return VStack(spacing: 12) {
            MuscleFigures(week: entry.snapshot, theme: theme, height: worked ? 168 : 224, gap: 32)
            if let week = entry.snapshot, worked {
                HStack(spacing: 16) {
                    ForEach(Array(["Light", "Moderate", "Strong", "Max"].enumerated()), id: \.offset) { level, name in
                        HStack(spacing: 4) {
                            Circle().fill(theme.levels[level]).frame(width: 8, height: 8).widgetAccentable()
                            Text(name).word(12, theme.quiet)
                        }
                    }
                }
                let shown = Array(week.muscles.prefix(8))
                // Two even columns, or one where a language's names are too long for them.
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: 16) {
                        levelColumn(shown.prefix((shown.count + 1) / 2), theme)
                        levelColumn(shown.dropFirst((shown.count + 1) / 2), theme)
                    }
                    MuscleColumns(muscles: Array(shown.prefix(5)), theme: theme, rowHeight: 22)
                }
            } else {
                Sentence(line: entry.snapshot == nil ? openMike : "Finish a workout and the muscles it worked light up here.", theme: theme, alignment: .center)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(entry.snapshot?.spokenMuscles(8) ?? openMike)
    }

    /// The dot is the muscle's colour on the figure, named in the legend above.
    private func levelColumn(_ muscles: ArraySlice<TrainingWidgetSnapshot.Muscle>, _ theme: RingTheme) -> some View {
        VStack(alignment: .trailing, spacing: 0) {
            Text("Sets").word(12, theme.quiet).frame(height: 18)
            NumberColumns(rows: muscles.map { ColumnRow(id: $0.id, name: $0.label, dot: $0.level > 0 ? theme.levels[$0.level - 1] : nil, amount: $0.sets, spoken: "") }, theme: theme)
        }
        .frame(minWidth: 145)
        .opacity(muscles.isEmpty ? 0 : 1)
    }
}

@available(iOS 17.0, *)
struct MikeMusclesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.muscles.kind, provider: TrainingProvider()) { entry in
            MusclesView(entry: entry)
                .widgetURL(URL(string: WidgetGallery.muscles.url))
        }
        .configurationDisplayName(WidgetGallery.muscles.name)
        .description(WidgetGallery.muscles.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

// MARK: - Start a workout

/// Train's start card. The whole widget is one link to the page where a workout is chosen; nothing here can start one, so there is no Button.
@available(iOS 17.0, *)
private struct StartView: View {
    @Environment(\.widgetRenderingMode) private var renderingMode
    let running: TrainingWidgetSnapshot.Running?

    var body: some View {
        RingCard { theme in
            // A tinted Home Screen turns every colour into the same one, so there the label stands on a faint button instead of being cut out of a full one.
            let full = renderingMode == .fullColor
            let label = full ? theme.card : theme.ink
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Barbell()
                        .stroke(theme.ink, style: StrokeStyle(lineWidth: 1.6, lineCap: .round, lineJoin: .round))
                        .frame(width: 20, height: 20)
                    if running != nil {
                        Text("In progress").word(13, theme.quiet)
                    }
                }
                if let running {
                    Text(running.name).word(15, theme.ink).padding(.top, 8)
                    HStack(spacing: 4) {
                        // An empty workout has no sets until an exercise is added.
                        if running.total > 0 {
                            Text("\(running.done)").amount(15, theme.ink)
                            Text("of \(running.total) \(setWord("\(running.total)"))").word(13, theme.quiet)
                        } else {
                            Text("No sets yet").word(13, theme.quiet)
                        }
                    }
                    .padding(.top, 2)
                } else {
                    Text("Today\u{2019}s workout").word(15, theme.ink).padding(.top, 8)
                    Text("Choose it in Mike").word(13, theme.quiet).padding(.top, 2)
                }
                Spacer(minLength: 8)
                // Fin's words, the same as the button on Train.
                Text(running == nil ? "Start workout" : "Resume")
                    .font(.system(size: 14, weight: .semibold)).tracking(-0.14).foregroundStyle(label).lineLimit(1).minimumScaleFactor(0.8)
                    .frame(maxWidth: .infinity)
                    .frame(height: 40)
                    .background(full ? theme.ink : theme.track, in: Capsule())
            }
            .privacySensitive(running != nil)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(running.map { "\($0.name) in progress, \($0.total > 0 ? "\($0.done) of \($0.total) \(setWord("\($0.total)")) done" : "no sets yet"). Opens the page to resume it." } ?? "Start workout. Opens the page where you choose and start one.")
        }
    }
}

@available(iOS 17.0, *)
struct MikeStartWorkoutWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.start.kind, provider: TrainingProvider()) { entry in
            StartView(running: entry.snapshot?.running)
                .widgetURL(URL(string: WidgetGallery.start.url))
        }
        .configurationDisplayName(WidgetGallery.start.name)
        .description(WidgetGallery.start.about)
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

// MARK: - Numbers

/// A bar for each day of the week, Monday first, as tall as that day's volume. A day without a lift is a short grey line.
@available(iOS 17.0, *)
private struct VolumeBars: View {
    let entry: TrainingEntry
    let theme: RingTheme
    let height: CGFloat

    var body: some View {
        HStack(alignment: .bottom, spacing: 6) {
            ForEach(0..<7, id: \.self) { day in
                let lifted = entry.snapshot?.days[day] ?? false
                VStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(lifted ? theme.done : theme.track)
                        .frame(height: lifted ? max(6, height * CGFloat(min(1, max(0, entry.snapshot?.bars[day] ?? 0)))) : 4)
                        .widgetAccentable(lifted)
                    if let letters = entry.snapshot?.letters {
                        Text(letters[day])
                            .font(.system(size: 12, weight: day == entry.today ? .bold : .medium))
                            .foregroundStyle(day == entry.today ? theme.ink : theme.quiet)
                            .frame(height: 14)
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .frame(height: height + (entry.snapshot == nil ? 0 : 18), alignment: .bottom)
        .privacySensitive()
        .accessibilityHidden(true)
    }
}

@available(iOS 17.0, *)
private struct NumbersView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TrainingEntry

    var body: some View {
        RingCard { theme in
            if family == .systemMedium { medium(theme) } else { small(theme) }
        }
    }

    private func small(_ theme: RingTheme) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if let week = entry.snapshot {
                VolumeBars(entry: entry, theme: theme, height: 40)
                Spacer(minLength: 4)
                // Six figures leave no room for the unit.
                ViewThatFits(in: .horizontal) {
                    smallRows(week, unit: week.unit, theme)
                    smallRows(week, unit: "", theme)
                }
            } else {
                Sentence(line: openMike, theme: theme)
                Spacer(minLength: 8)
                VolumeBars(entry: entry, theme: theme, height: 40)
            }
        }
    }

    private func smallRows(_ week: TrainingWidgetSnapshot, unit: String, _ theme: RingTheme) -> some View {
        NumberColumns(
            rows: [ColumnRow(id: "volume", name: "Volume", amount: week.volume, detail: unit, spoken: "Volume \(week.volume) \(week.unit)")] + rows(week, theme).suffix(2),
            theme: theme, size: 12, amountSize: 14, rowHeight: 20
        )
    }

    private func medium(_ theme: RingTheme) -> some View {
        HStack(spacing: 24) {
            VStack(alignment: .leading, spacing: 0) {
                if let week = entry.snapshot {
                    // Smaller for six figures, so the number never touches its unit.
                    ViewThatFits(in: .horizontal) {
                        NumberColumns(rows: [weekNumbers(week, theme)[0]], theme: theme, size: 14, amountSize: 17)
                        NumberColumns(rows: [weekNumbers(week, theme)[0]], theme: theme, size: 13, amountSize: 15)
                        NumberColumns(rows: [weekNumbers(week, theme)[0]], theme: theme, size: 12, amountSize: 14)
                    }
                }
                Spacer(minLength: 8)
                VolumeBars(entry: entry, theme: theme, height: 74)
            }
            .frame(width: 164)
            if let week = entry.snapshot {
                NumberColumns(rows: rows(week, theme), theme: theme, size: 14, amountSize: 17, rowHeight: 28)
            } else {
                Sentence(line: openMike, theme: theme)
            }
        }
    }

    private func rows(_ week: TrainingWidgetSnapshot, _ theme: RingTheme) -> [ColumnRow] {
        [
            ColumnRow(id: "workouts", name: "Workouts", amount: "\(week.lifts)", spoken: "\(week.lifts) \(week.workoutWord)"),
            ColumnRow(id: "sets", name: "Sets", amount: week.sets, spoken: "\(week.sets) \(setWord(week.sets))"),
            ColumnRow(id: "records", name: "Records", amount: week.records, amountColor: week.records == "0" ? nil : theme.done, spoken: week.spokenRecords),
        ]
    }
}

@available(iOS 17.0, *)
struct MikeTrainingNumbersWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.numbers.kind, provider: TrainingProvider()) { entry in
            NumbersView(entry: entry)
                .widgetURL(URL(string: WidgetGallery.numbers.url))
        }
        .configurationDisplayName(WidgetGallery.numbers.name)
        .description(WidgetGallery.numbers.about)
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}
