import Foundation

/// The week the Training widgets show. The app works it out (src/lib/trainingWidgetSnapshot.ts); the widget only draws it.
struct TrainingWidgetSnapshot: Codable {
    struct Muscle: Codable, Identifiable {
        /// Mike's muscle id, for example "upper-back".
        let id: String
        let label: String
        /// Weighted sets, already formatted.
        let sets: String
        /// 0 not worked, 1 light, 2 moderate, 3 strong, 4 max.
        let level: Int
    }

    struct Running: Codable {
        let name: String
        let done: Int
        let total: Int
    }

    static let defaultsKey = "mike.widget.training.v1"

    /// Monday, YYYY-MM-DD.
    let week: String
    let cutoffHour: Int
    let updatedAt: Double
    /// One letter a day, Monday first.
    let letters: [String]
    let days: [Bool]
    /// Volume of each day, 0 to 1 of the biggest day.
    let bars: [Double]
    let lifts: Int
    let volume: String
    let unit: String
    let sets: String
    let records: String
    /// Every muscle worked this week, most sets first.
    let muscles: [Muscle]
    /// "male" or "female": which figure Train draws for this person.
    let body: String
    let running: Running?

    var isValid: Bool {
        (0...5).contains(cutoffHour) && updatedAt.isFinite && letters.count == 7 && days.count == 7 && bars.count == 7
            && bars.allSatisfy(\.isFinite) && lifts >= 0 && muscles.allSatisfy { (0...4).contains($0.level) }
    }

    /// What the widget shows at `now`. A new week starts from nothing, as Train does. Nil until the app has saved a week.
    static func current(at now: Date) -> Self? {
        guard let data = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup)?.data(forKey: defaultsKey),
              let saved = try? JSONDecoder().decode(Self.self, from: data), saved.isValid else { return nil }
        let week = WidgetDay.week(at: now, cutoffHour: saved.cutoffHour)
        return saved.week == week ? saved : saved.emptied(week: week)
    }

    private func emptied(week: String) -> Self {
        TrainingWidgetSnapshot(
            week: week, cutoffHour: cutoffHour, updatedAt: updatedAt, letters: letters,
            days: Array(repeating: false, count: 7), bars: Array(repeating: 0, count: 7),
            lifts: 0, volume: "0", unit: unit, sets: "0", records: "0", muscles: [], body: body, running: running
        )
    }

    /// 0 for Monday to 6 for Sunday.
    func today(at now: Date) -> Int {
        WidgetDay.weekday(at: now, cutoffHour: cutoffHour)
    }

    /// When the bold day letter moves on, and with it, on Mondays, the week.
    func nextDay(after now: Date) -> Date? {
        WidgetDay.next(after: now, cutoffHour: cutoffHour)
    }
}

extension WidgetDay {
    private static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        return calendar
    }

    /// The logging day at `now`: before the cutoff hour it is still yesterday.
    private static func day(at now: Date, cutoffHour: Int) -> Date {
        let start = calendar.startOfDay(for: now)
        return calendar.component(.hour, from: now) < cutoffHour ? calendar.date(byAdding: .day, value: -1, to: start) ?? start : start
    }

    /// 0 for Monday to 6 for Sunday.
    static func weekday(at now: Date, cutoffHour: Int) -> Int {
        (calendar.component(.weekday, from: day(at: now, cutoffHour: cutoffHour)) + 5) % 7
    }

    /// The Monday of the logging week at `now`, YYYY-MM-DD.
    static func week(at now: Date, cutoffHour: Int) -> String {
        let day = day(at: now, cutoffHour: cutoffHour)
        let monday = calendar.date(byAdding: .day, value: -weekday(at: now, cutoffHour: cutoffHour), to: day) ?? day
        let parts = calendar.dateComponents([.year, .month, .day], from: monday)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}
