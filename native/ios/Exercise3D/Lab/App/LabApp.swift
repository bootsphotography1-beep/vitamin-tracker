import MikeExercise3D
import SwiftUI

/// Mike Lift Lab: a separate app to look at, test and measure the 3D lifts.
///
/// Launch arguments, for screenshots and profiling:
///   -lift <id> -body male|female -angle best|front|side|back -seek 0...1
///   -theme dark|light -stageOnly YES -profile <seconds> -rate 30|60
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
  var stageOnly: Bool { store.bool(forKey: "stageOnly") }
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

extension Color {
  init(_ dark: UInt32, _ light: UInt32) {
    self.init(uiColor: UIColor { traits in
      let c = traits.userInterfaceStyle == .dark ? dark : light
      return UIColor(red: CGFloat(c >> 16 & 255) / 255, green: CGFloat(c >> 8 & 255) / 255,
                     blue: CGFloat(c & 255) / 255, alpha: 1)
    })
  }
  static let canvas = Color(0x100F0E, 0xFBFBFA)
  static let card = Color(0x262422, 0xFFFFFF)
  static let ink = Color(0xECE8E2, 0x100F0E)
  static let quiet = Color(0xBAB5AD, 0x565B60)
  static let line = Color(0x36332E, 0xDEDEDE)
}
