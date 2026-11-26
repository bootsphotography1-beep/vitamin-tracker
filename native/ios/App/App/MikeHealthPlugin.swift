import Foundation
import HealthKit
import Capacitor

/// Mike — Apple Health bridge, READ ONLY.
///
/// Design: `docs/design/mike-personalized-nutrition/README.md` ("Apple Health").
/// Web contract: `src/lib/appleHealth.ts`.
///
/// Methods (Capacitor promises):
///   - `availability()`      -> `{ available: boolean }`
///   - `requestAccess()`     -> void
///   - `activeEnergy({date})`-> `{ kilocalories: number | null }`
///   - `workoutSummary({days})` -> `{ status, days, workoutCount, totalMinutes,
///                                 workoutsPerWeek, avgDailyActiveKcal, lastWorkoutIso }`
///
/// Rules this file keeps, on purpose:
///   * READ ONLY, TWO TYPES. The store is asked for read access to exactly
///     `HKQuantityTypeIdentifier.activeEnergyBurned` and `HKWorkoutType`, and
///     for no write access at all, so the app can never appear in the "Apps
///     that can write" list.
///   * A COMPLETED AUTHORIZATION REQUEST IS NOT PROOF OF ACCESS. HealthKit
///     never discloses a read denial, so the request resolving only means the
///     sheet finished. The first real read decides what the person sees.
///   * NO READABLE SAMPLES -> `null`; A MEASURED ZERO -> `0`. These are two
///     different states and the plugin keeps them apart.
///   * NOTHING IS CACHED AND NOTHING IS LOGGED.
@objc(MikeHealthPlugin)
public final class MikeHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeHealthPlugin"
    public let jsName = "MikeHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activeEnergy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "workoutSummary", returnType: CAPPluginReturnPromise)
    ]

    /// The HealthKit types this app is allowed to read.
    private static let energyTypeIdentifier = HKQuantityTypeIdentifier.activeEnergyBurned
    private static let energyUnit = HKUnit.kilocalorie()

    private let healthStore = HKHealthStore()

    // MARK: - Methods

    @objc func availability(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    @objc func requestAccess(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available on this device.", "UNAVAILABLE")
            return
        }
        guard let energyType = HKQuantityType.quantityType(forIdentifier: MikeHealthPlugin.energyTypeIdentifier) else {
            call.reject("Active energy is not available on this device.", "UNAVAILABLE")
            return
        }
        let workoutType = HKObjectType.workoutType()

        healthStore.requestAuthorization(toShare: [], read: [energyType, workoutType]) { _, error in
            if let error = error {
                call.reject("Apple Health could not complete the authorization request.", "AUTHORIZATION_FAILED", error)
                return
            }
            call.resolve()
        }
    }

    @objc func activeEnergy(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["kilocalories": NSNull()])
            return
        }
        guard let dateKey = call.getString("date") else {
            call.reject("A local day key (YYYY-MM-DD) is required.", "INVALID_DATE")
            return
        }
        guard let day = MikeHealthPlugin.localDay(from: dateKey) else {
            call.reject("The date must be a real local day written as YYYY-MM-DD.", "INVALID_DATE")
            return
        }
        guard let energyType = HKQuantityType.quantityType(forIdentifier: MikeHealthPlugin.energyTypeIdentifier) else {
            call.resolve(["kilocalories": NSNull()])
            return
        }

        let predicate = HKQuery.predicateForSamples(withStart: day.start, end: day.end, options: .strictStartDate)
        let query = HKStatisticsQuery(
            quantityType: energyType,
            quantitySamplePredicate: predicate,
            options: .cumulativeSum
        ) { _, statistics, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain && failure.code == HKError.Code.errorNoData.rawValue {
                    call.resolve(["kilocalories": NSNull()])
                    return
                }
                call.reject("Apple Health could not be read.", "READ_FAILED", error)
                return
            }
            guard let quantity = statistics?.sumQuantity() else {
                call.resolve(["kilocalories": NSNull()])
                return
            }
            call.resolve(["kilocalories": quantity.doubleValue(for: MikeHealthPlugin.energyUnit)])
        }
        healthStore.execute(query)
    }

    @objc func workoutSummary(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(MikeHealthPlugin.unavailablePayload(days: 0))
            return
        }
        let rawDays = call.getInt("days") ?? 14
        let days = min(max(rawDays, 1), 60)

        let calendar = Calendar.current
        let now = Date()
        guard let start = calendar.date(byAdding: .day, value: -days, to: now) else {
            call.resolve(MikeHealthPlugin.unavailablePayload(days: days))
            return
        }
        let periodStart = calendar.startOfDay(for: start)
        let periodEnd = now

        guard let energyType = HKQuantityType.quantityType(forIdentifier: MikeHealthPlugin.energyTypeIdentifier) else {
            call.resolve(MikeHealthPlugin.unavailablePayload(days: days))
            return
        }
        let workoutType = HKObjectType.workoutType()

        let predicate = HKQuery.predicateForSamples(withStart: periodStart, end: periodEnd, options: .strictStartDate)

        var workoutCount = 0
        var totalMinutes = 0.0
        var lastWorkoutDate: Date?
        var workoutsError: Error?
        var energyDaysReporting = 0
        var energyTotalKcal = 0.0
        var energyError: Error?

        let group = DispatchGroup()

        // Workouts
        group.enter()
        let workoutQuery = HKSampleQuery(
            sampleType: workoutType,
            predicate: predicate,
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)]
        ) { _, samples, error in
            if let error = error {
                workoutsError = error
                group.leave()
                return
            }
            let workouts = (samples as? [HKWorkout]) ?? []
            workoutCount = workouts.count
            totalMinutes = workouts.reduce(0.0) { $0 + $1.duration / 60.0 }
            lastWorkoutDate = workouts.first?.startDate
            group.leave()
        }
        healthStore.execute(workoutQuery)

        // Active energy per day via statistics collection.
        group.enter()
        let anchorDate = calendar.startOfDay(for: periodStart)
        let interval = DateComponents(day: 1)
        let energyQuery = HKStatisticsCollectionQuery(
            quantityType: energyType,
            quantitySamplePredicate: predicate,
            options: .cumulativeSum,
            anchorDate: anchorDate,
            intervalComponents: interval
        )
        energyQuery.initialResultsHandler = { _, collection, error in
            if let error = error {
                energyError = error
                group.leave()
                return
            }
            guard let collection = collection else {
                group.leave()
                return
            }
            collection.enumerateStatistics(from: periodStart, to: periodEnd) { statistics, _ in
                if let quantity = statistics.sumQuantity() {
                    energyDaysReporting += 1
                    energyTotalKcal += quantity.doubleValue(for: MikeHealthPlugin.energyUnit)
                }
            }
            group.leave()
        }
        healthStore.execute(energyQuery)

        group.notify(queue: .main) {
            // Workout access is required. Energy can be omitted when HealthKit
            // only allows the person to share their workouts.
            if let error = (workoutsError ?? (workoutCount == 0 ? energyError : nil)) as NSError? {
                if error.domain == HKErrorDomain, error.code == HKError.Code.errorAuthorizationDenied.rawValue {
                    call.resolve(MikeHealthPlugin.deniedPayload(days: days))
                } else {
                    call.resolve(MikeHealthPlugin.unavailablePayload(days: days))
                }
                return
            }

            let workoutsPerWeek = days > 0 ? Double(workoutCount) * 7.0 / Double(days) : 0.0
            let avgKcal: Any = energyDaysReporting > 0
                ? (energyTotalKcal / Double(energyDaysReporting))
                : NSNull()

            let hasAny = workoutCount > 0 || energyDaysReporting > 0
            let status = hasAny ? "ready" : "no_data"

            let lastIso: Any = lastWorkoutDate.map { MikeHealthPlugin.isoString($0) } ?? NSNull()

            call.resolve([
                "status": status,
                "days": days,
                "workoutCount": workoutCount,
                "totalMinutes": totalMinutes,
                "workoutsPerWeek": workoutsPerWeek,
                "avgDailyActiveKcal": avgKcal,
                "lastWorkoutIso": lastIso
            ])
        }
    }

    // MARK: - Helpers

    private static func isoString(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    private static func unavailablePayload(days: Int) -> [String: Any] {
        return [
            "status": "unavailable",
            "days": days,
            "workoutCount": 0,
            "totalMinutes": 0.0,
            "workoutsPerWeek": 0.0,
            "avgDailyActiveKcal": NSNull(),
            "lastWorkoutIso": NSNull()
        ]
    }

    private static func deniedPayload(days: Int) -> [String: Any] {
        return [
            "status": "denied",
            "days": days,
            "workoutCount": 0,
            "totalMinutes": 0.0,
            "workoutsPerWeek": 0.0,
            "avgDailyActiveKcal": NSNull(),
            "lastWorkoutIso": NSNull()
        ]
    }

    // MARK: - Date handling (unchanged)

    private static func localDay(from key: String) -> DateInterval? {
        let parts = key.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return nil }
        guard parts[0].count == 4, parts[1].count == 2, parts[2].count == 2 else { return nil }
        guard parts.allSatisfy({ $0.utf8.allSatisfy { (48...57).contains($0) } }) else { return nil }
        guard let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]) else { return nil }
        guard year > 0, (1...12).contains(month), (1...31).contains(day) else { return nil }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current

        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = day
        components.hour = 12

        guard let resolved = calendar.date(from: components) else { return nil }
        let roundTrip = calendar.dateComponents([.year, .month, .day], from: resolved)
        guard roundTrip.year == year, roundTrip.month == month, roundTrip.day == day else { return nil }

        return calendar.dateInterval(of: .day, for: resolved)
    }
}
