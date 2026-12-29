import Foundation
import RealityKit
import Testing
import UIKit
import simd
@testable import MikeExercise3D

/// Draws the exercise icons with the tutorial's own body, shader and lights.
/// Only runs when it is given a job, see Tools/render-icons.md.
private let job = ProcessInfo.processInfo.environment["MIKE_ICON_JOB"].map { URL(filePath: $0) }

/// A quick look: the light theme only, and how well each side shows the muscles.
private let draft = ProcessInfo.processInfo.environment["MIKE_ICON_DRAFT"] != nil

private struct Icon: Decodable {
  let lift: String
  /// Degrees. The lift's Best view when missing.
  var yaw, pitch: Float?
  /// Moment of the rep, from 0 to 1. The pose farthest from the start when missing.
  var at: Double?
  /// Other equipment in the hands, or "none".
  var prop: String?
  var packed: String { prop.map { "\(lift)+\($0)" } ?? lift }
  /// How much of the circle the body fills.
  var fill: Float?
}

@MainActor @Suite(.serialized, .enabled(if: job != nil)) struct IconRenderer {
  private static let side: CGFloat = 256

  @Test func drawsTheIcons() async throws {
    let folder = try #require(job)
    let icons = try JSONDecoder().decode([String: Icon].self, from: Data(contentsOf: folder.appending(path: "icons.json")))
    let library = LiftLibrary(folder: folder.appending(path: "lifts"))
    let lifts = Dictionary(uniqueKeysWithValues: try library.lifts().map { ($0.id, $0) })
    let out = folder.appending(path: "out")
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: Self.side, height: Self.side))
    let stage = LiftStageView(dark: true)
    stage.frame = window.bounds
    stage.isPlaying = false
    window.addSubview(stage)
    window.isHidden = false

    for (id, icon) in icons.sorted(by: { ($0.value.packed, $0.key) < ($1.value.packed, $1.key) }) {
      let lift = try #require(lifts[icon.packed], "\(icon.packed)")
      try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
        stage.onReady = { done.resume() }
        stage.onError = { done.resume(throwing: $0) }
        stage.load(lift, .male, from: library)
      }
      let scene = try #require(stage.scene), skinner = scene.skinner
      let pose = skinner.makeFrame()
      let at = icon.at ?? farthest(skinner, pose)
      skinner.solve(at * Double(skinner.frames), into: pose)
      stage.show(pose)
      let yaw = icon.yaw ?? lift.hero.yaw
      aim(stage, pose, yaw: yaw, pitch: icon.pitch ?? lift.hero.pitch, fill: icon.fill ?? 0.94)
      if draft {
        let views = [yaw, 180 - yaw, -yaw, yaw - 180].map { "\(Int($0)):\(Int(seen(lift, skinner, pose, yaw: $0) * 1e4))" }
        print("ICON", id, String(format: "%.2f", at), views.joined(separator: " "))
      }
      for dark in draft ? [false] : [stage.isDark, !stage.isDark] {
        stage.isDark = dark
        while stage.view.environment.lighting.resource == nil { try await Task.sleep(for: .milliseconds(20)) }
        stage.dotFloor?.isEnabled = false
        scene.root.findEntity(named: LiftStageView.contactName)?.isEnabled = false
        if dark { liftEquipment(scene) }
        scene.body.paint(mainMuscles(lift, skinner, dark: dark))
        let onBlack = try await picture(stage, on: .black), onWhite = try await picture(stage, on: .white)
        let image = try cutOut(onBlack, onWhite)
        try #require(image.pngData()).write(to: out.appending(path: "\(id)-\(dark ? "dark" : "light").png"))
      }
    }
  }

  /// Weights that look right on the big dark stage vanish in a small dark circle.
  private func liftEquipment(_ scene: MikeExercise3D.Scene) {
    for case let model as ModelEntity in scene.root.children where model !== scene.body.entity {
      model.model?.materials = (model.model?.materials ?? []).map { material in
        guard var gear = material as? PhysicallyBasedMaterial, gear.metallic.scale < 0.5 else { return material }
        var (red, green, blue): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
        gear.baseColor.tint.getRed(&red, green: &green, blue: &blue, alpha: nil)
        gear.baseColor.tint = UIColor(red: red * 1.4, green: green * 1.4, blue: blue * 1.4, alpha: 1)
        return gear
      }
    }
  }

  private func farthest(_ skinner: Skinner, _ pose: PoseFrame) -> Double {
    skinner.solve(0, into: pose)
    let start = Array(pose.points)
    let moves = (0..<24).map { step in
      skinner.solve(Double(step) / 24 * Double(skinner.frames), into: pose)
      return zip(start, pose.points).reduce(Float.zero) { $0 + simd_distance_squared($1.0, $1.1) }
    }
    return Double(moves.indices.max { moves[$0] < moves[$1] }!) / 24
  }

  /// Square metres of the main muscles that face the camera, for choosing a view.
  private func seen(_ lift: Lift, _ skinner: Skinner, _ pose: PoseFrame, yaw: Float) -> Float {
    let out = SIMD3<Float>(sin(yaw * .pi / 180), 0.15, cos(yaw * .pi / 180))
    var area: Float = 0
    for (face, muscle) in skinner.muscleOfTriangle.enumerated() where muscle > 0 {
      guard Int(muscle) <= lift.muscles.count, MuscleTone.role(lift.muscles[Int(muscle) - 1].share) == .main else { continue }
      let p = (0..<3).map { pose.points[Int(skinner.triangles[3 * face + $0])] }
      area += max(0, simd_dot(simd_cross(p[1] - p[0], p[2] - p[0]), out)) / 2
    }
    return area
  }

  /// At this size only the hardest working muscles stay readable.
  private func mainMuscles(_ lift: Lift, _ skinner: Skinner, dark: Bool) -> [SIMD4<Float>] {
    var paint = [SIMD4<Float>](repeating: .zero, count: skinner.pointCount)
    let shares = lift.muscles.map(\.share)
    for (i, share) in shares.enumerated() where MuscleTone.role(share) == .main {
      let only = MuscleLoad(skinner, shares: shares.map { _ in 1 }, only: i + 1).paint(dark: dark)
      for v in paint.indices where only[v].w > paint[v].w { paint[v] = only[v] }
    }
    return paint
  }

  /// Fits the smallest circle around the body to the round icon. Equipment may run off the edge.
  private func aim(_ stage: LiftStageView, _ pose: PoseFrame, yaw: Float, pitch: Float, fill: Float) {
    let (y, p) = (yaw * .pi / 180, pitch * .pi / 180)
    let out = SIMD3<Float>(sin(y) * cos(p), sin(p), cos(y) * cos(p))
    let right = SIMD3<Float>(cos(y), 0, -sin(y)), up = simd_cross(out, right)
    let flat = pose.points.map { SIMD2(simd_dot($0, right), simd_dot($0, up)) }
    // Walks towards the farthest point in ever smaller steps (Badoiu and Clarkson).
    var center = flat[0]
    for i in 1...400 {
      let far = flat.max { simd_distance_squared($0, center) < simd_distance_squared($1, center) }!
      center += (far - center) / Float(i + 1)
    }
    let radius = flat.map { simd_distance($0, center) }.max()!
    let depths = pose.points.map { simd_dot($0, out) }, middle = (depths.min()! + depths.max()!) / 2
    let target = right * center.x + up * center.y + out * middle
    let distance = radius / fill / tan(LiftStageView.lens * .pi / 360)
    stage.camera.look(at: target, from: target + out * distance, relativeTo: nil)
    stage.lightRig.position = target
    stage.lightRig.orientation = simd_quatf(angle: y, axis: [0, 1, 0])
  }

  private func picture(_ stage: LiftStageView, on color: UIColor) async throws -> CGImage {
    stage.view.environment.background = .color(color)
    try await Task.sleep(for: .milliseconds(60))
    let image = await withCheckedContinuation { done in stage.view.snapshot(saveToHDR: false) { done.resume(returning: $0) } }
    return try #require(image?.cgImage)
  }

  /// Works out how see-through each point is from the same picture on black and on white.
  private func cutOut(_ black: CGImage, _ white: CGImage) throws -> UIImage {
    let size = 2 * Int(Self.side)
    func pixels(_ image: CGImage) throws -> [UInt8] {
      var bytes = [UInt8](repeating: 0, count: size * size * 4)
      try bytes.withUnsafeMutableBytes { raw in
        let context = try #require(CGContext(
          data: raw.baseAddress, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
          space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
      }
      return bytes
    }
    let b = try pixels(black), w = try pixels(white)
    var result = [UInt8](repeating: 0, count: b.count)
    for i in stride(from: 0, to: b.count, by: 4) {
      let gap = (0..<3).map { Int(w[i + $0]) - Int(b[i + $0]) }.reduce(0, +) / 3
      let alpha = min(255, max(0, 255 - gap))
      result[i + 3] = UInt8(alpha)
      for k in 0..<3 { result[i + k] = UInt8(min(alpha, Int(b[i + k]))) } // premultiplied
    }
    let provider = try #require(CGDataProvider(data: Data(result) as CFData))
    let image = try #require(CGImage(
      width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: size * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: .init(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
      provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
    return UIImage(cgImage: image)
  }
}
