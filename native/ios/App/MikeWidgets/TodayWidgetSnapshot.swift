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

    /// Vitamins, minerals or electrolytes: one arc of Today's score ring.
    struct Family: Codable, Identifiable {
        /// "vitamin", "mineral" or "electrolyte".
        let id: String
        let covered: Int
        let total: Int

        init(id: String, covered: Int, total: Int) {
            self.id = id
            self.covered = covered
            self.total = total
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            covered = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .covered) ?? 0
            total = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .total) ?? 0
        }
    }

    struct Score: Codable {
        let score: Int?
        let covered: Int
        let total: Int
        /// Empty for snapshots saved by earlier builds: the ring is then one arc.
        let families: [Family]

        init(score: Int?, covered: Int, total: Int, families: [Family] = []) {
            self.score = score
            self.covered = covered
            self.total = total
            self.families = families
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            score = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .score)
            covered = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .covered) ?? 0
            total = TodayWidgetSnapshot.decodeRoundedInt(from: c, forKey: .total) ?? 0
            families = (try? c.decodeIfPresent([Family].self, forKey: .families)) ?? []
        }
    }

    struct Reading: Codable, Identifiable {
        let id: String
        let label: String
        let value: String
        let fill: Double
        /// The nutrient's family, for its colour. Nil for snapshots saved by earlier builds.
        let group: String?

        init(id: String, label: String, value: String, fill: Double, group: String? = nil) {
            self.id = id
            self.label = label
            self.group = group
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
            group = try? c.decodeIfPresent(String.self, forKey: .group)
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

    /// The Ring card of Today. The app works it out (src/lib/todayWidgetSnapshot.ts); the widget only draws it.
    struct Ring: Codable {
        struct Arc: Codable, Identifiable {
            /// A macro's id, or "other" for calories whose food says nothing about macros.
            let id: String
            /// Parts of the circle, 0 to 1.
            let from: Double
            let to: Double
        }

        struct Row: Codable, Identifiable {
            let id: String
            let label: String
            /// Nil when food was logged but none of it said how much.
            let grams: Int?
            let goal: Int?
        }

        /// "no-goal", "empty", "under", "reached" or "past".
        let state: String
        /// Calories eaten, already formatted. A dash when unknown.
        let eaten: String
        let goal: String?
        let arcs: [Arc]
        /// Where the goal was, once the day is past it.
        let mark: Double?
        let macros: [Row]

        /// The same goals on a day with nothing eaten yet.
        var emptied: Ring {
            Ring(
                state: goal == nil ? "no-goal" : "empty", eaten: "0", goal: goal, arcs: [], mark: nil,
                macros: macros.map { Row(id: $0.id, label: $0.label, grams: 0, goal: $0.goal) }
            )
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
    /// Optional: snapshots saved by earlier builds have none.
    var ring: Ring? = nil

    static func load(at now: Date) -> Self? {
        guard let snapshot = loadAny(), snapshot.date == snapshot.dayKey(at: now) else { return nil }
        return snapshot
    }

    /// The last snapshot the app saved, whatever its day.
    static func loadAny() -> Self? {
        guard let data = UserDefaults(suiteName: appGroup)?.data(forKey: defaultsKey),
              let snapshot = try? JSONDecoder().decode(Self.self, from: data),
              (0...5).contains(snapshot.cutoffHour), snapshot.updatedAt.isFinite else { return nil }
        return snapshot
    }

    /// What the widget shows at `now`. A new day starts from nothing with the same goals, as Today does.
    static func current(at now: Date) -> Self? {
        guard let snapshot = loadAny() else { return nil }
        return snapshot.date == snapshot.dayKey(at: now) ? snapshot : snapshot.emptied(at: now)
    }

    private func emptied(at now: Date) -> Self {
        TodayWidgetSnapshot(
            date: dayKey(at: now), cutoffHour: cutoffHour, updatedAt: updatedAt,
            micro: Score(score: nil, covered: 0, total: micro.total, families: micro.families.map { Family(id: $0.id, covered: 0, total: $0.total) }),
            calories: nil, lowest: [], macros: [], ring: (ring ?? earlierRing).emptied
        )
    }

    /// The ring for a snapshot saved by an earlier build, from what that build did send.
    var earlierRing: Ring {
        let perGram = ["protein": 4.0, "carbohydrates": 4.0, "totalFat": 9.0]
        let energy = macros.map { (id: $0.id, kcal: Double(max(0, $0.grams ?? 0)) * (perGram[$0.id] ?? 0)) }.filter { $0.kcal > 0 }
        let sum = energy.reduce(0) { $0 + $1.kcal }
        let fill = calories?.target == nil ? 1 : calories?.fill ?? 0
        var at = 0.0
        let arcs = sum > 0 && calories != nil ? energy.map { part -> Ring.Arc in
            let from = at
            at += part.kcal / sum * fill
            return Ring.Arc(id: part.id, from: from, to: at)
        } : []
        return Ring(
            state: calories?.target == nil ? "no-goal" : fill >= 1 ? "reached" : "under",
            eaten: calories?.value ?? (macros.isEmpty ? "0" : "—"), goal: calories?.target, arcs: arcs, mark: nil,
            macros: macros.map { Ring.Row(id: $0.id, label: $0.label, grams: $0.grams, goal: $0.targetGrams) }
        )
    }

    private func dayKey(at date: Date) -> String {
        WidgetDay.key(at: date, cutoffHour: cutoffHour)
    }

    func nextDay(after date: Date) -> Date? {
        WidgetDay.next(after: date, cutoffHour: cutoffHour)
    }
}

/// The app's logging day: it turns over at the person's cutoff hour, not always at midnight.
enum WidgetDay {
    private static var localCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        return calendar
    }

    static func key(at date: Date, cutoffHour: Int) -> String {
        let calendar = localCalendar
        let localDay = calendar.startOfDay(for: date)
        let day = calendar.component(.hour, from: date) < cutoffHour
            ? calendar.date(byAdding: .day, value: -1, to: localDay) ?? localDay
            : localDay
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func next(after date: Date, cutoffHour: Int) -> Date? {
        localCalendar.nextDate(
            after: date,
            matching: DateComponents(hour: cutoffHour, minute: 0, second: 0),
            matchingPolicy: .nextTime
        )
    }
}

/// Water on the home screen. The app owns the log: it sends the day's total here, and the widget only
/// queues taps for the app to take in (and mirror to Apple Health) the next time it is open.
struct WaterWidgetState: Codable {
    /// One tap on the widget, in the same shape as a log in the app.
    struct Tap: Codable {
        let id: String
        let date: String
        let ml: Double
        /// Milliseconds since 1970, like the web view's clock.
        let at: Double
    }

    static let kind = "MikeWater"
    static let defaultsKey = "mike.widget.water.v1"
    static let tapsKey = "mike.widget.water.taps.v1"
    private static let maxTaps = 200
    private static let millilitersPerOunce = 29.5735

    let date: String
    let cutoffHour: Int
    /// "oz" or "ml".
    let unit: String
    let goalMl: Double
    /// Water the app has logged on `date`. Taps still in the queue are not in it.
    let totalMl: Double

    var isValid: Bool {
        (0...5).contains(cutoffHour) && goalMl.isFinite && goalMl > 0 && totalMl.isFinite && totalMl >= 0
    }

    static func load() -> WaterWidgetState? {
        guard let data = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup)?.data(forKey: defaultsKey),
              let state = try? JSONDecoder().decode(WaterWidgetState.self, from: data),
              state.isValid else { return nil }
        return state
    }

    static func taps() -> [Tap] {
        guard let data = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup)?.data(forKey: tapsKey),
              let taps = try? JSONDecoder().decode([Tap].self, from: data) else { return [] }
        return taps
    }

    static func save(taps: [Tap]) {
        guard let shared = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup),
              let data = try? JSONEncoder().encode(Array(taps.suffix(maxTaps))) else { return }
        shared.set(data, forKey: tapsKey)
    }

    static func addTap(milliliters: Double, at now: Date) {
        guard milliliters.isFinite, milliliters > 0, milliliters <= 3000, let state = load() else { return }
        let tap = Tap(
            id: UUID().uuidString.lowercased(),
            date: WidgetDay.key(at: now, cutoffHour: state.cutoffHour),
            ml: milliliters,
            at: (now.timeIntervalSince1970 * 1000).rounded()
        )
        save(taps: taps() + [tap])
    }

    /// What the widget shows at `now`: a new day starts from nothing.
    func total(at now: Date) -> Double {
        let today = WidgetDay.key(at: now, cutoffHour: cutoffHour)
        let queued = Self.taps().filter { $0.date == today }.reduce(0) { $0 + $1.ml }
        return (date == today ? totalMl : 0) + queued
    }

    /// A whole number in the person's unit, rounded the way the app rounds it.
    func shown(_ milliliters: Double) -> Int {
        Int((unit == "oz" ? milliliters / Self.millilitersPerOunce : milliliters).rounded())
    }

    /// The app's own one-tap amounts.
    var quickAmounts: [Int] { unit == "oz" ? [8, 12, 16] : [250, 350, 500] }

    func milliliters(for amount: Int) -> Double {
        unit == "oz" ? (Double(amount) * Self.millilitersPerOunce).rounded() : Double(amount)
    }

    var unitLabel: String { unit == "oz" ? "oz" : "mL" }
}
