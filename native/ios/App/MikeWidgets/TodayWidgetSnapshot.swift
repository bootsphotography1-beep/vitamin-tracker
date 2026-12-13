import Foundation

/// The app computes the values once. The widget consumes only this display snapshot.
struct TodayWidgetSnapshot: Codable {
    struct Score: Codable {
        let score: Int?
        let covered: Int
        let total: Int
    }

    struct Reading: Codable, Identifiable {
        let id: String
        let label: String
        let value: String
        let fill: Double
    }

    struct Macro: Codable, Identifiable {
        let id: String
        let label: String
        let value: String
        let fill: Double
        let grams: Int?
        let targetGrams: Int?
    }

    static let appGroup = "group.com.bootsphotography.Mike"
    static let defaultsKey = "mike.widget.today.v1"

    let date: String
    let cutoffHour: Int
    let updatedAt: Double
    let micro: Score
    let lowest: [Reading]
    let macros: [Macro]

    static func load(at now: Date) -> Self? {
        guard let data = UserDefaults(suiteName: appGroup)?.data(forKey: defaultsKey),
              let snapshot = try? JSONDecoder().decode(Self.self, from: data),
              (0...5).contains(snapshot.cutoffHour), snapshot.updatedAt.isFinite,
              snapshot.date == snapshot.dayKey(at: now) else { return nil }
        return snapshot
    }

    private var localCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        return calendar
    }

    private func dayKey(at date: Date) -> String {
        let calendar = localCalendar
        let localDay = calendar.startOfDay(for: date)
        let day = calendar.component(.hour, from: date) < cutoffHour
            ? calendar.date(byAdding: .day, value: -1, to: localDay) ?? localDay
            : localDay
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    func nextDay(after date: Date) -> Date? {
        localCalendar.nextDate(
            after: date,
            matching: DateComponents(hour: cutoffHour, minute: 0, second: 0),
            matchingPolicy: .nextTime
        )
    }
}
