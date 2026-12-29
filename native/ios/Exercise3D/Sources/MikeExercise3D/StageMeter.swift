import Foundation

/// What the stage costs, over the time since `reset()`.
@available(iOS 18, *)
public struct StageReport: Codable, Sendable {
  public var seconds = 0.0
  /// Display link callbacks and new body poses per second.
  public var framesPerSecond = 0.0, posesPerSecond = 0.0
  /// Callbacks that came more than half a frame late.
  public var lateFrames = 0
  /// Skinning on the background actor, in milliseconds.
  public var skinMean = 0.0, skinP95 = 0.0, skinMax = 0.0
  /// All stage work on the main thread per callback, in milliseconds.
  public var mainMean = 0.0, mainP95 = 0.0, mainMax = 0.0
  /// CPU time of the whole process. 100 is one busy core.
  public var processCPUPercent = 0.0
  public var memoryMB = 0.0, peakMemoryMB = 0.0
  /// From asking for a lift to its first picture, in milliseconds.
  public var loadMilliseconds = 0.0
}

@available(iOS 18, *)
@MainActor
final class StageMeter {
  private var started = CFTimeInterval(0), cpuAtStart = 0.0
  private var last: CFTimeInterval?
  private var callbacks = 0, poses = 0, late = 0
  private var skin: [Double] = [], main: [Double] = []
  var loadMilliseconds = 0.0
  var isOn = false

  func reset(at time: CFTimeInterval) {
    (started, cpuAtStart, last) = (time, Self.cpuSeconds(), nil)
    (callbacks, poses, late) = (0, 0, 0)
    skin.removeAll(keepingCapacity: true)
    main.removeAll(keepingCapacity: true)
  }

  func callback(at time: CFTimeInterval, every interval: CFTimeInterval, spent: Double) {
    guard isOn else { return }
    if let last, time - last > interval * 1.5 { late += 1 }
    last = time
    callbacks += 1
    main.append(spent * 1000)
  }

  /// The main-thread half of showing a pose belongs to the callback that asked for it.
  func pose(skin seconds: Double, main spent: Double) {
    guard isOn else { return }
    poses += 1
    skin.append(seconds * 1000)
    if main.isEmpty { main.append(spent * 1000) } else { main[main.count - 1] += spent * 1000 }
  }

  func report(at time: CFTimeInterval) -> StageReport {
    func stats(_ v: [Double]) -> (Double, Double, Double) {
      guard !v.isEmpty else { return (0, 0, 0) }
      let s = v.sorted()
      return (v.reduce(0, +) / Double(v.count), s[min(s.count - 1, Int(Double(s.count) * 0.95))], s[s.count - 1])
    }
    var r = StageReport()
    r.seconds = time - started
    guard r.seconds > 0 else { return r }
    r.framesPerSecond = Double(callbacks) / r.seconds
    r.posesPerSecond = Double(poses) / r.seconds
    r.lateFrames = late
    (r.skinMean, r.skinP95, r.skinMax) = stats(skin)
    (r.mainMean, r.mainP95, r.mainMax) = stats(main)
    r.processCPUPercent = (Self.cpuSeconds() - cpuAtStart) / r.seconds * 100
    (r.memoryMB, r.peakMemoryMB) = Self.memory()
    r.loadMilliseconds = loadMilliseconds
    return r
  }

  private static func cpuSeconds() -> Double {
    var usage = rusage()
    getrusage(RUSAGE_SELF, &usage)
    func s(_ t: timeval) -> Double { Double(t.tv_sec) + Double(t.tv_usec) / 1e6 }
    return s(usage.ru_utime) + s(usage.ru_stime)
  }

  /// The number Xcode's memory gauge shows, now and at its highest.
  static func memory() -> (Double, Double) {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
      }
    }
    guard result == KERN_SUCCESS else { return (0, 0) }
    return (Double(info.phys_footprint) / 1_048_576, Double(info.ledger_phys_footprint_peak) / 1_048_576)
  }
}
