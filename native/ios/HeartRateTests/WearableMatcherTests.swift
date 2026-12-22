import Foundation

/// Plain-Swift checks for WearableScanMatcher (the unfiltered scan's acceptance
/// rules) and RetryBackoff (the reconnect/retry delays), so this also compiles
/// on Linux. Returns the number of failed checks, printing each failure.
func runWearableMatcherTests() -> Int {
    var failures = 0

    func check(_ name: String, _ condition: Bool) {
        if !condition {
            failures += 1
            print("FAIL: \(name)")
        }
    }

    // The heart rate service in any advertised list wins, case-insensitively.
    check("service uuid match", WearableScanMatcher.match(serviceUUIDs: ["180D"], name: nil) == .heartRate)
    check("service uuid lowercase", WearableScanMatcher.match(serviceUUIDs: ["180d"], name: "Random") == .heartRate)
    check("overflow/solicited list", WearableScanMatcher.match(serviceUUIDs: ["FEAA", "180D"], name: nil) == .heartRate)
    check("heart rate beats scale name", WearableScanMatcher.match(serviceUUIDs: ["180D"], name: "Aria Air") == .heartRate)

    // Known brands by name only, no 180D advertised.
    check("whoop name only", WearableScanMatcher.match(serviceUUIDs: [], name: "WHOOP 4.0") == .brandNameOnly)
    check("fitbit charge", WearableScanMatcher.match(serviceUUIDs: [], name: "Fitbit Charge 6") == .brandNameOnly)
    check("google fitbit air", WearableScanMatcher.match(serviceUUIDs: [], name: "Google Fitbit Air") == .brandNameOnly)
    check("mixed case brand", WearableScanMatcher.match(serviceUUIDs: ["FEAA"], name: "wHoOp") == .brandNameOnly)

    // Scales are checked before brands: "Fitbit Aria Air" contains both.
    check("aria scale", WearableScanMatcher.match(serviceUUIDs: [], name: "Aria Air") == .unsupportedScale)
    check("fitbit aria air is a scale", WearableScanMatcher.match(serviceUUIDs: [], name: "Fitbit Aria Air") == .unsupportedScale)

    check("maria is not a scale", WearableScanMatcher.match(serviceUUIDs: [], name: "Maria's MacBook") == .none)
    check("aria's phone is not a scale", WearableScanMatcher.match(serviceUUIDs: [], name: "Aria's iPhone") == .none)

    // Everything else is never listed.
    check("random device", WearableScanMatcher.match(serviceUUIDs: ["FEAA"], name: "Keyboard") == .none)
    check("no name no services", WearableScanMatcher.match(serviceUUIDs: [], name: nil) == .none)
    check("empty name", WearableScanMatcher.match(serviceUUIDs: [], name: "") == .none)

    // Backoff: 2, 4, 8 ... capped at 60, reset returns to the initial delay.
    var backoff = RetryBackoff()
    let expected: [TimeInterval] = [2, 4, 8, 16, 32, 60, 60]
    for (index, want) in expected.enumerated() {
        check("backoff step \(index) is \(want)", backoff.next() == want)
    }
    backoff.reset()
    check("backoff reset to initial", backoff.next() == 2)

    var custom = RetryBackoff(initial: 5, maximum: 12)
    check("custom initial", custom.next() == 5)
    check("custom doubling", custom.next() == 10)
    check("custom cap", custom.next() == 12 && custom.next() == 12)

    return failures
}
