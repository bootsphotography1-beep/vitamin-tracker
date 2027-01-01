import Foundation
import simd

/// `cubic-bezier(x1, y1, x2, y2)`, as in CSS.
@available(iOS 18, *)
struct CubicBezier: Sendable {
  let x1, y1, x2, y2: Double
  /// Mike's S-curve: slow out, quick middle, slow in.
  static let sCurve = CubicBezier(x1: 0.65, y1: 0, x2: 0.35, y2: 1)

  private func at(_ a: Double, _ b: Double, _ s: Double) -> Double {
    let r = 1 - s
    return 3 * r * r * s * a + 3 * r * s * s * b + s * s * s
  }

  func callAsFunction(_ t: Double) -> Double {
    if t <= 0 { return 0 }
    if t >= 1 { return 1 }
    var low = 0.0, high = 1.0
    for _ in 0..<30 {
      let mid = (low + high) / 2
      if at(x1, x2, mid) < t { low = mid } else { high = mid }
    }
    return at(y1, y2, (low + high) / 2)
  }
}

@available(iOS 18, *)
public enum StageAngle: String, CaseIterable, Sendable, Identifiable {
  /// The lift's own best view of the working muscles.
  case best, front, side, back
  public var id: Self { self }
}

/// The camera on its track around the lifter. A plain value driven by time,
/// so every move can be tested and interrupted.
@available(iOS 18, *)
struct OrbitCamera: Sendable {
  struct Pose: Equatable, Sendable {
    /// Radians. Yaw 0 faces the chest.
    var yaw: Float, pitch: Float
    var zoom: Float = 1
  }

  static let pitches: ClosedRange<Float> = 0.03...1.15
  static let zooms: ClosedRange<Float> = 1...3
  static let flight = 0.9

  private(set) var pose: Pose
  private var move: (from: Pose, to: Pose, start: Double)?
  private var velocity = SIMD2<Float>.zero
  private var held = false
  private var last: Double?

  init(_ pose: Pose) { self.pose = pose }

  static func pose(_ angle: StageAngle, for hero: Lift.Hero, liftID: Lift.ID = "") -> Pose {
    switch angle {
    case .best: Pose(yaw: hero.yaw * .pi / 180, pitch: hero.pitch * .pi / 180)
    case .front: Pose(yaw: 0, pitch: 0.12)
    // Look past the near plate and elbow throughout the press. A true
    // profile puts both directly between the camera and the neck.
    case .side where liftID == "barbell-overhead-press" || liftID == "barbell-push-press":
      Pose(yaw: 48 * .pi / 180, pitch: 3 * .pi / 180)
    case .side where liftID == "dumbbell-seated-overhead-press" || liftID == "arnold-press":
      Pose(yaw: 54 * .pi / 180, pitch: 3 * .pi / 180)
    case .side: Pose(yaw: .pi / 2, pitch: 0.12)
    case .back: Pose(yaw: .pi, pitch: 0.12)
    }
  }

  var isMoving: Bool { move != nil || velocity != .zero || (!held && settled != pose) }

  /// Flies from wherever the camera is now, the short way round.
  mutating func fly(to target: Pose, at time: Double, animated: Bool = true) {
    velocity = .zero
    held = false
    guard animated else {
      move = nil
      pose = target
      return
    }
    var end = target
    let turn = target.yaw - pose.yaw
    end.yaw = pose.yaw + atan2(sin(turn), cos(turn))
    move = (pose, end, time)
  }

  /// A finger landed. Everything stops where it is.
  mutating func grab() {
    move = nil
    velocity = .zero
    held = true
  }

  mutating func drag(yaw: Float, pitch: Float) {
    pose.yaw += yaw
    // Past the limits the camera follows at a third of the speed.
    pose.pitch += Self.pitches.contains(pose.pitch) ? pitch : pitch * 0.33
    pose.pitch = min(1.5, max(-0.25, pose.pitch))
  }

  mutating func zoom(by factor: Float) {
    let next = pose.zoom * factor
    pose.zoom = Self.zooms.contains(next) ? next : pose.zoom * pow(factor, 0.33)
  }

  /// Let go. The turn carries on and runs out.
  mutating func release(velocity: SIMD2<Float> = .zero) {
    held = false
    let size = simd_length(velocity)
    self.velocity = size < 0.05 ? .zero : velocity * min(1, 9 / size)
  }

  private var settled: Pose {
    var p = pose
    p.pitch = min(max(p.pitch, Self.pitches.lowerBound), Self.pitches.upperBound)
    p.zoom = min(max(p.zoom, Self.zooms.lowerBound), Self.zooms.upperBound)
    return p
  }

  /// Moves on to `time`. True when the picture changed.
  @discardableResult
  mutating func advance(to time: Double) -> Bool {
    // A dropped frame must not make the camera jump.
    let dt = Float(min(1.0 / 20, max(0, time - (last ?? time))))
    last = time
    let before = pose
    if let move {
      let t = (time - move.start) / Self.flight
      let s = Float(CubicBezier.sCurve(t))
      pose = Pose(yaw: move.from.yaw + (move.to.yaw - move.from.yaw) * s,
                  pitch: move.from.pitch + (move.to.pitch - move.from.pitch) * s,
                  zoom: move.from.zoom + (move.to.zoom - move.from.zoom) * s)
      if t >= 1 { self.move = nil }
    } else if !held {
      if velocity != .zero {
        pose.yaw += velocity.x * dt
        pose.pitch += velocity.y * dt
        velocity *= exp(-dt / 0.325)
        if simd_length(velocity) < 0.02 { velocity = .zero }
      }
      let goal = settled
      if goal != pose {
        velocity.y = 0
        let k = 1 - exp(-dt / 0.09)
        pose.pitch += (goal.pitch - pose.pitch) * k
        pose.zoom += (goal.zoom - pose.zoom) * k
        if abs(goal.pitch - pose.pitch) < 0.0005 { pose.pitch = goal.pitch }
        if abs(goal.zoom - pose.zoom) < 0.0005 { pose.zoom = goal.zoom }
      }
    }
    return pose != before
  }

  /// Points from the lifter to the camera.
  var direction: SIMD3<Float> {
    SIMD3(sin(pose.yaw) * cos(pose.pitch), sin(pose.pitch), cos(pose.yaw) * cos(pose.pitch))
  }

  /// How far back the lens has to stand to see the whole box.
  func distance(toFit low: SIMD3<Float>, _ high: SIMD3<Float>, aspect: Float, verticalFieldOfView: Float,
                margin: Float = 1.06) -> Float {
    let half = (high - low) / 2
    let out = direction
    let right = SIMD3<Float>(cos(pose.yaw), 0, -sin(pose.yaw)), up = simd_cross(out, right)
    let tall = tan(verticalFieldOfView / 2) / margin, wide = tall * aspect
    var distance: Float = 0
    for corner in 0..<8 {
      let sign = SIMD3<Float>(corner & 1 == 0 ? -1 : 1, corner & 2 == 0 ? -1 : 1, corner & 4 == 0 ? -1 : 1)
      let p = half * sign
      let near = simd_dot(p, out)
      distance = max(distance, near + abs(simd_dot(p, right)) / wide, near + abs(simd_dot(p, up)) / tall)
    }
    return distance / pose.zoom
  }
}
