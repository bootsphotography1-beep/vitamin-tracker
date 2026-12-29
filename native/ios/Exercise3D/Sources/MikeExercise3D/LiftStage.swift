import SwiftUI

/// The 3D stage for SwiftUI.
///
///     LiftStage(lift, body: .female, angle: $angle, muscle: $muscle)
@available(iOS 18, *)
public struct LiftStage: UIViewRepresentable {
  private let lift: Lift
  private let body3D: LiftBody
  private let library: LiftLibrary
  private let isPlaying: Bool
  private let speed: Double
  private let frameRate: Int
  @Binding private var angle: StageAngle?
  @Binding private var muscle: Int?
  private let onReady: (LiftStageView) -> Void
  private let onError: (any Error) -> Void

  /// `angle` turns nil when the person turns the lifter by hand. `muscle` counts from 1, nil lights them all.
  public init(_ lift: Lift, body: LiftBody = .male, library: LiftLibrary = .bundled, isPlaying: Bool = true,
              speed: Double = 1, frameRate: Int = 60, angle: Binding<StageAngle?>, muscle: Binding<Int?>,
              onReady: @escaping (LiftStageView) -> Void = { _ in }, onError: @escaping (any Error) -> Void = { _ in }) {
    self.lift = lift
    body3D = body
    self.library = library
    self.isPlaying = isPlaying
    self.speed = speed
    self.frameRate = frameRate
    _angle = angle
    _muscle = muscle
    self.onReady = onReady
    self.onError = onError
  }

  @MainActor public final class Coordinator {
    var shown: String?
    var angle: StageAngle?
  }
  public func makeCoordinator() -> Coordinator { Coordinator() }

  public func makeUIView(context: Context) -> LiftStageView {
    LiftStageView(dark: context.environment.colorScheme == .dark)
  }

  public static func dismantleUIView(_ view: LiftStageView, coordinator: Coordinator) { view.tearDown() }

  public func updateUIView(_ view: LiftStageView, context: Context) {
    let memory = context.coordinator
    view.isDark = context.environment.colorScheme == .dark
    view.isPlaying = isPlaying
    view.speed = speed
    if view.frameRate != frameRate { view.frameRate = frameRate }
    view.muscle = muscle
    view.onMuscle = { muscle = $0 }
    view.onTurn = {
      memory.angle = nil
      angle = nil
    }
    view.onReady = { [weak view] in if let view { onReady(view) } }
    view.onError = onError
    let model = "\(lift.id)-\(body3D.rawValue)"
    if memory.shown != model {
      memory.shown = model
      memory.angle = angle
      view.load(lift, body3D, from: library, at: angle ?? .best)
    } else if memory.angle != angle {
      memory.angle = angle
      if let angle { view.go(to: angle) }
    }
  }
}

@available(iOS 18, *)
extension LiftStageView {
  /// Measures the running stage for a while.
  public func profile(for seconds: Double) async -> StageReport {
    meter.isOn = true
    meter.reset(at: CACurrentMediaTime())
    try? await Task.sleep(for: .seconds(seconds))
    let report = meter.report(at: CACurrentMediaTime())
    meter.isOn = false
    return report
  }
}
