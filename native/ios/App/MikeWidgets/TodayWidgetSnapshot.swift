import Foundation

/// The app computes the values once. The widget consumes only this display snapshot.
struct TodayWidgetSnapshot: Codable {
    private static func decodeRoundedInt<K: CodingKey>(
        from container: KeyedDecodingContainer<K>,
        forKey key: K
    ) -> Int? {
        if let intVal = try? container.decodeIfPresent(Int.self, forKey: key) {
            return intVal
        }
        if let doubleVal = try? container.decodeIfPresent(Double.self, forKey: key), doubleVal.isFinite {
            return Int(doubleVal.rounded())
        }
        return nil
    }

    private static func clampUnit(_ value: Double) -> Double {
        guard value.isFinite else { return 0 }
        return min(1, max(0, value))
    }

    struct Score: Codable {
        let score: Int?
        let covered: Int
        let total: Int

        init(score: Int?, covered: Int, total: Int) {
            self.score = score
            self.covered = covered
            self.total = total
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            score = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .score)
            covered = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .covered) ?? 0
            total = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .total) ?? 0
        }
    }

    struct Reading: Codable, Identifiable {
        let id: String
        let label: String
        let value: String
        let fill: Double

        init(id: String, label: String, value: String, fill: Double) {
            self.id = id
            self.label = label
            self.value = value
            self.fill = TodayWidgetSnapshot.clampUnit(fill)
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            label = try c.decode(String.self, forKey: .label)
            value = try c.decode(String.self, forKey: .value)
            let rawFill = (try? c.decode(Double.self, forKey: .fill)) ?? 0
            fill = TodayWidgetSnapshot.clampUnit(rawFill)
        }
    }

    struct Macro: Codable, Identifiable {
        let id: String
        let label: String
        let value: String
        let fill: Double
        let grams: Int?
        let targetGrams: Int?

        init(id: String, label: String, value: String, fill: Double, grams: Int?, targetGrams: Int?) {
            self.id = id
            self.label = label
            self.value = value
            self.fill = TodayWidgetSnapshot.clampUnit(fill)
            self.grams = grams
            self.targetGrams = targetGrams
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            label = try c.decode(String.self, forKey: .label)
            value = try c.decode(String.self, forKey: .value)
            let rawFill = (try? c.decode(Double.self, forKey: .fill)) ?? 0
            fill = TodayWidgetSnapshot.clampUnit(rawFill)
            grams = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .grams)
            targetGrams = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .targetGrams)
        }
    }

    /// Calories eaten, already formatted. `target` is nil when Today shows no
    /// calorie target (track-only and protein focus).
    struct Calories: Codable {
        let value: String
        let target: String?
        let fill: Double

        init(value: String, target: String?, fill: Double) {
            self.value = value
            self.target = target
            self.fill = TodayWidgetSnapshot.clampUnit(fill)
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            value = try c.decode(String.self, forKey: .value)
            target = try c.decodeIfPresent(String.self, forKey: .target)
            let rawFill = (try? c.decode(Double.self, forKey: .fill)) ?? 0
            fill = TodayWidgetSnapshot.clampUnit(rawFill)
        }
    }

    static let appGroup = "group.com.bootsphotography.Mike"
    static let defaultsKey = "mike.widget.today.v1"

    let date: String
    let cutoffHour: Int
    let updatedAt: Double
    let micro: Score
    /// Optional: snapshots saved by earlier builds have no calories.
    let calories: Calories?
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
