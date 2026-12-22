import Foundation

func runWristRepTests() -> Int {
    var reps = WristReps()
    var time = 0.0
    func feed(_ rate: SIMD3<Double>, _ n: Int) {
        for _ in 0..<n {
            time += 0.04
            reps.sample(time: time, rate: rate)
        }
    }
    let axis = SIMD3<Double>(0, -0.8, 0.6)
    feed(.zero, 20)
    feed(axis * 0.1, 100)
    feed(axis, 5)
    feed(-axis, 5)
    feed(axis, 25)
    time += 1
    feed(-axis, 25)
    time += 1
    feed(.zero, 5)
    guard reps.count == 0 else { return 1 }
    for _ in 0..<8 {
        feed(axis, 25)
        feed(.zero, 5)
        feed(-axis, 25)
        feed(.zero, 10)
    }
    return reps.count == 8 ? 0 : 1
}
