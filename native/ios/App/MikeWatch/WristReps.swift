import Foundation

/// A manually delimited set of wrist rotations. Estimate complete excursions
/// only. A stationary wrist (e.g. a leg press) supplies no useful rep signal.
struct WristReps {
    private(set) var count = 0
    private var last: Double?
    private var start: Double?
    private var axis = SIMD3<Double>.zero
    private var angle = 0.0
    private var peak = 0.0
    private var returning = false

    private mutating func abandon() {
        start = nil
        angle = 0
        peak = 0
    }

    mutating func sample(time: Double, rate: SIMD3<Double>) {
        guard time.isFinite, rate.x.isFinite, rate.y.isFinite, rate.z.isFinite else {
            abandon()
            last = nil
            return
        }
        defer { last = time }
        guard let last, time > last, time - last <= 0.20 else { abandon(); returning = false; return }
        let dt = time - last
        let speed = sqrt((rate * rate).sum())
        guard speed < 10 else { abandon(); return }
        // Ignore the tail of the return stroke until rest or reversal.
        if returning && (axis * rate).sum() < -0.12 { return }
        returning = false
        if start == nil {
            guard speed >= 0.55 else { return }
            start = time - dt
            axis = rate / speed
        }
        guard let start else { return }
        let duration = time - start
        if duration > 7 { abandon(); return }
        // Project onto the starting axis. A second rotation on another
        // axis cannot complete this rep. Ignore low-speed sensor drift.
        let along = (rate * axis).sum()
        if abs(along) > 0.12 { angle += along * dt }
        peak = max(peak, angle)
        if angle < -0.12 || peak > 3.6 { abandon(); return }
        if peak >= 0.52 && angle <= peak * 0.18 {
            if duration >= 0.55 { count += 1 }
            returning = true
            abandon()
        } else if peak < 0.52 && angle <= 0 { abandon() }
    }
}
