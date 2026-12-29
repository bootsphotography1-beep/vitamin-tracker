import MikeExercise3D
import SwiftUI

/// The player as Mike shows it, plus the lab's launch arguments.
struct LiftScreen: View {
  let lift: Lift
  let options: LabOptions

  var body: some View {
    LiftPlayer(lift, body: options.body, angle: options.angle, seek: options.seek, frameRate: options.rate, onReady: ready)
      .navigationTitle(lift.name)
      .navigationBarTitleDisplayMode(.inline)
  }

  private func ready(_ view: LiftStageView) {
    guard options.profile > 0 else { return }
    Task {
      // Let the launch settle, then measure.
      try? await Task.sleep(for: .seconds(2))
      let report = await view.profile(for: options.profile)
      let data = try? JSONEncoder().encode(report)
      try? data?.write(to: .documentsDirectory.appending(path: "profile.json"))
    }
  }
}
