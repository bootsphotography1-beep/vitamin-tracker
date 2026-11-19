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
///
/// Rules this file keeps, on purpose:
///   * READ ONLY, ONE TYPE. The store is asked for read access to exactly
///     `HKQuantityTypeIdentifier.activeEnergyBurned` and for no write access
///     at all, so the app can never appear in the "Apps that can write" list.
///   * A COMPLETED AUTHORIZATION REQUEST IS NOT PROOF OF ACCESS. HealthKit
///     never discloses a read denial, so the request resolving only means the
///     sheet finished. The first real read decides what the person sees.
///   * NO READABLE SAMPLES -> `null`; A MEASURED ZERO -> `0`. These are two
///     different states and the plugin keeps them apart: an empty day and a
///     denied read are the same neutral "no data" state, while a real sample
///     that happens to be 0 kcal is a real measurement of 0.
///   * NOTHING IS CACHED AND NOTHING IS LOGGED. No sample, no total, no date
///     is written to disk, to `UserDefaults`, or to the log. Every read is a
///     fresh question to HealthKit.
@objc(MikeHealthPlugin)
public final class MikeHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeHealthPlugin"
    public let jsName = "MikeHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activeEnergy", returnType: CAPPluginReturnPromise)
    ]

    /// The single HealthKit type this app is allowed to read.
    private static let energyTypeIdentifier = HKQuantityTypeIdentifier.activeEnergyBurned
    /// Kilocalories — the unit the design asks for.
    private static let energyUnit = HKUnit.kilocalorie()

    private let healthStore = HKHealthStore()

    // MARK: - Methods

    /// Whether Apple Health can be offered on this device at all.
    ///
    /// This says nothing about whether a read would return samples: HealthKit
    /// does not disclose read denial, so "available" is about the platform,
    /// not about the person's choices.
    @objc func availability(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    /// Ask Apple Health for read access to active energy.
    ///
    /// Resolves when the authorization sheet finishes — which is NOT proof
    /// that access was granted. A denied or empty read shows up later as the
    /// neutral "no data" state, never as an invented number. Only a real
    /// failure (no HealthKit, no active-energy type, a HealthKit error) is
    /// rejected, so the screen can offer help and retry.
    @objc func requestAccess(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available on this device.", "UNAVAILABLE")
            return
        }
        guard let energyType = HKQuantityType.quantityType(forIdentifier: MikeHealthPlugin.energyTypeIdentifier) else {
            call.reject("Active energy is not available on this device.", "UNAVAILABLE")
            return
        }

        // Read access only. Nothing is ever shared back to HealthKit.
        healthStore.requestAuthorization(toShare: [], read: [energyType]) { _, error in
            if let error = error {
                call.reject("Apple Health could not complete the authorization request.", "AUTHORIZATION_FAILED", error)
                return
            }
            // Deliberately resolves even when the sheet was dismissed or the
            // read was declined: HealthKit does not reveal read denial, so
            // there is nothing honest to report beyond "the request finished".
            call.resolve()
        }
    }

    /// The active energy burned on one LOCAL day, in kilocalories.
    ///
    /// `date` must be a local-day key, `YYYY-MM-DD`. The window is the local
    /// day itself, from local midnight to the next local midnight, so a DST
    /// day is 23 or 25 hours long — never a fixed 24 hours.
    @objc func activeEnergy(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            // No platform -> no data. The neutral state, not an error.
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
            // An empty day and a declined read both produce no readable sum.
            guard let quantity = statistics?.sumQuantity() else {
                call.resolve(["kilocalories": NSNull()])
                return
            }
            // A sample that measures zero is a real measurement of zero.
            call.resolve(["kilocalories": quantity.doubleValue(for: MikeHealthPlugin.energyUnit)])
        }
        healthStore.execute(query)
    }

    // MARK: - Date handling

    /// Parse a strict `YYYY-MM-DD` local-day key.
    ///
    /// The key is validated in three steps so an impossible or ambiguous day
    /// can never reach HealthKit:
    ///   1. shape — exactly `YYYY-MM-DD`, digits only, no separators surprises;
    ///   2. calendar round trip — the resolved date must land back on the very
    ///      same year, month and day, so `2025-02-30` and `2025-13-01` fail;
    ///   3. local start of day — the returned date is the day's local midnight.
    ///
    /// The round trip is done on the DAY, not on the instant: a local day whose
    /// midnight does not exist (a DST gap at 00:00) still resolves to that day,
    /// and `startOfDay(for:)` returns the first instant that does exist.
    private static func localDay(from key: String) -> DateInterval? {
        let parts = key.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return nil }
        guard parts[0].count == 4, parts[1].count == 2, parts[2].count == 2 else { return nil }
        guard parts.allSatisfy({ $0.utf8.allSatisfy { (48...57).contains($0) } }) else { return nil }
        guard let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]) else { return nil }
        guard year > 0, (1...12).contains(month), (1...31).contains(day) else { return nil }

        // Diary keys use Gregorian dates even when the device uses a different calendar.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current

        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = day
        // Noon avoids a midnight that a DST gap may have removed; the day is
        // pinned by the round trip below and then normalized to local midnight.
        components.hour = 12

        guard let resolved = calendar.date(from: components) else { return nil }
        let roundTrip = calendar.dateComponents([.year, .month, .day], from: resolved)
        guard roundTrip.year == year, roundTrip.month == month, roundTrip.day == day else { return nil }

        return calendar.dateInterval(of: .day, for: resolved)
    }
}
