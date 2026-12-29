import MikeExercise3D
import SwiftUI

struct LiftScreen: View {
  let lift: Lift
  let options: LabOptions
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var figure: LiftBody
  @State private var angle: StageAngle?
  @State private var muscle: Int?
  @State private var isPlaying: Bool
  @State private var isSlow = false
  @State private var isReady = false
  @State private var failed = false
  /// The very first lift compiles its shaders, which can take a moment.
  @State private var isSlowToLoad = false
  @State private var attempt = 0

  init(lift: Lift, options: LabOptions) {
    self.lift = lift
    self.options = options
    _figure = State(initialValue: options.body)
    _angle = State(initialValue: options.angle)
    // With Reduce Motion on, the rep waits for a tap on Play.
    _isPlaying = State(initialValue: options.seek == nil && !UIAccessibility.isReduceMotionEnabled)
  }

  var body: some View {
    VStack(spacing: 0) {
      stage
      if !options.stageOnly { controls }
    }
    .background(Color.canvas)
    .navigationTitle(lift.name)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar(options.stageOnly ? .hidden : .automatic, for: .navigationBar)
  }

  private var stage: some View {
    LiftStage(lift, body: figure, isPlaying: isPlaying, speed: isSlow ? 0.5 : 1, frameRate: options.rate,
              angle: $angle, muscle: $muscle, onReady: ready, onError: { _ in failed = true })
      .id(attempt)
      .opacity(isReady ? 1 : 0)
      .animation(reduceMotion ? nil : .timingCurve(0.65, 0, 0.35, 1, duration: 0.32), value: isReady)
      .overlay {
        if !isReady, !failed, isSlowToLoad { ProgressView("Loading the lift").tint(Color.quiet) }
        if failed {
          ContentUnavailableView {
            Label("This lift did not load", systemImage: "exclamationmark.triangle")
          } actions: {
            Button("Try again") {
              failed = false
              attempt += 1
            }
          }
        }
      }
      .task {
        try? await Task.sleep(for: .milliseconds(600))
        isSlowToLoad = true
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var controls: some View {
    VStack(alignment: .leading, spacing: 16) {
      Picker("View", selection: $angle) {
        ForEach(StageAngle.allCases) { Text($0.title).tag(Optional($0)) }
      }
      .pickerStyle(.segmented)

      Wrap(spacing: 8) {
        ForEach(Array(lift.muscles.enumerated()), id: \.offset) { index, item in
          chip(item, number: index + 1)
        }
      }

      HStack {
        Button(isSlow ? "Half speed" : "Full speed") { isSlow.toggle() }
          .frame(minWidth: 96, minHeight: 48, alignment: .leading)
          .accessibilityHint("Switches between full and half speed")
        Spacer()
        Button(isPlaying ? "Pause" : "Play", systemImage: isPlaying ? "pause.fill" : "play.fill") { isPlaying.toggle() }
          .labelStyle(.iconOnly)
          .font(.title3)
          .frame(width: 56, height: 56)
          .background(Color.ink, in: .circle)
          .foregroundStyle(Color.canvas)
          .contentTransition(.symbolEffect(.replace))
        Spacer()
        Button(figure == .male ? "Male" : "Female") { figure = figure == .male ? .female : .male }
          .frame(minWidth: 96, minHeight: 48, alignment: .trailing)
          .accessibilityHint("Switches the body")
      }
      .font(.subheadline.weight(.medium))
      .foregroundStyle(Color.ink)
      .buttonStyle(PressStyle())
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 8)
  }

  private func chip(_ item: Lift.Muscle, number: Int) -> some View {
    let isOn = muscle == number
    return Button { muscle = isOn ? nil : number } label: {
      HStack(spacing: 8) {
        Circle().fill(MuscleTone.color(item.share, dark: scheme == .dark)).frame(width: 10, height: 10)
        Text(item.name).font(.subheadline.weight(.medium)).foregroundStyle(Color.ink)
      }
      .padding(.horizontal, 12)
      .frame(height: 36)
      .background(Color.card, in: .capsule)
      .overlay { Capsule().strokeBorder(isOn ? Color.ink : Color.line, lineWidth: isOn ? 2 : 1) }
      .padding(.vertical, 4)
      .contentShape(.rect)
    }
    .buttonStyle(PressStyle())
    .accessibilityLabel(item.name)
    .accessibilityValue(MuscleTone.role(item.share))
    .accessibilityHint("Shows only this muscle")
    .accessibilityAddTraits(isOn ? .isSelected : [])
  }

  private func ready(_ view: LiftStageView) {
    if let seek = options.seek { view.seek(to: seek) }
    isReady = true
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

struct PressStyle: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.97 : 1)
      .opacity(configuration.isPressed ? 0.8 : 1)
      .animation(.timingCurve(0.65, 0, 0.35, 1, duration: 0.12), value: configuration.isPressed)
  }
}

/// Lays chips out in lines.
struct Wrap: Layout {
  let spacing: CGFloat

  private func place(_ width: CGFloat, _ subviews: Subviews) -> (points: [CGPoint], size: CGSize) {
    var points: [CGPoint] = [], x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
    for view in subviews {
      let size = view.sizeThatFits(.unspecified)
      if x > 0, x + size.width > width {
        x = 0
        y += line
        line = 0
      }
      points.append(CGPoint(x: x, y: y))
      x += size.width + spacing
      line = max(line, size.height)
      widest = max(widest, x - spacing)
    }
    return (points, CGSize(width: widest, height: y + line))
  }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    place(proposal.width ?? .infinity, subviews).size
  }
  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (view, point) in zip(subviews, place(bounds.width, subviews).points) {
      view.place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), proposal: .unspecified)
    }
  }
}
