import Foundation
import simd

/// A position and a turn.
@available(iOS 18, *)
struct Placement: Sendable, Equatable {
  var position = SIMD3<Float>.zero
  var turn = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)

  init() {}
  init(position: SIMD3<Float>, turn: simd_quatf) { (self.position, self.turn) = (position, turn) }
  init(_ v: some Collection<Float>) {
    let v = Array(v)
    position = SIMD3(v[0], v[1], v[2])
    turn = simd_normalize(simd_quatf(ix: v[3], iy: v[4], iz: v[5], r: v[6]))
  }
}

/// What the body mesh stores for each drawn vertex. 24 packed bytes.
@available(iOS 18, *)
struct BodyVertex: BitwiseCopyable {
  var x, y, z, nx, ny, nz: Float
}

/// One solved moment of a lift.
///
/// `@unchecked Sendable`: a frame has one owner at a time. The stage hands it
/// to the solver, does not touch it, and gets it back when the solve ends.
@available(iOS 18, *)
final class PoseFrame: @unchecked Sendable {
  let vertices: UnsafeMutableBufferPointer<BodyVertex>
  let points: UnsafeMutableBufferPointer<SIMD3<Float>>
  let normals: UnsafeMutableBufferPointer<SIMD3<Float>>
  var bar = SIMD3<Float>.zero
  var hands: [Placement] = []
  /// Both ends of every moving rod or cable.
  var ends: [SIMD3<Float>] = []
  var machines: [Placement] = []
  var seconds = 0.0

  init(vertices: Int, points: Int) {
    self.vertices = .allocate(capacity: vertices)
    self.points = .allocate(capacity: points)
    normals = .allocate(capacity: points)
    self.vertices.initialize(repeating: BodyVertex(x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0))
    self.points.initialize(repeating: .zero)
    normals.initialize(repeating: .zero)
  }
  deinit {
    vertices.deallocate()
    points.deallocate()
    normals.deallocate()
  }
}

/// Moves the body and the equipment to any moment of the rep.
///
/// Limbs blend with dual quaternions so shoulders and elbows keep their
/// volume. Everything else adds up `matrix × weighted rest point`.
/// Knows nothing about RealityKit, so tests and profiling can run it alone.
@available(iOS 18, *)
struct Skinner: Sendable {
  private typealias Matrix = simd_float4x4

  let frames, fps: Int
  let pointCount: Int
  /// For every drawn vertex, the vertex of the seamless skin below it.
  let weld: [UInt16]
  /// Drawn triangles, and the same triangles on the seamless skin.
  let indices, triangles: [UInt16]
  /// 0 for the resting body, then the number of the muscle, per triangle.
  let muscleOfTriangle: [UInt8]
  let handJoints: [Int]

  private let depth: [Float]
  private let keys, jointCount: Int
  private let samples: [Matrix]
  private let bars: [SIMD3<Float>]
  private let ends: [SIMD3<Float>]
  private let places: [Float]
  private let endCount, placeCount: Int
  /// Turning point of joints that rotate. Nil blends as a plain matrix.
  private let pivots: [SIMD3<Float>?]
  private let restTurns: [simd_quatf]
  private let restOrigins: [SIMD3<Float>]

  private let spans, bones: [UInt8]
  private let bind: [SIMD4<Float>]
  private let isLimb: [Bool]
  private let limbRest: [SIMD3<Float>]

  init(clip: LiftFile<ClipHeader>, rig: LiftFile<RigHeader>) throws {
    let h = clip.header, names = rig.header.joints
    func check(_ ok: Bool, _ what: String) throws { if !ok { throw LiftError.damaged("\(h.rig) \(what)") } }
    try check(!names.isEmpty && h.fps > 0 && h.bounds.count == 2, "header")
    fps = h.fps
    jointCount = names.count

    depth = try clip.array("depth")
    frames = depth.count
    try check(frames > 1 && depth.allSatisfy { (0...1).contains($0) }, "depth")
    let rows = try clip.array("pose", of: Float.self)
    keys = rows.count / (12 * jointCount)
    try check(keys > 1 && rows.count == keys * 12 * jointCount && rows.allSatisfy(\.isFinite), "pose")
    samples = stride(from: 0, to: rows.count, by: 12).map { k in
      Matrix(columns: (
        SIMD4(rows[k], rows[k + 4], rows[k + 8], 0), SIMD4(rows[k + 1], rows[k + 5], rows[k + 9], 0),
        SIMD4(rows[k + 2], rows[k + 6], rows[k + 10], 0), SIMD4(rows[k + 3], rows[k + 7], rows[k + 11], 1)))
    }
    bars = clip.has("bar") ? try clip.points("bar") : []
    try check(bars.isEmpty || bars.count == keys, "bar")
    endCount = h.parts.filter { $0.count == 4 }.count * 2
    ends = endCount == 0 ? [] : try clip.points("parts")
    try check(ends.count == endCount * keys, "parts")
    placeCount = h.rigid.count * 7
    places = placeCount == 0 ? [] : try clip.array("rigid")
    try check(places.count == placeCount * keys, "rigid")
    let hands = try (h.propJoints ?? []).map { name in
      guard let i = names.firstIndex(of: name) else { throw LiftError.damaged("\(h.rig) \(name)") }
      return i
    }
    handJoints = hands

    // Where the joints of the two bodies turn, as shares of body height.
    let female = h.rig.hasSuffix("-female"), open = h.rig.contains("-palm-")
    let height: Float = female ? 1.71 : 1.82
    var pivots = [SIMD3<Float>?](), turns = [simd_quatf](), origins = [SIMD3<Float>]()
    for (i, name) in names.enumerated() {
      let side: Float = name.hasSuffix("L") ? -1 : 1
      func at(_ x: Float, _ y: Float, _ z: Float) -> SIMD3<Float> { height * SIMD3(side * x, y, z) }
      var pivot: SIMD3<Float>?
      var turn = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1), origin = SIMD3<Float>.zero
      if name.hasPrefix("upper") { pivot = female ? at(0.081, 0.795, -0.039) : at(0.106, 0.782, -0.029) }
      if name.hasPrefix("fore") { pivot = female ? at(0.132, 0.646, -0.035) : at(0.162, 0.641, -0.032) }
      if name.hasPrefix("grip") {
        // Hands are sculpted in their own axes.
        let along = simd_normalize(SIMD3<Float>(side * (open ? 0.38 : female ? 0.43 : 0.35), -1, open ? 0.12 : 0.10))
        let across = simd_normalize(simd_cross(along, SIMD3<Float>(0, 0, open ? -1 : 1)))
        turn = simd_quatf(simd_float3x3(columns: (across, along, simd_cross(across, along))))
        origin = (female ? at(0.184, 0.541, 0) : at(0.212, 0.520, -0.004)) + turn.act(SIMD3(0, 0.09, open ? 0 : 0.015))
        pivot = .zero
      }
      if hands.contains(i) { pivot = pivot ?? .zero }
      pivots.append(pivot)
      turns.append(turn)
      origins.append(origin)
    }
    self.pivots = pivots
    restTurns = turns
    restOrigins = origins

    spans = try rig.array("spans")
    bones = try rig.array("bones")
    bind = try rig.array("bind")
    weld = try rig.array("weld")
    pointCount = spans.count
    try check(spans.reduce(0) { $0 + Int($1) } == bones.count && bones.count == bind.count, "weights")
    try check(Int(bones.max() ?? 0) < names.count && Int(weld.max() ?? 0) < spans.count, "weights")
    var limb = [Bool](), rest = [SIMD3<Float>](), at = 0
    for span in spans {
      var point = SIMD3<Float>.zero, blended = false
      for k in at..<(at + Int(span)) {
        let joint = Int(bones[k]), b = bind[k]
        point += turns[joint].act(SIMD3(b.x, b.y, b.z)) + origins[joint] * b.w
        if span > 1, b.w > 0, names[joint].hasPrefix("upper") || names[joint].hasPrefix("fore") { blended = true }
      }
      at += Int(span)
      limb.append(blended)
      rest.append(point)
    }
    isLimb = limb
    limbRest = rest

    let source = try rig.array("indices", of: UInt16.self)
    let weld = weld
    try check(source.count.isMultiple(of: 3) && Int(source.max() ?? 0) < weld.count, "indices")
    indices = source
    triangles = source.map { weld[Int($0)] }
    let faces = try clip.array("faces", of: UInt16.self)
    try check(h.groups.reduce(0, +) == source.count && h.groups.dropFirst().reduce(0, +) == faces.count * 3
      && h.groups.count <= 255 && Int(faces.max() ?? 0) < source.count / 3, "faces")
    var owner = [UInt8](repeating: 0, count: source.count / 3), face = 0
    for (group, size) in h.groups.enumerated().dropFirst() {
      for _ in 0..<size / 3 {
        owner[Int(faces[face])] = UInt8(group)
        face += 1
      }
    }
    muscleOfTriangle = owner
  }

  func makeFrame() -> PoseFrame { PoseFrame(vertices: weld.count, points: pointCount) }

  /// Solves the rep at `time`, counted in frames. Fractions fall between frames, and the rep loops.
  func solve(_ time: Double, into frame: PoseFrame) {
    let started = ContinuousClock.now
    let looped = time - (time / Double(frames)).rounded(.down) * Double(frames)
    let first = min(Int(looped), frames - 1), next = (first + 1) % frames
    // The last frame goes on to the end of the path, where the rep began, not back through all of it.
    let after = next == 0 ? 1 : depth[next]
    let along = (depth[first] + (after - depth[first]) * Float(looped - Double(first))) * Float(keys - 1)
    let key = min(Int(along), keys - 2), t = along - Float(key)

    let joints = solveJoints(key, t)
    skin(joints, into: frame)
    shade(frame)

    if !bars.isEmpty { frame.bar = simd_mix(bars[key], bars[key + 1], SIMD3(repeating: t)) }
    frame.hands = handJoints.map { hold(joints[$0]) }
    frame.ends = (0..<endCount).map { i in
      simd_mix(ends[endCount * key + i], ends[endCount * (key + 1) + i], SIMD3(repeating: t))
    }
    frame.machines = stride(from: 0, to: placeCount, by: 7).map { part in
      Placement((part..<part + 7).map { i in
        let a = places[placeCount * key + i]
        return a + (places[placeCount * (key + 1) + i] - a) * t
      })
    }
    let spent = started.duration(to: .now).components
    frame.seconds = Double(spent.seconds) + Double(spent.attoseconds) * 1e-18
  }

  private static func turn(_ m: Matrix) -> simd_quatf {
    simd_normalize(simd_quatf(simd_float3x3(
      SIMD3(m.columns.0.x, m.columns.0.y, m.columns.0.z), SIMD3(m.columns.1.x, m.columns.1.y, m.columns.1.z),
      SIMD3(m.columns.2.x, m.columns.2.y, m.columns.2.z))))
  }

  private func solveJoints(_ key: Int, _ t: Float) -> [Matrix] {
    (0..<jointCount).map { i in
      let a = samples[jointCount * key + i], b = samples[jointCount * (key + 1) + i]
      guard let pivot = pivots[i], t > 0, t < 1 else { return a + (b - a) * t }
      // Turn about the joint. A plain mix of two rotations would thin the limb.
      let q = simd_slerp(Self.turn(a), Self.turn(b), t), p = SIMD4(pivot, 1)
      let moved = a * p * (1 - t) + b * p * t
      var m = Matrix(q)
      m.columns.3 = SIMD4(SIMD3(moved.x, moved.y, moved.z) - q.act(pivot), 1)
      return m
    }
  }

  private func skin(_ joints: [Matrix], into frame: PoseFrame) {
    var real = [SIMD4<Float>](), dual = [SIMD4<Float>]()
    for (i, m) in joints.enumerated() {
      let q = Self.turn(m) * restTurns[i].conjugate
      let shift = SIMD3(m.columns.3.x, m.columns.3.y, m.columns.3.z) - q.act(restOrigins[i])
      real.append(q.vector)
      dual.append((simd_quatf(real: 0, imag: shift) * q).vector * 0.5)
    }
    let points = frame.points
    joints.withUnsafeBufferPointer { joints in
      real.withUnsafeBufferPointer { real in
        dual.withUnsafeBufferPointer { dual in
          bones.withUnsafeBufferPointer { bones in
            bind.withUnsafeBufferPointer { bind in
              spans.withUnsafeBufferPointer { spans in
                isLimb.withUnsafeBufferPointer { isLimb in
                  limbRest.withUnsafeBufferPointer { rest in
                    var k = 0
                    for i in 0..<spans.count {
                      let end = k + Int(spans[i])
                      if isLimb[i] {
                        var r = SIMD4<Float>.zero, d = SIMD4<Float>.zero
                        while k < end {
                          let j = Int(bones[k])
                          let w = simd_dot(r, real[j]) < 0 ? -bind[k].w : bind[k].w
                          r += w * real[j]
                          d += w * dual[j]
                          k += 1
                        }
                        let rv = SIMD3(r.x, r.y, r.z), dv = SIMD3(d.x, d.y, d.z), p = rest[i]
                        let scale = 2 / max(1e-12, simd_length_squared(r))
                        let turned = simd_cross(rv, simd_cross(rv, p) + r.w * p)
                        let shift = r.w * dv - d.w * rv + simd_cross(rv, dv)
                        points[i] = p + scale * (turned + shift)
                      } else {
                        var p = SIMD4<Float>.zero
                        while k < end {
                          let m = joints[Int(bones[k])], b = bind[k]
                          p += m.columns.0 * b.x + m.columns.1 * b.y + m.columns.2 * b.z + m.columns.3 * b.w
                          k += 1
                        }
                        points[i] = SIMD3(p.x, p.y, p.z)
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  /// Smooth normals from the moved triangles, then the drawn vertices.
  private func shade(_ frame: PoseFrame) {
    let points = frame.points, normals = frame.normals, out = frame.vertices
    normals.update(repeating: .zero)
    triangles.withUnsafeBufferPointer { triangles in
      var i = 0
      while i < triangles.count {
        let a = Int(triangles[i]), b = Int(triangles[i + 1]), c = Int(triangles[i + 2])
        let n = simd_cross(points[b] - points[a], points[c] - points[a])
        normals[a] += n
        normals[b] += n
        normals[c] += n
        i += 3
      }
    }
    for i in 0..<normals.count {
      let n = normals[i], size = simd_length_squared(n)
      if size > 0 { normals[i] = n * simd_fast_recip(simd_fast_length(n)) }
    }
    weld.withUnsafeBufferPointer { weld in
      for i in 0..<weld.count {
        let j = Int(weld[i]), p = points[j], n = normals[j]
        out[i] = BodyVertex(x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y, nz: n.z)
      }
    }
  }

  /// The hand without the scale and shear that blending adds.
  private func hold(_ m: Matrix) -> Placement {
    let x = simd_normalize(SIMD3(m.columns.0.x, m.columns.0.y, m.columns.0.z))
    let y = SIMD3(m.columns.1.x, m.columns.1.y, m.columns.1.z)
    let z = simd_normalize(simd_cross(x, y))
    return Placement(position: SIMD3(m.columns.3.x, m.columns.3.y, m.columns.3.z),
                     turn: simd_quatf(simd_float3x3(columns: (x, simd_cross(z, x), z))))
  }
}

/// Runs the skinner away from the main thread, one solve at a time.
@available(iOS 18, *)
actor PoseSolver {
  private let skinner: Skinner
  init(_ skinner: Skinner) { self.skinner = skinner }

  func solve(_ time: Double, into frame: PoseFrame) -> PoseFrame {
    skinner.solve(time, into: frame)
    return frame
  }
}
