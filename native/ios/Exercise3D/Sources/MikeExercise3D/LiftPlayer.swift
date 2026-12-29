import SwiftUI

/// The words on the player. English unless the app passes its own language.
@available(iOS 18, *)
public struct LiftWords: Codable, Sendable {
  public var title: String?
  public var close = "Close", play = "Play", pause = "Pause"
  public var fullSpeed = "Full speed", halfSpeed = "Half speed"
  public var male = "Male", female = "Female"
  public var best = "Best", front = "Front", side = "Side", back = "Back"
  public var view = "View", onlyThis = "Shows only this muscle"
  public var main = "Main", helpsALot = "Helps a lot", helpsALittle = "Helps a little"
  public var loading = "Loading the tutorial", failed = "The tutorial did not load", retry = "Try again"
  /// Muscle names by their English name in `catalog.json`.
  public var muscles: [String: String] = [:]
  public init() {}

  /// Takes the words that were passed, and keeps English for the rest.
  public init(_ given: [String: Any]) {
    self.init()
    guard let own = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(self)) as? [String: Any],
          let all = try? JSONSerialization.data(withJSONObject: own.merging(given) { $1 }),
          let words = try? JSONDecoder().decode(Self.self, from: all) else { return }
    self = words
  }

  func angle(_ angle: StageAngle) -> String {
    switch angle {
    case .best: best
    case .front: front
    case .side: side
    case .back: back
    }
  }
  func role(_ share: Float) -> String {
    switch MuscleTone.role(share) {
    case .main: main
    case .helpsALot: helpsALot
    case .helpsALittle: helpsALittle
    }
  }
}

/// A lift with its controls: play, speed, views, body and muscles.
@available(iOS 18, *)
public struct LiftPlayer: View {
  private let lift: Lift
  private let words: LiftWords
  private let seek: Double?
  private let frameRate: Int
  private let onReady: (LiftStageView) -> Void
  private let onClose: (() -> Void)?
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

  /// `seek` opens on a still moment of the rep, from 0 to 1. With `onClose` the player draws its own title bar.
  public init(_ lift: Lift, body: LiftBody = .male, angle: StageAngle = .best, seek: Double? = nil,
              frameRate: Int = 60, words: LiftWords = LiftWords(),
              onReady: @escaping (LiftStageView) -> Void = { _ in }, onClose: (() -> Void)? = nil) {
    self.lift = lift
    self.words = words
    self.seek = seek
    self.frameRate = frameRate
    self.onReady = onReady
    self.onClose = onClose
    _figure = State(initialValue: body)
    _angle = State(initialValue: angle)
    // With Reduce Motion on, the rep waits for a tap on Play.
    _isPlaying = State(initialValue: seek == nil && !UIAccessibility.isReduceMotionEnabled)
  }

  public var body: some View {
    VStack(spacing: 0) {
      if let onClose { header(onClose) }
      stage
      controls
    }
    .background(Color.canvas)
  }

  private var title: String { words.title ?? lift.name }

  private func header(_ close: @escaping () -> Void) -> some View {
    HStack(spacing: 12) {
      Text(title)
        .font(.title3.weight(.semibold))
        .foregroundStyle(Color.ink)
        .lineLimit(2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityAddTraits(.isHeader)
      Button(action: close) {
        Image(systemName: "xmark")
          .font(.system(size: 15, weight: .semibold))
          .foregroundStyle(Color.ink)
          .frame(width: 36, height: 36)
          .background(Color.card, in: .circle)
          .overlay { Circle().strokeBorder(Color.line, lineWidth: 1) }
          .frame(width: 44, height: 44)
          .contentShape(.rect)
      }
      .buttonStyle(PressStyle())
      .accessibilityLabel(words.close)
      .accessibilityIdentifier("tutorial-close")
    }
    .padding(.leading, 16)
    .padding(.trailing, 12)
    .padding(.top, 4)
  }

  private var stage: some View {
    LiftStage(lift, body: figure, isPlaying: isPlaying, speed: isSlow ? 0.5 : 1, frameRate: frameRate,
              angle: $angle, muscle: $muscle, onReady: ready, onError: { _ in failed = true })
      .id(attempt)
      .accessibilityLabel(title)
      .accessibilityIdentifier("tutorial-stage")
      .opacity(isReady ? 1 : 0)
      .animation(reduceMotion ? nil : .timingCurve(0.65, 0, 0.35, 1, duration: 0.32), value: isReady)
      .overlay {
        if !isReady, !failed, isSlowToLoad { ProgressView(words.loading).tint(Color.quiet) }
        if failed {
          ContentUnavailableView {
            Label(words.failed, systemImage: "exclamationmark.triangle")
          } actions: {
            Button(words.retry) {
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
      Picker(words.view, selection: $angle) {
        ForEach(StageAngle.allCases) { Text(words.angle($0)).tag(Optional($0)) }
      }
      .pickerStyle(.segmented)

      Wrap(spacing: 8) {
        ForEach(Array(lift.muscles.enumerated()), id: \.offset) { index, item in
          chip(item, number: index + 1)
        }
      }

      HStack {
        Button(isSlow ? words.halfSpeed : words.fullSpeed) { isSlow.toggle() }
          .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
          .accessibilityIdentifier("tutorial-speed")
        Button(isPlaying ? words.pause : words.play, systemImage: isPlaying ? "pause.fill" : "play.fill") { isPlaying.toggle() }
          .labelStyle(.iconOnly)
          .font(.title3)
          .frame(width: 56, height: 56)
          .background(Color.ink, in: .circle)
          .foregroundStyle(Color.canvas)
          .contentTransition(.symbolEffect(.replace))
        Button(figure == .male ? words.male : words.female) { figure = figure == .male ? .female : .male }
          .frame(maxWidth: .infinity, minHeight: 48, alignment: .trailing)
          .accessibilityIdentifier("tutorial-body")
      }
      .font(.subheadline.weight(.medium))
      .foregroundStyle(Color.ink)
      .buttonStyle(PressStyle())
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 8)
    .frame(maxWidth: 640)
  }

  private func chip(_ item: Lift.Muscle, number: Int) -> some View {
    let isOn = muscle == number, name = words.muscles[item.name] ?? item.name
    return Button { muscle = isOn ? nil : number } label: {
      HStack(spacing: 8) {
        Circle().fill(MuscleTone.color(item.share, dark: scheme == .dark)).frame(width: 10, height: 10)
        Text(name).font(.subheadline.weight(.medium)).foregroundStyle(Color.ink)
      }
      .padding(.horizontal, 12)
      .frame(height: 36)
      .background(Color.card, in: .capsule)
      .overlay { Capsule().strokeBorder(isOn ? Color.ink : Color.line, lineWidth: isOn ? 2 : 1) }
      .padding(.vertical, 4)
      .contentShape(.rect)
    }
    .buttonStyle(PressStyle())
    .accessibilityLabel(name)
    .accessibilityValue(words.role(item.share))
    .accessibilityHint(words.onlyThis)
    .accessibilityAddTraits(isOn ? .isSelected : [])
  }

  private func ready(_ view: LiftStageView) {
    if let seek { view.seek(to: seek) }
    isReady = true
    onReady(view)
  }
}

@available(iOS 18, *)
extension Color {
  private init(_ dark: UInt32, _ light: UInt32) {
    self.init(uiColor: UIColor { UIColor(rgb: $0.userInterfaceStyle == .dark ? dark : light) })
  }
  public static let canvas = Color(0x100F0E, 0xFBFBFA)
  public static let card = Color(0x262422, 0xFFFFFF)
  public static let ink = Color(0xECE8E2, 0x100F0E)
  public static let quiet = Color(0xBAB5AD, 0x565B60)
  static let line = Color(0x36332E, 0xDEDEDE)
}

@available(iOS 18, *)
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
@available(iOS 18, *)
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
