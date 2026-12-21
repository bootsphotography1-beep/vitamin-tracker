import Foundation

/// Runs the shared detector vectors (tests/fixtures/heart-rate-vectors.json)
/// through the Swift port of the detector, with the same closed-loop harness
/// the JS generator uses. Prints one line per mismatch and returns the number
/// of cases whose events differ from the fixture. Foundation only, so it
/// compiles and runs on Linux alongside HeartRateDetector.swift.
func runDetectorVectors(path: String) -> Int {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)) else {
        print("heart-rate vectors: cannot read \(path)")
        return 1
    }
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        print("heart-rate vectors: \(path) is not a JSON object")
        return 1
    }
    guard let cases = root["cases"] as? [Any] else {
        print("heart-rate vectors: \(path) has no cases array")
        return 1
    }
    var failed = 0
    for (index, rawCase) in cases.enumerated() {
        guard let dict = rawCase as? [String: Any] else {
            print("heart-rate vectors: case \(index) is not an object")
            failed += 1
            continue
        }
        let name = dict["name"] as? String ?? "case \(index)"
        if runVectorCase(dict, name: name) {
            failed += 1
        }
    }
    return failed
}

private func jsonDouble(_ value: Any?) -> Double? {
    return (value as? NSNumber)?.doubleValue
}

/// Detector options from the case JSON; missing keys keep the struct defaults,
/// exactly like the TS detector's fallbacks.
private func decodeOptions(_ dict: [String: Any]?) -> HeartRateDetectorOptions {
    var options = HeartRateDetectorOptions()
    guard let dict = dict else { return options }
    if let v = jsonDouble(dict["restingBpm"]) { options.restingBpm = v }
    if let v = jsonDouble(dict["minBpm"]) { options.minBpm = v }
    if let v = jsonDouble(dict["maxBpm"]) { options.maxBpm = v }
    if let v = jsonDouble(dict["smoothingTauMs"]) { options.smoothingTauMs = v }
    if let v = jsonDouble(dict["maxSampleJumpBpm"]) { options.maxSampleJumpBpm = v }
    if let v = jsonDouble(dict["baselineAlpha"]) { options.baselineAlpha = v }
    if let v = jsonDouble(dict["riseBpm"]) { options.riseBpm = v }
    if let v = jsonDouble(dict["riseSustainMs"]) { options.riseSustainMs = v }
    if let v = jsonDouble(dict["peakBpm"]) { options.peakBpm = v }
    if let v = jsonDouble(dict["noPeakAbortMs"]) { options.noPeakAbortMs = v }
    if let v = jsonDouble(dict["dropBpm"]) { options.dropBpm = v }
    if let v = jsonDouble(dict["dropSustainMs"]) { options.dropSustainMs = v }
    if let v = jsonDouble(dict["minSpikeMs"]) { options.minSpikeMs = v }
    if let v = jsonDouble(dict["maxSpikeMs"]) { options.maxSpikeMs = v }
    if let v = jsonDouble(dict["maxGapMs"]) { options.maxGapMs = v }
    if let v = jsonDouble(dict["cooldownMs"]) { options.cooldownMs = v }
    if let v = jsonDouble(dict["maxCooldownMs"]) { options.maxCooldownMs = v }
    return options
}

private func decodePairs(_ value: Any?) -> [[Double]] {
    guard let array = value as? [Any] else { return [] }
    var pairs: [[Double]] = []
    for raw in array {
        guard let pair = raw as? [Any], pair.count == 2,
              let a = jsonDouble(pair[0]), let b = jsonDouble(pair[1]) else { continue }
        pairs.append([a, b])
    }
    return pairs
}

private func decodeRests(_ value: Any?) -> [[Double]] {
    guard let array = value as? [Any] else { return [] }
    var rests: [[Double]] = []
    for raw in array {
        guard let triple = raw as? [Any], triple.count == 3,
              let fromT = jsonDouble(triple[0]), let untilT = jsonDouble(triple[1]),
              let restUntil = jsonDouble(triple[2]) else { continue }
        rests.append([fromT, untilT, restUntil])
    }
    return rests
}

private func decodeEvents(_ value: Any?) -> [(kind: String, at: Double, on: Double)] {
    guard let array = value as? [Any] else { return [] }
    var events: [(kind: String, at: Double, on: Double)] = []
    for raw in array {
        guard let dict = raw as? [String: Any], let kind = dict["kind"] as? String,
              let at = jsonDouble(dict["at"]), let on = jsonDouble(dict["on"]) else { continue }
        events.append((kind, at, on))
    }
    return events
}

/// Replays one case and returns true when its events differ from the fixture.
private func runVectorCase(_ dict: [String: Any], name: String) -> Bool {
    let options = decodeOptions(dict["options"] as? [String: Any])
    let restSeconds = jsonDouble(dict["restSeconds"]) ?? 0
    let rests = decodeRests(dict["rests"])
    let samples = decodePairs(dict["samples"])
    let expected = decodeEvents(dict["events"])

    var detector = HeartRateDetector(options)
    var loopRestUntil: Double?
    var actual: [(kind: String, at: Double, on: Double)] = []
    for sample in samples {
        let t = sample[0]
        let bpm = sample[1]
        var restUntil = loopRestUntil
        for rest in rests where t >= rest[0] && t < rest[1] {
            restUntil = rest[2]
        }
        if let event = detector.push(t: t, bpm: bpm, restUntil: restUntil) {
            actual.append((event.kind.rawValue, event.at, t))
            if restSeconds > 0 {
                loopRestUntil = event.kind == .set ? event.at + restSeconds * 1000 : nil
            }
        }
    }

    var failed = false
    if actual.count != expected.count {
        print("\(name): expected \(expected.count) events, got \(actual.count)")
        failed = true
    }
    for (a, e) in zip(actual, expected) {
        if a.kind != e.kind || a.at != e.at || a.on != e.on {
            print("\(name): expected \(e.kind) at \(e.at) on \(e.on), got \(a.kind) at \(a.at) on \(a.on)")
            failed = true
        }
    }
    return failed
}
