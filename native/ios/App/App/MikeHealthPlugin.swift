import Foundation
import HealthKit
import Capacitor

/// Mike — Apple Health bridge (read energy/workouts + optional meal nutrition and water writes).
///
/// Design: `docs/design/mike-personalized-nutrition/README.md` ("Apple Health").
/// Web contract: `src/lib/appleHealth.ts`.
///
/// Methods (Capacitor promises):
///   - `availability()`      -> `{ available: boolean }`
///   - `requestAccess()`     -> void
///   - `activeEnergy({date})`-> `{ kilocalories: number | null }`
///   - `restingEnergy({date})` -> `{ kilocalories: number | null }`
///   - `workoutSummary({days})` -> `{ status, days, workoutCount, totalMinutes,
///                                 workoutsPerWeek, avgDailyActiveKcal, lastWorkoutIso }`
///   - `saveFoodEntry({syncIdentifier, syncVersion, foodName, timestampIso,
///                     kilocalories?, proteinGrams?, carbsGrams?, fatGrams?})`
///                           -> `{ saved: boolean, syncIdentifier: string, syncVersion: number }`
///   - `deleteFoodEntry({syncIdentifier})` -> `{ deleted: boolean }`
///   - `requestWaterAccess()` -> void
///   - `saveWater({syncIdentifier, syncVersion, milliliters, timestampIso})`
///                           -> `{ saved: boolean, status: ok|denied|notDetermined }`
///   - `deleteWater({syncIdentifier})` -> `{ deleted: boolean }`
///   - `sleepHeartRate({date})` -> `{ status: ok|empty|denied|unavailable, windowStartIso?,
///                                 windowEndIso?, samples: [{t, bpm}], restingBpm? }`
///   - `bloodGlucoseSamples({startIso, endIso})` -> `{ status: ok|empty|denied|unavailable,
///                                 samples: [{t, mgDl, mealTime?, userEntered?, source?}] }`
///   - `bloodGlucoseDaily({days})` -> `{ status, days: [{date, avgMgDl, minMgDl, maxMgDl}] }`
///   - `heartRateStatus()` -> { needsRequest: boolean }
///   - `requestHeartRateAccess()` -> void
///   - `latestRestingHeartRate()` -> { restingBpm?: number }
///   - `startHeartRate()`    -> void; live events follow (see below)
///   - `startWatchHeartRate()` -> void; starts the paired Watch companion
///   - `stopHeartRate()`     -> void
///
/// Events, emitted only while `startHeartRate()` is active:
///   - `heartRate`     `{ t: unix milliseconds, bpm: number }`
///   - `heartRateError` `{ message: string }`
///
/// Blood glucose is READ ONLY, read when a screen opens, and never cached,
/// logged or sent anywhere: it stays on the device (owner decision 2026-12-08,
/// the AI coach is blind to glucose). Readings are never interpolated.
///
/// Rules this file keeps, on purpose:
///   * READ + OPTIONAL MEAL AND WATER WRITE. Read access covers active energy,
///     resting (basal) energy, and workouts. Write access covers only the four
///     dietary quantity types (`dietaryEnergyConsumed`, `dietaryProtein`,
///     `dietaryCarbohydrates`, `dietaryFatTotal`) used inside
///     `HKCorrelation(.food)` meals when the person enables meal syncing, plus
///     `dietaryWater` when the person enables water syncing.
///   * A COMPLETED AUTHORIZATION REQUEST IS NOT PROOF OF ACCESS. HealthKit
///     never discloses a read denial, so the request resolving only means the
///     sheet finished. The first real read decides what the person sees.
///   * NO READABLE SAMPLES -> `null`; A MEASURED ZERO -> `0`. These are two
///     different states and the plugin keeps them apart.
///   * UNKNOWN MEAL NUTRIENTS ARE OMITTED, NEVER WRITTEN AS `0`.
///   * NOTHING IS CACHED AND NOTHING IS LOGGED.
@objc(MikeHealthPlugin)
public final class MikeHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeHealthPlugin"
    public let jsName = "MikeHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activeEnergy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restingEnergy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "workoutSummary", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recentWorkouts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bodyWeightHistory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "latestHeight", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sleepDuration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sleepStages", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sleepHeartRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bloodGlucoseSamples", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bloodGlucoseDaily", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveFoodEntry", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteFoodEntry", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestWaterAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveWater", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteWater", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "heartRateStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestHeartRateAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "latestRestingHeartRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startHeartRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startWatchHeartRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopHeartRate", returnType: CAPPluginReturnPromise)
    ]

    /// The HealthKit types this app reads or optionally writes.
    private static let energyTypeIdentifier = HKQuantityTypeIdentifier.activeEnergyBurned
    private static let restingEnergyTypeIdentifier = HKQuantityTypeIdentifier.basalEnergyBurned
    private static let energyUnit = HKUnit.kilocalorie()

    private struct DietaryNutrientSpec {
        let paramKey: String
        let identifier: HKQuantityTypeIdentifier
        let unit: HKUnit
        let syncSuffix: String
    }

    private static let dietaryNutrientSpecs: [DietaryNutrientSpec] = [
        DietaryNutrientSpec(
            paramKey: "kilocalories",
            identifier: .dietaryEnergyConsumed,
            unit: .kilocalorie(),
            syncSuffix: "energy"
        ),
        DietaryNutrientSpec(
            paramKey: "proteinGrams",
            identifier: .dietaryProtein,
            unit: .gram(),
            syncSuffix: "protein"
        ),
        DietaryNutrientSpec(
            paramKey: "carbsGrams",
            identifier: .dietaryCarbohydrates,
            unit: .gram(),
            syncSuffix: "carbs"
        ),
        DietaryNutrientSpec(
            paramKey: "fatGrams",
            identifier: .dietaryFatTotal,
            unit: .gram(),
            syncSuffix: "fat"
        )
    ]

    private let healthStore = HKHealthStore()

    /// Only the main queue touches the live query.
    private lazy var watchHeartRate = WatchHeartRate(store: healthStore)
    private var liveHeartRateQuery: HKAnchoredObjectQuery?

    // MARK: - Methods

    @objc func availability(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    @objc func requestAccess(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        guard
            let activeEnergyType = HKQuantityType.quantityType(forIdentifier: MikeHealthPlugin.energyTypeIdentifier),
            let restingEnergyType = HKQuantityType.quantityType(forIdentifier: MikeHealthPlugin.restingEnergyTypeIdentifier)
        else {
            call.reject("Energy types are not available.", "UNAVAILABLE")
            return
        }

        let dietaryShareTypes: [HKQuantityType] = MikeHealthPlugin.dietaryNutrientSpecs.compactMap {
            HKQuantityType.quantityType(forIdentifier: $0.identifier)
        }
        guard dietaryShareTypes.count == MikeHealthPlugin.dietaryNutrientSpecs.count else {
            call.reject("Dietary nutrition types are not available.", "UNAVAILABLE")
            return
        }

        let workoutType = HKObjectType.workoutType()
        var typesToShare = Set<HKSampleType>(dietaryShareTypes)
        // Water rides on the same sheet, so a newly connecting person sees
        // it once next to the meal nutrients.
        if let waterType = HKQuantityType.quantityType(forIdentifier: .dietaryWater) {
            typesToShare.insert(waterType)
        }
        var readSet: Set<HKObjectType> = [activeEnergyType, restingEnergyType, workoutType]
        if let bodyMassType = HKQuantityType.quantityType(forIdentifier: .bodyMass) {
            readSet.insert(bodyMassType)
        }
        if let heightType = HKQuantityType.quantityType(forIdentifier: .height) {
            readSet.insert(heightType)
        }
        if let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            readSet.insert(sleepType)
        }
        // Heart rate (+ resting heart rate) for the Sleep page's overlay.
        // Apple shows one sheet row per type the app has not asked for yet,
        // so a person who connected before this build sees only the new rows.
        if let heartRateType = HKQuantityType.quantityType(forIdentifier: .heartRate) {
            readSet.insert(heartRateType)
        }
        if let restingHeartRateType = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) {
            readSet.insert(restingHeartRateType)
        }
        // Blood glucose (read only) for the Charts page's Glucose card. As with
        // heart rate, a person who connected earlier sees only this new row.
        if let glucoseType = HKQuantityType.quantityType(forIdentifier: .bloodGlucose) {
            readSet.insert(glucoseType)
        }
        let typesToRead = readSet

        healthStore.requestAuthorization(toShare: typesToShare, read: typesToRead) { _, error in
            if let error = error {
                call.reject("Apple Health could not complete the authorization request.", "AUTHORIZATION_FAILED", error)
                return
            }
            call.resolve()
        }
    }

    @objc func activeEnergy(_ call: CAPPluginCall) {
        readCumulativeDayEnergy(call, identifier: MikeHealthPlugin.energyTypeIdentifier)
    }

    @objc func restingEnergy(_ call: CAPPluginCall) {
        readCumulativeDayEnergy(call, identifier: MikeHealthPlugin.restingEnergyTypeIdentifier)
    }

    private func readCumulativeDayEnergy(_ call: CAPPluginCall, identifier: HKQuantityTypeIdentifier) {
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
        guard let energyType = HKQuantityType.quantityType(forIdentifier: identifier) else {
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

    // Finished sessions from any writer. No new authorizations, writes or raw HR samples.
    @objc func recentWorkouts(_ call: CAPPluginCall) {
        let now = Date()
        guard HKHealthStore.isHealthDataAvailable(),
              let start = Calendar.current.date(byAdding: .day, value: -30, to: now) else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        let includeEnergy = call.getBool("includeEnergy") ?? false
        let window = HKQuery.predicateForSamples(withStart: start, end: now, options: [.strictStartDate, .strictEndDate])
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
        let query = HKSampleQuery(sampleType: HKObjectType.workoutType(), predicate: window,
                                  limit: 100, sortDescriptors: [sort]) { _, samples, error in
            guard error == nil else {
                call.reject("Could not read workouts.", "READ_FAILED")
                return
            }
            let workouts = (samples as? [HKWorkout] ?? []).filter { $0.duration > 0 }
            // Resolve missing statistics in sequence to bound HealthKit query concurrency.
            var rows: [[String: Any]] = []
            func next(_ index: Int) {
                guard index < workouts.count else {
                    call.resolve(["workouts": rows])
                    return
                }
                let workout = workouts[index]
                var row: [String: Any] = [
                    "id": workout.uuid.uuidString, "source": workout.sourceRevision.source.name,
                    "type": Self.activityName(workout.workoutActivityType),
                    "start": Self.isoString(workout.startDate), "end": Self.isoString(workout.endDate),
                    "seconds": workout.duration
                ]
                self.workoutMetric(workout, .heartRate) { bpm in
                    row["averageBpm"] = bpm
                    guard includeEnergy else {
                        rows.append(row)
                        next(index + 1)
                        return
                    }
                    self.workoutMetric(workout, .activeEnergyBurned) { kcal in
                        row["activeKcal"] = kcal
                        rows.append(row)
                        next(index + 1)
                    }
                }
            }
            next(0)
        }
        healthStore.execute(query)
    }

    // Some trackers write quantities separately. Only fall back to samples from
    // this workout's writer inside its interval, never a different wearable.
    private func workoutMetric(_ workout: HKWorkout, _ identifier: HKQuantityTypeIdentifier,
                               completion: @escaping (Double?) -> Void) {
        guard let type = HKQuantityType.quantityType(forIdentifier: identifier) else {
            completion(nil)
            return
        }
        let heart = identifier == .heartRate
        func value(_ stats: HKStatistics?) -> Double? {
            if heart { return stats?.averageQuantity()?.doubleValue(for: HKUnit.count().unitDivided(by: .minute())) }
            return stats?.sumQuantity()?.doubleValue(for: Self.energyUnit)
        }
        if #available(iOS 16.0, *), let measured = value(workout.statistics(for: type)) {
            completion(measured)
            return
        }
        if !heart, let energy = workout.totalEnergyBurned {
            completion(energy.doubleValue(for: Self.energyUnit))
            return
        }
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForObjects(from: workout.sourceRevision.source),
            HKQuery.predicateForSamples(withStart: workout.startDate, end: workout.endDate,
                                        options: [.strictStartDate, .strictEndDate])
        ])
        let query = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: predicate,
                                      options: heart ? .discreteAverage : .cumulativeSum) { _, stats, _ in
            completion(value(stats))
        }
        healthStore.execute(query)
    }

    private static func activityName(_ activity: HKWorkoutActivityType) -> String {
        switch activity {
        case .traditionalStrengthTraining: return "Strength training"
        case .functionalStrengthTraining: return "Functional strength"
        case .highIntensityIntervalTraining: return "HIIT"
        case .crossTraining: return "Cross training"
        case .coreTraining: return "Core training"
        case .running: return "Run"
        case .walking: return "Walk"
        case .cycling: return "Cycling"
        case .swimming: return "Swim"
        case .hiking: return "Hike"
        case .rowing: return "Rowing"
        case .elliptical: return "Elliptical"
        case .stairClimbing, .stairs: return "Stairs"
        case .yoga: return "Yoga"
        case .pilates: return "Pilates"
        case .flexibility: return "Stretching"
        case .dance, .cardioDance, .socialDance: return "Dance"
        case .boxing: return "Boxing"
        case .martialArts: return "Martial arts"
        case .tennis: return "Tennis"
        case .pickleball: return "Pickleball"
        case .basketball: return "Basketball"
        case .soccer: return "Soccer"
        case .golf: return "Golf"
        case .climbing: return "Climbing"
        case .snowboarding: return "Snowboarding"
        case .downhillSkiing, .crossCountrySkiing: return "Skiing"
        case .mixedCardio: return "Mixed cardio"
        case .cooldown: return "Cooldown"
        default: return "Workout"
        }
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

    @objc func bodyWeightHistory(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["samples": []])
            return
        }
        guard let bodyMassType = HKQuantityType.quantityType(forIdentifier: .bodyMass) else {
            call.resolve(["samples": []])
            return
        }
        let rawDays = call.getInt("days") ?? 30
        let days = min(max(rawDays, 1), 90)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let now = Date()
        guard let shifted = calendar.date(byAdding: .day, value: -(days - 1), to: now) else {
            call.resolve(["samples": []])
            return
        }
        let start = calendar.startOfDay(for: shifted)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: now, options: .strictStartDate)
        let query = HKSampleQuery(
            sampleType: bodyMassType,
            predicate: predicate,
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)]
        ) { _, samples, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain && failure.code == HKError.Code.errorNoData.rawValue {
                    call.resolve(["samples": []])
                    return
                }
                call.reject("Apple Health could not read body weight.", "READ_FAILED", error)
                return
            }
            let unit = HKUnit.gramUnit(with: .kilo)
            var seenDates = Set<String>()
            var result: [[String: Any]] = []
            for sample in (samples as? [HKQuantitySample]) ?? [] {
                let dateKey = MikeHealthPlugin.localDayKey(for: sample.endDate)
                if seenDates.contains(dateKey) { continue }
                seenDates.insert(dateKey)
                let kg = sample.quantity.doubleValue(for: unit)
                if !kg.isFinite || kg <= 0 { continue }
                result.append([
                    "date": dateKey,
                    "kg": kg,
                    "recordedAtIso": MikeHealthPlugin.isoString(sample.endDate)
                ])
            }
            call.resolve(["samples": result])
        }
        healthStore.execute(query)
    }

    /// The most recent height sample, in centimetres. Resolves `{ cm: null }` when there is none.
    @objc func latestHeight(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable(),
              let heightType = HKQuantityType.quantityType(forIdentifier: .height) else {
            call.resolve(["cm": NSNull()])
            return
        }
        let query = HKSampleQuery(
            sampleType: heightType,
            predicate: nil,
            limit: 1,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)]
        ) { _, samples, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain && failure.code == HKError.Code.errorNoData.rawValue {
                    call.resolve(["cm": NSNull()])
                    return
                }
                call.reject("Apple Health could not read height.", "READ_FAILED", error)
                return
            }
            guard let sample = (samples as? [HKQuantitySample])?.first else {
                call.resolve(["cm": NSNull()])
                return
            }
            let cm = sample.quantity.doubleValue(for: HKUnit.meterUnit(with: .centi))
            if !cm.isFinite || cm <= 0 {
                call.resolve(["cm": NSNull()])
                return
            }
            call.resolve(["cm": cm, "recordedAtIso": MikeHealthPlugin.isoString(sample.endDate)])
        }
        healthStore.execute(query)
    }

    @objc func sleepDuration(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["minutes": NSNull()])
            return
        }
        guard let dateKey = call.getString("date"),
              let day = MikeHealthPlugin.localDay(from: dateKey)
        else {
            call.reject("A real local day (YYYY-MM-DD) is required.", "INVALID_DATE")
            return
        }
        guard let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else {
            call.resolve(["minutes": NSNull()])
            return
        }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard
            let windowStart = calendar.date(byAdding: .hour, value: -6, to: day.start),
            let windowEnd = calendar.date(byAdding: .hour, value: 14, to: day.start)
        else {
            call.resolve(["minutes": NSNull()])
            return
        }

        let predicate = HKQuery.predicateForSamples(withStart: windowStart, end: windowEnd, options: [])
        let query = HKSampleQuery(
            sampleType: sleepType,
            predicate: predicate,
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
        ) { _, samples, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain && failure.code == HKError.Code.errorNoData.rawValue {
                    call.resolve(["minutes": NSNull()])
                    return
                }
                call.reject("Apple Health could not read sleep duration.", "READ_FAILED", error)
                return
            }

            var intervals: [(Date, Date)] = []
            for sample in (samples as? [HKCategorySample]) ?? [] {
                if !MikeHealthPlugin.isAsleepCategoryValue(sample.value) { continue }
                let clippedStart = max(sample.startDate, windowStart)
                let clippedEnd = min(sample.endDate, windowEnd)
                if clippedEnd > clippedStart {
                    intervals.append((clippedStart, clippedEnd))
                }
            }

            if intervals.isEmpty {
                call.resolve(["minutes": NSNull()])
                return
            }

            intervals.sort { $0.0 < $1.0 }
            var mergedStart = intervals[0].0
            var mergedEnd = intervals[0].1
            var totalSeconds = 0.0
            for idx in 1..<intervals.count {
                let next = intervals[idx]
                if next.0 <= mergedEnd {
                    if next.1 > mergedEnd { mergedEnd = next.1 }
                } else {
                    totalSeconds += mergedEnd.timeIntervalSince(mergedStart)
                    mergedStart = next.0
                    mergedEnd = next.1
                }
            }
            totalSeconds += mergedEnd.timeIntervalSince(mergedStart)
            let totalMinutes = Int((totalSeconds / 60.0).rounded())
            call.resolve(["minutes": totalMinutes > 0 ? totalMinutes : NSNull()])
        }
        healthStore.execute(query)
    }

    /// Sleep stages for the night that ends on `date`: the raw HealthKit
    /// `sleepAnalysis` category samples (Awake, REM, Core, Deep and the
    /// unstaged "asleep" value), clipped to the same window `sleepDuration`
    /// uses (18:00 the evening before to 14:00 on `date`, local time).
    ///
    /// Samples are returned as they are: overlapping samples from two
    /// sources (Apple Watch + iPhone) are NOT merged here. The web side
    /// resolves overlaps so the stage totals and the legacy asleep total
    /// come from one rule. "In bed" samples are not sleep: they come back on
    /// their own in `inBed`, clipped the same way, for the sleep score.
    /// No samples -> `status: "no_data"` with an empty list; the plugin
    /// never invents a stage.
    @objc func sleepStages(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["status": "unavailable", "segments": []])
            return
        }
        guard let dateKey = call.getString("date"),
              let day = MikeHealthPlugin.localDay(from: dateKey)
        else {
            call.reject("A real local day (YYYY-MM-DD) is required.", "INVALID_DATE")
            return
        }
        guard let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else {
            call.resolve(["status": "unavailable", "segments": []])
            return
        }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard
            let windowStart = calendar.date(byAdding: .hour, value: -6, to: day.start),
            let windowEnd = calendar.date(byAdding: .hour, value: 14, to: day.start)
        else {
            call.resolve(["status": "no_data", "segments": []])
            return
        }

        let predicate = HKQuery.predicateForSamples(withStart: windowStart, end: windowEnd, options: [])
        let query = HKSampleQuery(
            sampleType: sleepType,
            predicate: predicate,
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
        ) { _, samples, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain && failure.code == HKError.Code.errorNoData.rawValue {
                    call.resolve(["status": "no_data", "segments": []])
                    return
                }
                call.reject("Apple Health could not read sleep stages.", "READ_FAILED", error)
                return
            }

            var segments: [[String: Any]] = []
            var inBed: [[String: Any]] = []
            for sample in (samples as? [HKCategorySample]) ?? [] {
                let clippedStart = max(sample.startDate, windowStart)
                let clippedEnd = min(sample.endDate, windowEnd)
                if sample.value == HKCategoryValueSleepAnalysis.inBed.rawValue {
                    if clippedEnd > clippedStart {
                        inBed.append([
                            "startIso": MikeHealthPlugin.isoString(clippedStart),
                            "endIso": MikeHealthPlugin.isoString(clippedEnd)
                        ])
                    }
                    continue
                }
                guard let stage = MikeHealthPlugin.sleepStageName(sample.value) else { continue }
                if clippedEnd > clippedStart {
                    segments.append([
                        "stage": stage,
                        "startIso": MikeHealthPlugin.isoString(clippedStart),
                        "endIso": MikeHealthPlugin.isoString(clippedEnd)
                    ])
                }
            }

            call.resolve([
                "status": segments.isEmpty ? "no_data" : "ready",
                "windowStartIso": MikeHealthPlugin.isoString(windowStart),
                "windowEndIso": MikeHealthPlugin.isoString(windowEnd),
                "segments": segments,
                "inBed": inBed
            ])
        }
        healthStore.execute(query)
    }

    /// Heart rate across the same window `sleepStages` reads (18:00 the
    /// evening before `date` to 14:00 on `date`, local time), so the web side
    /// can lay the bpm line over the hypnogram.
    ///
    /// Returns every `heartRate` sample whose start falls in the window,
    /// oldest first, as `{ t: ISO, bpm }`. Nothing is averaged, bucketed or
    /// interpolated here: gaps stay gaps. The web side clips to the actual
    /// asleep span. `restingBpm` is the latest `restingHeartRate` sample in
    /// the window and is omitted when there is none.
    ///
    /// Status: `ok` (samples), `empty` (readable, none), `denied`
    /// (HealthKit refused the query), `unavailable` (no HealthKit / type).
    /// HealthKit hides read denials by returning an empty result, so an empty
    /// night can also mean "not allowed"; the web copy must not claim either.
    @objc func sleepHeartRate(_ call: CAPPluginCall) {
        let unavailable: [String: Any] = ["status": "unavailable", "samples": []]
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(unavailable)
            return
        }
        guard let dateKey = call.getString("date"),
              let day = MikeHealthPlugin.localDay(from: dateKey)
        else {
            call.reject("A real local day (YYYY-MM-DD) is required.", "INVALID_DATE")
            return
        }
        guard let heartRateType = HKQuantityType.quantityType(forIdentifier: .heartRate) else {
            call.resolve(unavailable)
            return
        }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard
            let windowStart = calendar.date(byAdding: .hour, value: -6, to: day.start),
            let windowEnd = calendar.date(byAdding: .hour, value: 14, to: day.start)
        else {
            call.resolve(["status": "empty", "samples": []])
            return
        }

        let bpmUnit = HKUnit.count().unitDivided(by: HKUnit.minute())
        let predicate = HKQuery.predicateForSamples(withStart: windowStart, end: windowEnd, options: .strictStartDate)
        let query = HKSampleQuery(
            sampleType: heartRateType,
            predicate: predicate,
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
        ) { [weak self] _, samples, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain {
                    if failure.code == HKError.Code.errorNoData.rawValue {
                        call.resolve(["status": "empty", "samples": []])
                        return
                    }
                    if failure.code == HKError.Code.errorAuthorizationDenied.rawValue {
                        call.resolve(["status": "denied", "samples": []])
                        return
                    }
                }
                call.reject("Apple Health could not read heart rate.", "READ_FAILED", error)
                return
            }

            var points: [[String: Any]] = []
            for sample in (samples as? [HKQuantitySample]) ?? [] {
                let bpm = sample.quantity.doubleValue(for: bpmUnit)
                guard bpm.isFinite, bpm > 0 else { continue }
                points.append([
                    "t": MikeHealthPlugin.isoString(sample.startDate),
                    "bpm": bpm
                ])
            }

            var payload: [String: Any] = [
                "status": points.isEmpty ? "empty" : "ok",
                "windowStartIso": MikeHealthPlugin.isoString(windowStart),
                "windowEndIso": MikeHealthPlugin.isoString(windowEnd),
                "samples": points
            ]

            // Resting heart rate is optional: any failure just omits it.
            guard
                let self = self,
                let restingType = HKQuantityType.quantityType(forIdentifier: .restingHeartRate)
            else {
                call.resolve(payload)
                return
            }
            let restingQuery = HKSampleQuery(
                sampleType: restingType,
                predicate: HKQuery.predicateForSamples(withStart: windowStart, end: windowEnd, options: .strictStartDate),
                limit: 1,
                sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)]
            ) { _, restingSamples, _ in
                if let latest = (restingSamples as? [HKQuantitySample])?.first {
                    let resting = latest.quantity.doubleValue(for: bpmUnit)
                    if resting.isFinite, resting > 0 { payload["restingBpm"] = resting }
                }
                call.resolve(payload)
            }
            self.healthStore.execute(restingQuery)
        }
        healthStore.execute(query)
    }

    // MARK: - Blood glucose (read only)

    private static let glucoseUnit = HKUnit(from: "mg/dL")
    /// Widest window one samples read may cover (a CGM writes ~288 a day).
    private static let glucoseMaxWindowDays: Double = 15
    private static let glucoseMaxSamples = 6000

    /// Raw blood-glucose samples between `startIso` and `endIso`, oldest first.
    /// Status words match `sleepHeartRate`: HealthKit hides read denials by
    /// returning nothing, so `empty` can also mean "not allowed".
    @objc func bloodGlucoseSamples(_ call: CAPPluginCall) {
        let unavailable: [String: Any] = ["status": "unavailable", "samples": []]
        guard HKHealthStore.isHealthDataAvailable(),
              let glucoseType = HKQuantityType.quantityType(forIdentifier: .bloodGlucose)
        else {
            call.resolve(unavailable)
            return
        }
        guard let startText = call.getString("startIso"),
              let endText = call.getString("endIso"),
              let start = MikeHealthPlugin.parseIsoDate(startText),
              let end = MikeHealthPlugin.parseIsoDate(endText),
              end > start
        else {
            call.reject("A start and end ISO instant are required.", "INVALID_RANGE")
            return
        }
        let clampedStart = max(start, end.addingTimeInterval(-MikeHealthPlugin.glucoseMaxWindowDays * 86_400))
        let predicate = HKQuery.predicateForSamples(withStart: clampedStart, end: end, options: .strictStartDate)
        let query = HKSampleQuery(
            sampleType: glucoseType,
            predicate: predicate,
            limit: MikeHealthPlugin.glucoseMaxSamples,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
        ) { _, samples, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain {
                    if failure.code == HKError.Code.errorNoData.rawValue {
                        call.resolve(["status": "empty", "samples": []])
                        return
                    }
                    if failure.code == HKError.Code.errorAuthorizationDenied.rawValue {
                        call.resolve(["status": "denied", "samples": []])
                        return
                    }
                }
                call.reject("Apple Health could not read blood glucose.", "READ_FAILED", error)
                return
            }
            var points: [[String: Any]] = []
            for sample in (samples as? [HKQuantitySample]) ?? [] {
                let mgDl = sample.quantity.doubleValue(for: MikeHealthPlugin.glucoseUnit)
                guard mgDl.isFinite, mgDl > 0 else { continue }
                var point: [String: Any] = [
                    "t": MikeHealthPlugin.isoString(sample.startDate),
                    "mgDl": mgDl
                ]
                if let raw = sample.metadata?[HKMetadataKeyBloodGlucoseMealTime] as? NSNumber,
                   let mealTime = HKBloodGlucoseMealTime(rawValue: raw.intValue) {
                    switch mealTime {
                    case .preprandial: point["mealTime"] = "before"
                    case .postprandial: point["mealTime"] = "after"
                    @unknown default: break
                    }
                }
                if let entered = sample.metadata?[HKMetadataKeyWasUserEntered] as? NSNumber {
                    point["userEntered"] = entered.boolValue
                }
                let source = sample.sourceRevision.source.name
                if !source.isEmpty { point["source"] = source }
                points.append(point)
            }
            call.resolve(["status": points.isEmpty ? "empty" : "ok", "samples": points])
        }
        healthStore.execute(query)
    }

    /// Daily average, lowest and highest glucose for the last `days` local days
    /// (today included). Days without readings are left out, never zero.
    @objc func bloodGlucoseDaily(_ call: CAPPluginCall) {
        let unavailable: [String: Any] = ["status": "unavailable", "days": []]
        guard HKHealthStore.isHealthDataAvailable(),
              let glucoseType = HKQuantityType.quantityType(forIdentifier: .bloodGlucose)
        else {
            call.resolve(unavailable)
            return
        }
        let days = min(max(call.getInt("days") ?? 90, 1), 365)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let now = Date()
        let todayStart = calendar.startOfDay(for: now)
        guard let start = calendar.date(byAdding: .day, value: -(days - 1), to: todayStart) else {
            call.resolve(["status": "empty", "days": []])
            return
        }
        let query = HKStatisticsCollectionQuery(
            quantityType: glucoseType,
            quantitySamplePredicate: HKQuery.predicateForSamples(withStart: start, end: now, options: .strictStartDate),
            options: [.discreteAverage, .discreteMin, .discreteMax],
            anchorDate: todayStart,
            intervalComponents: DateComponents(day: 1)
        )
        query.initialResultsHandler = { _, collection, error in
            if let error = error {
                let failure = error as NSError
                if failure.domain == HKErrorDomain {
                    if failure.code == HKError.Code.errorNoData.rawValue {
                        call.resolve(["status": "empty", "days": []])
                        return
                    }
                    if failure.code == HKError.Code.errorAuthorizationDenied.rawValue {
                        call.resolve(["status": "denied", "days": []])
                        return
                    }
                }
                call.reject("Apple Health could not read blood glucose.", "READ_FAILED", error)
                return
            }
            var out: [[String: Any]] = []
            collection?.enumerateStatistics(from: start, to: now) { statistics, _ in
                guard let avg = statistics.averageQuantity()?.doubleValue(for: MikeHealthPlugin.glucoseUnit),
                      avg.isFinite, avg > 0
                else { return }
                var day: [String: Any] = [
                    "date": MikeHealthPlugin.localDayKey(for: statistics.startDate),
                    "avgMgDl": avg
                ]
                if let lo = statistics.minimumQuantity()?.doubleValue(for: MikeHealthPlugin.glucoseUnit), lo.isFinite, lo > 0 {
                    day["minMgDl"] = lo
                }
                if let hi = statistics.maximumQuantity()?.doubleValue(for: MikeHealthPlugin.glucoseUnit), hi.isFinite, hi > 0 {
                    day["maxMgDl"] = hi
                }
                out.append(day)
            }
            call.resolve(["status": out.isEmpty ? "empty" : "ok", "days": out])
        }
        healthStore.execute(query)
    }

    // MARK: - Live heart rate

    private var heartRateTypes: Set<HKObjectType>? {
        guard HKHealthStore.isHealthDataAvailable(),
              let rate = HKQuantityType.quantityType(forIdentifier: .heartRate),
              let rest = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) else { return nil }
        return [rate, rest]
    }

    @objc func heartRateStatus(_ call: CAPPluginCall) {
        guard let types = heartRateTypes else {
            call.reject("Heart rate is unavailable.", "UNAVAILABLE")
            return
        }
        healthStore.getRequestStatusForAuthorization(toShare: [], read: types) { status, _ in
            call.resolve(["needsRequest": status != .unnecessary])
        }
    }

    /// Only the explicit connection button may ask for access. HealthKit
    /// doesn't expose read authorization, so success still means waiting.
    @objc func requestHeartRateAccess(_ call: CAPPluginCall) {
        guard let types = heartRateTypes else {
            call.reject("Heart rate is unavailable.", "UNAVAILABLE")
            return
        }
        healthStore.requestAuthorization(toShare: [], read: types) { success, _ in
            if success { call.resolve() }
            else { call.reject("Could not request heart rate access.", "AUTHORIZATION_FAILED") }
        }
    }

    @objc func latestRestingHeartRate(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable(),
              let type = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) else {
            call.resolve([:])
            return
        }
        let recent = HKQuery.predicateForSamples(withStart: Date(timeIntervalSinceNow: -7 * 86400), end: Date())
        let newest = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
        let query = HKSampleQuery(sampleType: type, predicate: recent, limit: 1, sortDescriptors: [newest]) { _, samples, _ in
            guard let sample = samples?.first as? HKQuantitySample else { call.resolve([:]); return }
            let bpm = sample.quantity.doubleValue(for: HKUnit.count().unitDivided(by: .minute()))
            call.resolve(["restingBpm": bpm])
        }
        healthStore.execute(query)
    }

    @objc func startHeartRate(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable(),
              let type = HKQuantityType.quantityType(forIdentifier: .heartRate) else {
            call.reject("Heart rate is unavailable.", "UNAVAILABLE")
            return
        }
        DispatchQueue.main.async { [self] in
            self.stopLiveHeartRateQuery()
            let predicate = HKQuery.predicateForSamples(withStart: Date(), end: nil, options: .strictStartDate)
            let receive: @Sendable (HKAnchoredObjectQuery, [HKSample]?, [HKDeletedObject]?, HKQueryAnchor?, Error?) -> Void = {
                [weak self] query, samples, _, _, error in
                DispatchQueue.main.async {
                    // A callback already queued when the workout ended must
                    // never reach the next workout's listeners.
                    guard let self, self.liveHeartRateQuery === query else { return }
                    if error != nil {
                        self.notifyListeners("heartRateError", data: ["message": "Could not read live heart rate."])
                        return
                    }
                    let unit = HKUnit.count().unitDivided(by: .minute())
                    let readings = (samples as? [HKQuantitySample]) ?? []
                    for sample in readings.sorted(by: { $0.startDate < $1.startDate }) {
                        let bpm = sample.quantity.doubleValue(for: unit)
                        guard bpm.isFinite, (30...220).contains(bpm),
                              sample.metadata?[HKMetadataKeyWasUserEntered] as? Bool != true else { continue }
                        let t = (sample.startDate.timeIntervalSince1970 * 1000).rounded()
                        self.notifyListeners("heartRate", data: ["t": t, "bpm": bpm])
                    }
                }
            }
            let query = HKAnchoredObjectQuery(type: type, predicate: predicate, anchor: nil,
                                              limit: HKObjectQueryNoLimit, resultsHandler: receive)
            query.updateHandler = receive
            self.liveHeartRateQuery = query
            self.healthStore.execute(query)
            call.resolve()
        }
    }

    @objc func startWatchHeartRate(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            stopLiveHeartRateQuery()
            watchHeartRate.start(receive: { [weak self] t, bpm in
                self?.notifyListeners("heartRate", data: ["t": t, "bpm": bpm])
            }, failed: { [weak self] in
                self?.notifyListeners("heartRateError", data: ["message": "Check Mike on Apple Watch."])
            })
            call.resolve()
        }
    }

    @objc func stopHeartRate(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopLiveHeartRateQuery()
            call.resolve()
        }
    }

    private func stopLiveHeartRateQuery() {
        watchHeartRate.stop()
        if let query = liveHeartRateQuery {
            healthStore.stop(query)
        }
        liveHeartRateQuery = nil
    }

    deinit {
        let watch = watchHeartRate
        DispatchQueue.main.async { watch.stop() }
        if let query = liveHeartRateQuery {
            healthStore.stop(query)
        }
    }

    @objc func saveFoodEntry(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        guard
            let syncIdentifier = call.getString("syncIdentifier"),
            !syncIdentifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            call.reject("A non-empty syncIdentifier is required.", "INVALID_ARGUMENT")
            return
        }
        guard let syncVersion = call.getInt("syncVersion"), syncVersion >= 1 else {
            call.reject("syncVersion must be an integer >= 1.", "INVALID_ARGUMENT")
            return
        }
        guard
            let rawFoodName = call.getString("foodName"),
            !rawFoodName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            call.reject("A non-empty foodName is required.", "INVALID_ARGUMENT")
            return
        }
        let foodName = rawFoodName.trimmingCharacters(in: .whitespacesAndNewlines)

        guard
            let timestampIso = call.getString("timestampIso"),
            let sampleDate = MikeHealthPlugin.parseIsoDate(timestampIso)
        else {
            call.reject("A valid ISO-8601 timestampIso is required.", "INVALID_ARGUMENT")
            return
        }
        guard let foodType = HKObjectType.correlationType(forIdentifier: .food) else {
            call.reject("Food correlation type is not available.", "UNAVAILABLE")
            return
        }

        var samples = Set<HKSample>()
        var writtenNutrientSuffixes = Set<String>()
        for spec in MikeHealthPlugin.dietaryNutrientSpecs {
            guard
                let value = call.getDouble(spec.paramKey),
                value.isFinite,
                value >= 0,
                let quantityType = HKQuantityType.quantityType(forIdentifier: spec.identifier)
            else {
                continue
            }
            let sampleMetadata: [String: Any] = [
                HKMetadataKeyFoodType: foodName,
                HKMetadataKeySyncIdentifier: "\(syncIdentifier):\(spec.syncSuffix)",
                HKMetadataKeySyncVersion: NSNumber(value: syncVersion)
            ]
            let sample = HKQuantitySample(
                type: quantityType,
                quantity: HKQuantity(unit: spec.unit, doubleValue: value),
                start: sampleDate,
                end: sampleDate,
                metadata: sampleMetadata
            )
            samples.insert(sample)
            writtenNutrientSuffixes.insert(spec.syncSuffix)
        }

        // An entry with no supported, measured nutrients has nothing to
        // write. Keep any prior sync intact; absence is not a measured zero.
        if samples.isEmpty {
            call.resolve([
                "saved": false,
                "syncIdentifier": syncIdentifier,
                "syncVersion": syncVersion
            ])
            return
        }

        let authorizedSamples = Set(samples.filter {
            healthStore.authorizationStatus(for: $0.sampleType) == .sharingAuthorized
        })
        if !samples.isEmpty && authorizedSamples.isEmpty {
            // Do not delete a previously synced meal when access has since
            // been revoked. HealthKit deliberately hides read authorization,
            // but its share status is available for our own writes.
            call.resolve([
                "saved": false,
                "syncIdentifier": syncIdentifier,
                "syncVersion": syncVersion
            ])
            return
        }

        let correlationMetadata: [String: Any] = [
            HKMetadataKeyFoodType: foodName,
            HKMetadataKeySyncIdentifier: syncIdentifier,
            HKMetadataKeySyncVersion: NSNumber(value: syncVersion)
        ]
        let correlation = HKCorrelation(
            type: foodType,
            start: sampleDate,
            end: sampleDate,
            objects: authorizedSamples,
            metadata: correlationMetadata
        )
        self.healthStore.save(correlation) { success, saveError in
            if let saveError = saveError {
                call.reject("Apple Health could not save the meal.", "WRITE_FAILED", saveError)
                return
            }
            guard success else {
                call.reject("Apple Health could not save the meal.", "WRITE_FAILED")
                return
            }

            // HealthKit replaces objects carrying the same sync identifier
            // when the incoming sync version is newer. For nutrients omitted
            // from this successful replacement, remove only their exact
            // app-owned IDs; this cannot match any newly written nutrient.
            self.deleteOmittedFoodNutrients(
                syncIdentifier: syncIdentifier,
                syncVersion: syncVersion,
                writtenSuffixes: writtenNutrientSuffixes
            ) { cleanupError in
                if let cleanupError = cleanupError {
                    call.reject("Apple Health saved the meal but could not remove omitted nutrient samples.", "CLEANUP_FAILED", cleanupError)
                    return
                }
                call.resolve([
                    "saved": true,
                    "syncIdentifier": syncIdentifier,
                    "syncVersion": syncVersion
                ])
            }
        }
    }

    @objc func deleteFoodEntry(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        guard
            let syncIdentifier = call.getString("syncIdentifier"),
            !syncIdentifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            call.reject("A non-empty syncIdentifier is required.", "INVALID_ARGUMENT")
            return
        }

        deleteExistingFoodObjects(syncIdentifier: syncIdentifier) { deletedCount, deleteError in
            if let deleteError = deleteError {
                call.reject("Apple Health could not delete the meal.", "DELETE_FAILED", deleteError)
                return
            }
            call.resolve(["deleted": deletedCount > 0])
        }
    }

    // MARK: - Dietary water (optional write)

    /// Share access for dietary water only, so turning the water toggle on
    /// asks for exactly one new row on the sheet.
    @objc func requestWaterAccess(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        guard let waterType = HKQuantityType.quantityType(forIdentifier: .dietaryWater) else {
            call.reject("Water type is not available.", "UNAVAILABLE")
            return
        }
        healthStore.requestAuthorization(toShare: [waterType], read: []) { _, error in
            if let error = error {
                call.reject("Apple Health could not complete the authorization request.", "AUTHORIZATION_FAILED", error)
                return
            }
            call.resolve()
        }
    }

    /// One `dietaryWater` sample carrying this app's sync identifier, so a
    /// re-log with a higher sync version replaces it and an Undo can delete
    /// exactly this sample. Resolves `saved: false` with the share status
    /// when access is not granted; HealthKit hides read state, but share
    /// status for our own writes is readable.
    @objc func saveWater(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        guard
            let syncIdentifier = call.getString("syncIdentifier"),
            !syncIdentifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            call.reject("A non-empty syncIdentifier is required.", "INVALID_ARGUMENT")
            return
        }
        guard let syncVersion = call.getInt("syncVersion"), syncVersion >= 1 else {
            call.reject("syncVersion must be an integer >= 1.", "INVALID_ARGUMENT")
            return
        }
        guard
            let milliliters = call.getDouble("milliliters"),
            milliliters.isFinite,
            milliliters > 0,
            milliliters <= 3000
        else {
            call.reject("milliliters must be a finite number > 0 and <= 3000.", "INVALID_ARGUMENT")
            return
        }
        guard
            let timestampIso = call.getString("timestampIso"),
            let sampleDate = MikeHealthPlugin.parseIsoDate(timestampIso)
        else {
            call.reject("A valid ISO-8601 timestampIso is required.", "INVALID_ARGUMENT")
            return
        }
        guard let waterType = HKQuantityType.quantityType(forIdentifier: .dietaryWater) else {
            call.reject("Water type is not available.", "UNAVAILABLE")
            return
        }

        let shareStatus = healthStore.authorizationStatus(for: waterType)
        guard shareStatus == .sharingAuthorized else {
            call.resolve([
                "saved": false,
                "status": shareStatus == .sharingDenied ? "denied" : "notDetermined"
            ])
            return
        }

        let sample = HKQuantitySample(
            type: waterType,
            quantity: HKQuantity(unit: HKUnit.literUnit(with: .milli), doubleValue: milliliters),
            start: sampleDate,
            end: sampleDate,
            metadata: [
                HKMetadataKeySyncIdentifier: syncIdentifier,
                HKMetadataKeySyncVersion: NSNumber(value: syncVersion)
            ]
        )
        healthStore.save(sample) { success, saveError in
            if let saveError = saveError {
                call.reject("Apple Health could not save the water.", "WRITE_FAILED", saveError)
                return
            }
            guard success else {
                call.reject("Apple Health could not save the water.", "WRITE_FAILED")
                return
            }
            call.resolve(["saved": true, "status": "ok"])
        }
    }

    /// Deletes only this app's own sample carrying that exact sync identifier.
    @objc func deleteWater(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available.", "UNAVAILABLE")
            return
        }
        guard
            let syncIdentifier = call.getString("syncIdentifier"),
            !syncIdentifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            call.reject("A non-empty syncIdentifier is required.", "INVALID_ARGUMENT")
            return
        }
        guard let waterType = HKQuantityType.quantityType(forIdentifier: .dietaryWater) else {
            call.resolve(["deleted": false])
            return
        }
        let predicate = HKQuery.predicateForObjects(
            withMetadataKey: HKMetadataKeySyncIdentifier,
            operatorType: .equalTo,
            value: syncIdentifier
        )
        healthStore.deleteObjects(of: waterType, predicate: predicate) { _, deletedCount, error in
            if let error = error {
                let nsError = error as NSError
                if nsError.domain == HKErrorDomain && nsError.code == HKError.Code.errorNoData.rawValue {
                    call.resolve(["deleted": false])
                    return
                }
                call.reject("Apple Health could not delete the water.", "DELETE_FAILED", error)
                return
            }
            call.resolve(["deleted": deletedCount > 0])
        }
    }

    // MARK: - Helpers

    private func deleteExistingFoodObjects(
        syncIdentifier: String,
        completion: @escaping (Int, Error?) -> Void
    ) {
        let group = DispatchGroup()
        let syncQueue = DispatchQueue(label: "com.bootsphotography.mike.healthkit.food-delete")
        var totalDeleted = 0
        var firstError: Error?

        func isIgnoredDeleteError(_ error: Error, allowAuthErrors: Bool) -> Bool {
            let nsError = error as NSError
            guard nsError.domain == HKErrorDomain else { return false }
            if nsError.code == HKError.Code.errorNoData.rawValue {
                return true
            }
            if allowAuthErrors && (
                nsError.code == HKError.Code.errorAuthorizationNotDetermined.rawValue ||
                nsError.code == HKError.Code.errorAuthorizationDenied.rawValue
            ) {
                return true
            }
            return false
        }

        func handleDeleteResult(
            success: Bool,
            deletedCount: Int,
            error: Error?,
            allowAuthErrors: Bool
        ) {
            if let error = error {
                if !isIgnoredDeleteError(error, allowAuthErrors: allowAuthErrors) {
                    syncQueue.sync {
                        if firstError == nil {
                            firstError = error
                        }
                    }
                }
                return
            }
            if success {
                syncQueue.sync {
                    totalDeleted += deletedCount
                }
            }
        }

        if let foodType = HKObjectType.correlationType(forIdentifier: .food) {
            let correlationPredicate = HKQuery.predicateForObjects(
                withMetadataKey: HKMetadataKeySyncIdentifier,
                allowedValues: [syncIdentifier]
            )
            group.enter()
            healthStore.deleteObjects(of: foodType, predicate: correlationPredicate) { success, deletedCount, error in
                defer { group.leave() }
                handleDeleteResult(
                    success: success,
                    deletedCount: deletedCount,
                    error: error,
                    allowAuthErrors: true
                )
            }
        }

        for spec in MikeHealthPlugin.dietaryNutrientSpecs {
            guard
                let quantityType = HKQuantityType.quantityType(forIdentifier: spec.identifier),
                healthStore.authorizationStatus(for: quantityType) == .sharingAuthorized
            else {
                continue
            }
            let samplePredicate = HKQuery.predicateForObjects(
                withMetadataKey: HKMetadataKeySyncIdentifier,
                allowedValues: ["\(syncIdentifier):\(spec.syncSuffix)"]
            )
            group.enter()
            healthStore.deleteObjects(of: quantityType, predicate: samplePredicate) { success, deletedCount, error in
                defer { group.leave() }
                handleDeleteResult(
                    success: success,
                    deletedCount: deletedCount,
                    error: error,
                    allowAuthErrors: false
                )
            }
        }

        group.notify(queue: .main) {
            let (deleted, error): (Int, Error?) = syncQueue.sync {
                (totalDeleted, firstError)
            }
            completion(deleted, error)
        }
    }

    private func deleteOmittedFoodNutrients(
        syncIdentifier: String,
        syncVersion: Int,
        writtenSuffixes: Set<String>,
        completion: @escaping (Error?) -> Void
    ) {
        let omittedSpecs = MikeHealthPlugin.dietaryNutrientSpecs.filter {
            !writtenSuffixes.contains($0.syncSuffix)
        }
        guard !omittedSpecs.isEmpty else {
            completion(nil)
            return
        }

        let group = DispatchGroup()
        let syncQueue = DispatchQueue(label: "com.bootsphotography.mike.healthkit.food-omitted-cleanup")
        var firstError: Error?
        for spec in omittedSpecs {
            guard
                let quantityType = HKQuantityType.quantityType(forIdentifier: spec.identifier),
                healthStore.authorizationStatus(for: quantityType) == .sharingAuthorized
            else {
                continue
            }
            let identifierPredicate = HKQuery.predicateForObjects(
                withMetadataKey: HKMetadataKeySyncIdentifier,
                allowedValues: ["\(syncIdentifier):\(spec.syncSuffix)"]
            )
            let olderVersionPredicate = HKQuery.predicateForObjects(
                withMetadataKey: HKMetadataKeySyncVersion,
                operatorType: .lessThan,
                value: NSNumber(value: syncVersion)
            )
            let predicate = NSCompoundPredicate(
                andPredicateWithSubpredicates: [identifierPredicate, olderVersionPredicate]
            )
            group.enter()
            healthStore.deleteObjects(of: quantityType, predicate: predicate) { _, _, error in
                defer { group.leave() }
                guard let error = error else { return }
                let nsError = error as NSError
                if nsError.domain == HKErrorDomain && nsError.code == HKError.Code.errorNoData.rawValue {
                    return
                }
                syncQueue.sync {
                    if firstError == nil { firstError = error }
                }
            }
        }
        group.notify(queue: .main) {
            completion(syncQueue.sync { firstError })
        }
    }

    private static func parseIsoDate(_ value: String) -> Date? {
        let withFractional = ISO8601DateFormatter()
        withFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFractional.date(from: value) {
            return date
        }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        return standard.date(from: value)
    }

    /// One shared formatter: a night of heart rate is hundreds of samples, and building a formatter for each is slow.
    /// ISO8601DateFormatter is thread safe, and its options are never changed after this.
    private static let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static func isoString(_ date: Date) -> String {
        return isoFormatter.string(from: date)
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

    private static func localDayKey(for date: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 1970, c.month ?? 1, c.day ?? 1)
    }

    /// The stage name the web side understands for a `sleepAnalysis` value,
    /// or nil for a value that is not sleep ("in bed").
    private static func sleepStageName(_ value: Int) -> String? {
        if #available(iOS 16.0, *) {
            guard let cat = HKCategoryValueSleepAnalysis(rawValue: value) else { return nil }
            switch cat {
            case .awake: return "awake"
            case .asleepREM: return "rem"
            case .asleepCore: return "core"
            case .asleepDeep: return "deep"
            case .asleepUnspecified: return "unspecified"
            default: return nil
            }
        }
        // Before iOS 16 HealthKit has no stages: "asleep" is all there is.
        return value == HKCategoryValueSleepAnalysis.asleep.rawValue ? "unspecified" : nil
    }

    private static func isAsleepCategoryValue(_ value: Int) -> Bool {
        if #available(iOS 16.0, *) {
            guard let cat = HKCategoryValueSleepAnalysis(rawValue: value) else { return false }
            switch cat {
            case .asleepUnspecified, .asleepCore, .asleepDeep, .asleepREM:
                return true
            default:
                return false
            }
        } else {
            return value == HKCategoryValueSleepAnalysis.asleep.rawValue
        }
    }
}
