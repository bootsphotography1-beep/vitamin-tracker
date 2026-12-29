import MikeExercise3D
import SwiftUI

/// Mike Lift Lab: a separate app to look at, test and measure the 3D lifts.
///
/// Launch arguments, for screenshots and profiling:
///   -lift <id> -body male|female -angle best|front|side|back -seek 0...1
///   -theme dark|light -profile <seconds> -rate 30|60
@main
struct LabApp: App {
  private let options = LabOptions()
  var body: some Scene {
    WindowGroup {
      LiftList(options: options)
        .preferredColorScheme(options.scheme)
    }
  }
}

struct LabOptions {
  private let store = UserDefaults.standard
  var lift: String? { store.string(forKey: "lift") }
  var body: LiftBody { store.string(forKey: "body").flatMap(LiftBody.init) ?? .male }
  var angle: StageAngle { store.string(forKey: "angle").flatMap(StageAngle.init) ?? .best }
  var seek: Double? { store.object(forKey: "seek") == nil ? nil : store.double(forKey: "seek") }
  var profile: Double { store.double(forKey: "profile") }
  var rate: Int { store.object(forKey: "rate") == nil ? 60 : store.integer(forKey: "rate") }
  var scheme: ColorScheme? {
    switch store.string(forKey: "theme") {
    case "dark": .dark
    case "light": .light
    default: nil
    }
  }
}
