import Foundation

/// One detected transition. `at` is epoch milliseconds: for a set, when the
/// recovery began (the last reading still near the peak); for an effort, when
/// the climb above the trough began.
struct HeartRateEvent: Equatable {
    enum Kind: String { case set, effort }
    let kind: Kind
    let at: Double
}

/// Detector settings. Names and defaults match the TypeScript detector; the
/// detector clamps them the same way on init.
struct HeartRateDetectorOptions {
    var restingBpm: Double? = nil
    var minBpm = 30.0
    var maxBpm = 220.0
    var smoothingTauMs = 4_000.0
    var maxSampleJumpBpm = 35.0
    var baselineAlpha = 0.1
    var riseBpm = 12.0
    var riseSustainMs = 6_000.0
    var peakBpm = 24.0
    var noPeakAbortMs = 20_000.0
    var dropBpm = 10.0
    var dropSustainMs = 8_000.0
    var minSpikeMs = 10_000.0
    var maxSpikeMs = 600_000.0
    var maxGapMs = 30_000.0
    var cooldownMs = 15_000.0
    var maxCooldownMs = 300_000.0
}

/// Line-for-line port of src/lib/train/heartRateDetector.ts; it runs while the
/// phone is locked. Change both together: tests/fixtures/heart-rate-vectors.json
/// holds the shared curves and expected events.
///
/// All times are epoch milliseconds. A sample is ignored when its timestamp or
/// bpm is not finite, the bpm falls outside [minBpm, maxBpm], the timestamp is
/// at or before the previous accepted sample (stale or out of order), or it
/// jumps implausibly far from the previous sample (impulse noise).
struct HeartRateDetector {
    private enum Phase { case idle, rising, peak, recovering, cooldown, settle }

    private let minBpm: Double
    private let maxBpm: Double
    private let smoothingTauMs: Double
    private let maxSampleJumpBpm: Double
    private let baselineAlpha: Double
    private let riseBpm: Double
    private let riseSustainMs: Double
    private let peakBpm: Double
    private let noPeakAbortMs: Double
    private let dropBpm: Double
    private let dropSustainMs: Double
    private let minSpikeMs: Double
    private let maxSpikeMs: Double
    private let maxGapMs: Double
    private let cooldownMs: Double
    private let maxCooldownMs: Double
    // baselineAlpha is the weight per this reference interval; the applied
    // weight compounds over the actual sample gap so the adaptation speed does
    // not depend on the sampling cadence.
    private let baselineRefMs = 2_000.0

    private var phase: Phase = .idle
    private var lastT = -Double.infinity // no sample yet
    private var lastRaw = 0.0
    private var smoothed: Double
    private var baseline: Double
    private var seeded: Bool
    private var riseStart = 0.0
    private var excursionStart = 0.0
    private var peak = 0.0
    private var reachedPeak = false
    private var dropStart = 0.0
    private var cooldownBase = 0.0
    private var cooldownUntil = 0.0
    /// Last reading still near the peak: when the recovery began.
    private var lastHigh = 0.0
    /// Lowest smoothed rate since the last effort; follows the rate until troughFrom.
    private var trough: Double
    private var troughFrom = 0.0
    /// When the current climb above the trough began, and its highest rate. 0 is none.
    private var climbStart = 0.0
    private var climbPeak = 0.0
    /// The rest end last seen, and the one a new effort already ended.
    private var restSeen = 0.0
    private var restEnded = 0.0

    init(_ options: HeartRateDetectorOptions = .init()) {
        func finite(_ value: Double, _ fallback: Double) -> Double {
            value.isFinite ? value : fallback
        }
        minBpm = max(1.0, finite(options.minBpm, 30.0))
        maxBpm = max(minBpm + 1.0, finite(options.maxBpm, 220.0))
        smoothingTauMs = max(1.0, finite(options.smoothingTauMs, 4_000.0))
        maxSampleJumpBpm = max(0.0, finite(options.maxSampleJumpBpm, 35.0))
        baselineAlpha = min(1.0, max(0.0, finite(options.baselineAlpha, 0.1)))
        riseBpm = max(0.0, finite(options.riseBpm, 12.0))
        riseSustainMs = max(0.0, finite(options.riseSustainMs, 6_000.0))
        peakBpm = max(0.0, finite(options.peakBpm, 24.0))
        noPeakAbortMs = max(0.0, finite(options.noPeakAbortMs, 20_000.0))
        dropBpm = max(0.0, finite(options.dropBpm, 10.0))
        dropSustainMs = max(0.0, finite(options.dropSustainMs, 8_000.0))
        minSpikeMs = max(0.0, finite(options.minSpikeMs, 10_000.0))
        maxSpikeMs = max(1.0, finite(options.maxSpikeMs, 600_000.0))
        maxGapMs = max(0.0, finite(options.maxGapMs, 30_000.0))
        cooldownMs = max(0.0, finite(options.cooldownMs, 15_000.0))
        maxCooldownMs = max(cooldownMs, finite(options.maxCooldownMs, 300_000.0))

        let resting = options.restingBpm
        let seed: Double? = (resting != nil && resting!.isFinite && resting! >= minBpm && resting! <= maxBpm) ? resting : nil
        smoothed = seed ?? 0.0
        baseline = seed ?? 0.0
        seeded = seed != nil
        trough = seed ?? 0.0
    }

    /// The cooldown follows a running rest timer, capped, and falls back to the
    /// base cooldown as soon as the rest is skipped, finished or moved earlier.
    private mutating func applyRest(_ t: Double, _ restUntil: Double?) {
        if let restUntil = restUntil, restUntil.isFinite, restUntil > t {
            cooldownUntil = max(cooldownBase, min(restUntil, cooldownBase + maxCooldownMs))
        } else {
            cooldownUntil = cooldownBase
        }
    }

    /// Measure the next effort from here. Before `from` the trough follows the rate.
    private mutating func resetTrough(_ from: Double) {
        trough = smoothed
        troughFrom = from
        climbStart = 0.0
        climbPeak = 0.0
    }

    /// True once a climb of peakBpm above the trough has held for riseSustainMs.
    private mutating func climbed(_ t: Double) -> Bool {
        if t < troughFrom || smoothed < trough { trough = smoothed }
        if smoothed < trough + peakBpm {
            climbStart = 0.0
            climbPeak = 0.0
            return false
        }
        if climbStart == 0.0 { climbStart = t }
        climbPeak = max(climbPeak, smoothed)
        return t - climbStart >= riseSustainMs
    }

    /// Park whatever excursion is in progress until the rate is back near rest,
    /// forgetting its peak so nothing downstream can reuse it.
    private mutating func abandon() {
        phase = .settle
        riseStart = 0.0
        excursionStart = 0.0
        peak = 0.0
        reachedPeak = false
        dropStart = 0.0
    }

    /// Feed one sample. Returns a "set" event once per completed spike, on the
    /// sample where the sustained recovery drop is confirmed. `restUntil` is the
    /// end of the rest timer currently running (epoch ms), if any. A clear new
    /// effort during that rest returns one "effort" event; the same restUntil is
    /// ignored from then on, so a caller that clears its timer late loses nothing.
    mutating func push(t: Double, bpm: Double, restUntil: Double? = nil) -> HeartRateEvent? {
        if !t.isFinite { return nil }
        if !bpm.isFinite { return nil }
        if bpm < minBpm || bpm > maxBpm { return nil }
        if t <= lastT { return nil }
        let first = lastT == -Double.infinity
        let dt = t - lastT
        let gap = !first && dt > maxGapMs
        // After a missed sample the next valid rise can span ten seconds. Keep
        // the impulse limit at normal cadence and allow modest extra movement
        // across a dropout, without admitting a single huge jump.
        let jumpLimit = maxSampleJumpBpm * min(1.5, sqrt(max(1.0, dt / 6_000.0)))
        if !first && !gap && abs(bpm - lastRaw) > jumpLimit { return nil }

        if first && seeded {
            // An overnight resting rate can be far below a standing pre-set rate.
            // A high first reading alone is never evidence of a rise.
            baseline = max(baseline, bpm - riseBpm + 1.0)
        }
        if !seeded || gap {
            seeded = true
            smoothed = bpm
            baseline = bpm
        } else {
            // dt is infinity on the first sample, which snaps the smoothing to it.
            let alpha = 1.0 - exp(-dt / smoothingTauMs)
            smoothed += alpha * (bpm - smoothed)
        }
        let sm = smoothed
        let base = baseline
        let beta = first ? 0.0 : 1.0 - pow(1.0 - baselineAlpha, dt / baselineRefMs)
        let restRunning = restUntil != nil && restUntil!.isFinite && restUntil! > t
        let restActive = restRunning && restUntil! != restEnded
        var event: HeartRateEvent?

        // A data gap breaks an in-progress excursion and says nothing about the
        // trough on the far side.
        if gap {
            if phase == .rising || phase == .peak || phase == .recovering { abandon() }
            resetTrough(t)
        }
        if first { resetTrough(t) }
        // A new rest means the current effort just ended. Give the rate time to
        // stop climbing before the trough counts.
        if restActive && restUntil! != restSeen {
            restSeen = restUntil!
            if phase == .rising || phase == .peak || phase == .recovering { abandon() }
            if phase != .cooldown { resetTrough(t + cooldownMs) }
        }

        let parked = phase == .cooldown || phase == .settle || (phase == .idle && restActive)
        if parked && climbed(t) {
            if restActive {
                restEnded = restUntil!
                event = HeartRateEvent(kind: .effort, at: climbStart)
            }
            phase = .peak
            baseline = trough
            excursionStart = climbStart
            peak = climbPeak
            reachedPeak = true
            lastHigh = t
            lastT = t
            lastRaw = bpm
            return event
        }
        // An elevated idle rate during a rest parks, so it cannot trigger on its
        // own once the rest ends. Its climb still counts from the trough.
        if restActive && phase == .idle && sm >= base + riseBpm { phase = .settle }

        switch phase {
        case .idle:
            // Roll the rest baseline only below the rise threshold, so an
            // elevated stretch (walking to the rack, a set during a rest)
            // cannot drag the baseline up and mask later sets.
            if sm < base + riseBpm { baseline += beta * (sm - baseline) }
            if sm >= base + riseBpm {
                phase = .rising
                riseStart = t
                peak = sm
                lastHigh = t
                reachedPeak = sm >= base + peakBpm
            }
        case .rising:
            if sm < base + riseBpm {
                phase = .idle
                break
            }
            peak = max(peak, sm)
            if bpm >= peak - dropBpm / 2.0 { lastHigh = t }
            if sm >= base + peakBpm { reachedPeak = true }
            if t - riseStart >= riseSustainMs {
                phase = .peak
                excursionStart = riseStart
            }
        case .peak:
            peak = max(peak, sm)
            if bpm >= peak - dropBpm / 2.0 { lastHigh = t }
            if sm >= base + peakBpm { reachedPeak = true }
            if t - excursionStart > maxSpikeMs || (!reachedPeak && t - excursionStart > noPeakAbortMs) {
                // Not a set (stuck reading, or baseline drift): park until the
                // smoothed value is back near rest so it cannot instantly re-arm.
                phase = .settle
                resetTrough(t)
                break
            }
            if sm <= peak - dropBpm {
                phase = .recovering
                dropStart = t
            }
        case .recovering:
            if t - excursionStart > maxSpikeMs || (!reachedPeak && t - excursionStart > noPeakAbortMs) {
                phase = .settle
                resetTrough(t)
                break
            }
            if sm > peak - dropBpm {
                phase = .peak
                break
            }
            if t - dropStart >= dropSustainMs {
                // Only an excursion that reached the peak zone and lasted long
                // enough counts; anything else parks instead of cooling down.
                if reachedPeak && t - excursionStart >= minSpikeMs {
                    event = HeartRateEvent(kind: .set, at: lastHigh)
                    phase = .cooldown
                    cooldownBase = t + cooldownMs
                    cooldownUntil = cooldownBase
                    resetTrough(cooldownBase)
                } else {
                    phase = .settle
                    resetTrough(t)
                }
            }
        case .cooldown:
            if sm <= base + peakBpm { baseline += beta * (sm - baseline) }
            applyRest(t, restUntil)
            // Park until the rate is back near rest: a high steady reading after
            // a long cooldown must not re-trigger a new spike.
            if t >= cooldownUntil { phase = .settle }
        case .settle:
            if sm < base + riseBpm { phase = .idle }
        }

        lastT = t
        lastRaw = bpm
        return event
    }

    /// Break an effort when the target changes without losing the cooldown.
    mutating func cancelEffort() {
        if phase == .idle || phase == .cooldown { return }
        abandon()
        resetTrough(lastT + cooldownMs)
    }
}
