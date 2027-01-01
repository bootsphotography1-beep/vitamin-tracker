import Foundation
import RealityKit
import Testing
import UIKit
import simd
@testable import MikeExercise3D

private let library = LiftLibrary.bundled

private struct Golden: Decodable {
  let clip: String
  let frame: Int
  let vertices: [Int]
  let points, normals: [[Float]]
  let bar: [Float]?
  let places, ends: [Float]
}

@Suite struct LibraryTests {
  @Test func holdsTheEightCoreLifts() throws {
    #expect(try library.lifts().map(\.id) == [
      "barbell-squat", "barbell-bench-press", "barbell-overhead-press", "barbell-deadlift",
      "machine-leg-press", "lat-pulldown", "barbell-bent-over-row", "dumbbell-curl",
    ])
  }

  @Test func shipsBothLicencesAndNoUpstreamBranding() throws {
    let notices = try library.notices()
    #expect(notices.contains("Copyright (c) 2026 Mustafa Cihat Aykaş"))
    #expect(notices.contains("Copyright (c) 2026 devteamdrew"))
    #expect(notices.components(separatedBy: "Permission is hereby granted").count == 3)
    let files = FileManager.default.enumerator(at: library.folder, includingPropertiesForKeys: nil)!
    for case let url as URL in files where !url.hasDirectoryPath {
      let bytes = try Data(contentsOf: url)
      for name in ["TalktoFit", "talktofit", "TTF1"] {
        #expect(bytes.range(of: Data(name.utf8)) == nil, "\(url.lastPathComponent) mentions \(name)")
      }
    }
  }

  @Test func refusesDamagedFiles() {
    for bytes in ["", "MK3D", "MK3D but not really a clip", "TTF1 but not really a clip"] {
      #expect(throws: (any Error).self) { try LiftFile<ClipHeader>(Data(bytes.utf8), name: "test") }
    }
    #expect(throws: (any Error).self) { try library.assets("../catalog", .male) }
  }
}

@Suite struct SkinnerTests {
  /// Points, normals and equipment match the upstream web player for every lift and body.
  @Test func matchesTheReferenceSkinner() throws {
    let url = try #require(Bundle.module.url(forResource: "golden-poses", withExtension: "json"))
    let golden = try JSONDecoder().decode([Golden].self, from: Data(contentsOf: url))
    #expect(golden.count == 32)
    for pose in golden {
      let cut = try #require(pose.clip.lastIndex(of: "-"))
      let body = try #require(LiftBody(rawValue: String(pose.clip[pose.clip.index(after: cut)...])))
      let assets = try library.assets(String(pose.clip[..<cut]), body)
      let skinner = try Skinner(clip: assets.clip, rig: assets.rig)
      let frame = skinner.makeFrame()
      skinner.solve(Double(pose.frame), into: frame)
      var offset: Float = 0, bend: Float = 1
      for (i, v) in pose.vertices.enumerated() {
        let p = pose.points[i], n = pose.normals[i]
        offset = max(offset, simd_distance(frame.points[v], SIMD3(p[0], p[1], p[2])))
        bend = min(bend, simd_dot(frame.normals[v], SIMD3(n[0], n[1], n[2])))
      }
      #expect(offset < 0.0002, "\(pose.clip) is \(offset) m off")
      #expect(bend > 0.995, "\(pose.clip) normals")
      if let bar = pose.bar { #expect(simd_distance(frame.bar, SIMD3(bar[0], bar[1], bar[2])) < 0.0001) }
      for (i, end) in frame.ends.enumerated() {
        #expect(simd_distance(end, SIMD3(pose.ends[3 * i], pose.ends[3 * i + 1], pose.ends[3 * i + 2])) < 0.0001)
      }
      for (i, place) in frame.machines.enumerated() {
        let v = pose.places[7 * i..<7 * i + 3].map { $0 }
        #expect(simd_distance(place.position, SIMD3(v[0], v[1], v[2])) < 0.0001)
      }
    }
  }

  @Test(arguments: LiftBody.allCases)
  func staysInItsSpaceAndLoops(_ body: LiftBody) throws {
    for lift in try library.lifts() {
      let assets = try library.assets(lift.id, body)
      let skinner = try Skinner(clip: assets.clip, rig: assets.rig)
      #expect(skinner.frames == lift.frames)
      #expect(assets.clip.header.groups.count == lift.muscles.count + 1)
      let low = assets.clip.header.bounds[0] - 0.12, high = assets.clip.header.bounds[1] + 0.12
      let frame = skinner.makeFrame(), again = skinner.makeFrame()
      for step in 0..<6 {
        skinner.solve(Double(lift.frames) * Double(step) / 6 + 0.5, into: frame)
        #expect(frame.points.allSatisfy { all($0 .>= low) && all($0 .<= high) }, "\(lift.id) step \(step)")
      }
      skinner.solve(3.25, into: frame)
      skinner.solve(3.25 + Double(lift.frames), into: again)
      #expect(zip(frame.points, again.points).allSatisfy { simd_distance($0, $1) < 1e-5 })
    }
  }

  /// At 60 Hz every other picture falls between two frames, also between the last one and the first.
  @Test(arguments: LiftBody.allCases)
  func theLoopHasNoSeam(_ body: LiftBody) throws {
    for lift in try library.lifts() {
      let assets = try library.assets(lift.id, body)
      let skinner = try Skinner(clip: assets.clip, rig: assets.rig)
      let last = skinner.makeFrame(), between = skinner.makeFrame(), first = skinner.makeFrame()
      skinner.solve(Double(lift.frames) - 1, into: last)
      skinner.solve(Double(lift.frames) - 0.5, into: between)
      skinner.solve(0, into: first)
      var jump: Float = 0
      for i in between.points.indices {
        jump = max(jump, simd_distance(between.points[i], (last.points[i] + first.points[i]) / 2))
      }
      #expect(jump < 0.001, "\(lift.id) jumps \(jump) m at the seam")
    }
  }

  /// Real reps lower the bar slower than they lift it, and squats and pulls keep it over the feet.
  @Test func barbellsMoveLikeRealReps() throws {
    var bars = 0
    for lift in try library.lifts() {
      for body in LiftBody.allCases {
        let assets = try library.assets(lift.id, body)
        guard assets.clip.has("bar") else { continue }
        bars += 1
        let path = try assets.clip.points("bar"), speeds = zip(path.dropFirst(), path).map { ($0.y - $1.y) * 30 }
        #expect(speeds.count { $0 < -0.05 } > speeds.count { $0 > 0.05 }, "\(lift.id) drops the bar")
        #expect(speeds.max()! > -speeds.min()!, "\(lift.id) lifts slower than it lowers")
        let steps = zip(speeds.dropFirst(), speeds).map { abs($0 - $1) }
        #expect(steps.max()! < 0.3, "\(lift.id) jerks the bar")
        let drift = path.map(\.z).max()! - path.map(\.z).min()!
        if ["barbell-squat", "barbell-deadlift"].contains(lift.id) { #expect(drift < 0.01, "\(lift.id)") }
        if lift.id == "barbell-bench-press" { #expect(drift > 0.05, "The bench press has a J-curve") }
      }
    }
    #expect(bars == 10)
  }

  @Test func lightsOnlyTheChosenMuscle() throws {
    let lift = try #require(try library.lifts().first)
    let assets = try library.assets(lift.id, .male)
    let skinner = try Skinner(clip: assets.clip, rig: assets.rig)
    let shares = lift.muscles.map(\.share)
    let all = MuscleLoad(skinner, shares: shares), one = MuscleLoad(skinner, shares: shares, only: 1)
    let lit = { (load: MuscleLoad) in load.coverage.count { $0 > 0.5 } }
    #expect(lit(one) > 0 && lit(one) < lit(all) && lit(all) < skinner.pointCount / 2)
    #expect(all.coverage.allSatisfy { (0...1.0001).contains($0) })
  }

  /// Prints the cost of one pose. Only a release build gives the honest number, so debug keeps it short.
  /// The camera frames these bounds, so whatever sticks out would be cut off.
  @Test func boundsHoldTheWholeBar() throws {
    var bars = 0
    for lift in try library.lifts() {
      for body in LiftBody.allCases {
        let assets = try library.assets(lift.id, body), header = assets.clip.header
        guard let prop = header.prop, assets.clip.has("bar") else { continue }
        bars += 1
        let gear = try #require(assets.gear[prop]).points("positions"), path = try assets.clip.points("bar")
        let low = gear.reduce(gear[0], simd_min) + path.reduce(path[0], simd_min)
        let high = gear.reduce(gear[0], simd_max) + path.reduce(path[0], simd_max)
        #expect(all(low .>= header.bounds[0] - 0.001) && all(high .<= header.bounds[1] + 0.001), "\(lift.id)")
      }
    }
    #expect(bars == 10)
  }

  @Test func measuresSkinning() throws {
    #if DEBUG
    let lifts = try library.lifts().prefix(1), rounds = 20
    #else
    let lifts = try library.lifts()[...], rounds = 300
    #endif
    var lines: [String] = []
    for body in LiftBody.allCases {
      for lift in lifts {
        let assets = try library.assets(lift.id, body)
        let skinner = try Skinner(clip: assets.clip, rig: assets.rig)
        let frame = skinner.makeFrame()
        var times: [Double] = []
        for i in 0..<rounds + 10 {
          skinner.solve(Double(i) * 0.5, into: frame)
          if i >= 10 { times.append(frame.seconds * 1000) }
        }
        times.sort()
        lines.append(String(format: "SKIN %@-%@ vertices %d median %.3f ms p95 %.3f ms",
                            lift.id, body.rawValue, skinner.weld.count, times[rounds / 2], times[rounds * 95 / 100]))
      }
    }
    print(lines.joined(separator: "\n"))
  }
}

@Suite struct CameraTests {
  private let hero = Lift.Hero(yaw: 148, pitch: 10)

  @Test func sideViewClearsThePressPlatesOnlyForOverheadLifts() {
    for lift in ["barbell-overhead-press", "barbell-push-press", "dumbbell-seated-overhead-press", "arnold-press"] {
      let side = OrbitCamera.pose(.side, for: hero, liftID: lift)
      let degrees: Float = lift.hasPrefix("barbell-") ? 48 : 54
      #expect(abs(side.yaw * 180 / .pi - degrees) < 0.001)
      #expect(OrbitCamera.pose(.front, for: hero, liftID: lift).yaw == 0)
    }
    #expect(OrbitCamera.pose(.side, for: hero, liftID: "barbell-squat").yaw == .pi / 2)
  }

  @Test func sCurveIsSlowFastSlow() {
    let curve = CubicBezier.sCurve
    #expect(curve(0) == 0 && curve(1) == 1)
    #expect(abs(curve(0.5) - 0.5) < 1e-6)
    #expect(curve(0.1) < 0.03 && curve(0.9) > 0.97)
  }

  @Test func fliesTheShortWayAndArrives() {
    var camera = OrbitCamera(.init(yaw: 3, pitch: 0.1))
    camera.fly(to: .init(yaw: -3, pitch: 0.2), at: 0)
    var highest: Float = 0
    for tick in 0...70 {
      camera.advance(to: Double(tick) / 60)
      highest = max(highest, camera.pose.yaw)
    }
    #expect(abs(highest - (2 * .pi - 3)) < 1e-4)
    #expect(!camera.isMoving && abs(camera.pose.pitch - 0.2) < 1e-6)
  }

  @Test func aTouchInterruptsAFlight() {
    var camera = OrbitCamera(.init(yaw: 0, pitch: 0.1))
    camera.fly(to: .init(yaw: 1, pitch: 0.1), at: 0)
    camera.advance(to: 0.4)
    let caught = camera.pose
    camera.grab()
    camera.advance(to: 0.6)
    #expect(camera.pose == caught)
    // A new flight starts from there, without a jump.
    camera.fly(to: .init(yaw: 0, pitch: 0.1), at: 0.6)
    camera.advance(to: 0.6 + 1.0 / 60)
    #expect(abs(camera.pose.yaw - caught.yaw) < 0.01)
  }

  @Test func aFlickRunsOutAndLimitsPullBack() {
    var camera = OrbitCamera(.init(yaw: 0, pitch: 0.1))
    camera.grab()
    camera.drag(yaw: 0, pitch: 5)
    #expect(camera.pose.pitch > OrbitCamera.pitches.upperBound)
    camera.release(velocity: [4, 0])
    for tick in 0...240 { camera.advance(to: Double(tick) / 60) }
    #expect(!camera.isMoving && camera.pose.yaw > 0.8)
    #expect(camera.pose.pitch <= OrbitCamera.pitches.upperBound + 1e-4)
  }

  @Test(arguments: StageAngle.allCases)
  func framesTheWholeBox(_ angle: StageAngle) {
    let camera = OrbitCamera(OrbitCamera.pose(angle, for: hero))
    let low = SIMD3<Float>(-1, 0, -0.4), high = SIMD3<Float>(1, 2, 0.4), lens: Float = 16 * .pi / 180
    for aspect in [Float(0.6), 1, 1.8] {
      let distance = camera.distance(toFit: low, high, aspect: aspect, verticalFieldOfView: lens)
      let out = camera.direction, right = SIMD3<Float>(cos(camera.pose.yaw), 0, -sin(camera.pose.yaw))
      let up = simd_cross(out, right)
      for x in [low.x, high.x] { for y in [low.y, high.y] { for z in [low.z, high.z] {
        let p = SIMD3(x, y, z) - (low + high) / 2, depth = distance - simd_dot(p, out)
        #expect(abs(simd_dot(p, up)) / depth <= tan(lens / 2))
        #expect(abs(simd_dot(p, right)) / depth <= tan(lens / 2) * aspect)
      } } }
    }
  }
}

@Suite struct WordsTests {
  @Test func keepsEnglishForMissingWords() {
    let words = LiftWords(["title": "Kniebeuge", "close": "Schließen", "muscles": ["Quads": "Quadrizeps"], "extra": 1])
    #expect(words.title == "Kniebeuge" && words.close == "Schließen" && words.muscles["Quads"] == "Quadrizeps")
    #expect(words.play == "Play")
    #expect(LiftWords(["close": 3]).close == "Close")
  }
}

// In order: stages share one shader and light cache, and the first test checks that it empties.
@Suite(.serialized) @MainActor struct StageTests {
  @Test func closingLetsGoOfTheStage() async throws {
    weak var gone: LiftStageView?
    try await { @MainActor in
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600)), stage = LiftStageView(dark: true)
      stage.frame = window.bounds
      window.addSubview(stage)
      window.isHidden = false
      let lift = try #require(LiftLibrary.bundled.lifts().first)
      await withCheckedContinuation { done in
        stage.onReady = { done.resume() }
        stage.load(lift, .male, from: .bundled)
      }
      gone = stage
      #expect(LiftStageView.holdsShared)
      stage.tearDown()
      stage.removeFromSuperview()
      LiftStageView.dropShared()
    }()
    for _ in 0..<40 where gone != nil { try await Task.sleep(for: .milliseconds(50)) }
    #expect(gone == nil)
    #expect(!LiftStageView.holdsShared)
  }

  @Test func loadsTheBodyMaterial() async throws {
    let material = try await StudioLook.bodyMaterial()
    for name in ["Fibre", "BodyTint", "RimTint", "RimStrength", "MuscleGlow", "FibreDepth", "BodyRoughness"] {
      #expect(material.parameterNames.contains(name), "\(name)")
    }
  }

  @Test func keepsTheViewPickedWhileLoading() async throws {
    let view = LiftStageView(dark: true), lift = try #require(try library.lifts().first)
    view.frame = CGRect(x: 0, y: 0, width: 390, height: 520)
    view.isPlaying = false
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
      view.onReady = { done.resume() }
      view.onError = { done.resume(throwing: $0) }
      view.load(lift, .male, from: library)
      view.go(to: .side)
    }
    #expect(view.pose == OrbitCamera.pose(.side, for: lift.hero))
  }

  @Test func showsEveryLiftInBothThemes() async throws {
    let view = LiftStageView(dark: true)
    view.frame = CGRect(x: 0, y: 0, width: 390, height: 520)
    view.isPlaying = false
    for (i, lift) in try library.lifts().enumerated() {
      let body: LiftBody = i.isMultiple(of: 2) ? .male : .female
      try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
        view.onReady = { done.resume() }
        view.onError = { done.resume(throwing: $0) }
        view.load(lift, body, from: library)
      }
      #expect(view.shown == lift.id)
      view.isDark.toggle()
    }
  }
}
