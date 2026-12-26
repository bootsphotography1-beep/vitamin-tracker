import SwiftUI

// MARK: - Look

/// Mike's dark palette, the same values as RingTheme in the widgets, on the watch's black.
private enum Palette {
    static let card = Color(rgb: 0x262422)
    static let ink = Color(rgb: 0xECE8E2)
    static let quiet = Color(rgb: 0xBAB5AD)
    static let track = Color(rgb: 0x36332E)
    static let edge = Color(rgb: 0xFFFCF6).opacity(0.12)
    /// Training's own green.
    static let green = Color(rgb: 0x39CB86)
    static let onGreen = Color(rgb: 0x11100F)
}

private extension Color {
    init(rgb: UInt32) {
        self.init(red: Double((rgb >> 16) & 255) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

private enum Motion {
    /// One screen making way for the next: settles without a bounce.
    static let screen = Animation.spring(response: 0.46, dampingFraction: 0.9)
    static let value = Animation.spring(response: 0.3, dampingFraction: 0.86)
    static let press = Animation.spring(response: 0.22, dampingFraction: 0.8)
    static let fade = Animation.easeInOut(duration: 0.2)
}

/// Comes forward as it fades in and steps back as it leaves. With Reduce Motion it only fades.
private struct Step: ViewModifier {
    let scale: CGFloat
    let shift: CGFloat
    let opacity: Double

    func body(content: Content) -> some View {
        content.scaleEffect(scale).offset(x: shift).opacity(opacity)
    }
}

private extension AnyTransition {
    static func step(_ reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .asymmetric(
            insertion: .modifier(active: Step(scale: 0.94, shift: 18, opacity: 0), identity: Step(scale: 1, shift: 0, opacity: 1)),
            removal: .modifier(active: Step(scale: 0.94, shift: -18, opacity: 0), identity: Step(scale: 1, shift: 0, opacity: 1)))
    }
}

private struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .opacity(configuration.isPressed ? 0.75 : 1)
            .animation(Motion.press, value: configuration.isPressed)
    }
}

private extension View {
    func card(_ stroke: Color = Palette.edge, width: CGFloat = 1) -> some View {
        background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Palette.card))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(stroke, lineWidth: width))
    }
}

private extension WatchWorkoutState.PlannedSet {
    var weightText: String {
        let number = (weight ?? 0).formatted(.number.precision(.fractionLength(0...2)))
        return load == .added ? "+\(number)" : number
    }

    /// "82.5 kg × 8", or only the reps when there is no weight.
    func summary(_ labels: WatchWorkoutState.Labels) -> String {
        guard load != .none, let weight, weight > 0 else { return "\(reps) \(labels.reps.lowercased())" }
        return "\(weightText) \(unitLabel) × \(reps)"
    }
}

// MARK: - Root

struct RootView: View {
    @ObservedObject var store: WorkoutStore
    @ObservedObject var heartRate: HeartRateSession
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var page = 0

    var body: some View {
        ZStack {
            if store.phase == .idle || store.phase == .empty {
                IdleView(title: store.phase == .empty ? store.model.workout?.name ?? "" : store.model.labels.idleTitle,
                         detail: store.phase == .empty ? store.model.labels.empty : store.model.labels.idleBody, heartRate: heartRate)
                    .transition(.step(reduceMotion))
            } else if let workout = store.model.workout {
                TabView(selection: $page) {
                    NowView(phase: store.phase, workout: workout, labels: store.model.labels, bpm: heartRate.bpm, store: store)
                        .tag(0)
                    NextView(workout: workout, resting: isResting, progress: progress(workout), labels: store.model.labels, heartRate: heartRate)
                        .tag(1)
                }
                .tabViewStyle(.page)
                // Only a fade: moved or scaled on its way in, a paged view settles under the clock.
                .transition(.opacity)
            }
        }
        .animation(reduceMotion ? Motion.fade : Motion.screen, value: store.phase == .idle || store.phase == .empty)
        // A logged set or a rest that is up is always worth the first page.
        .onChange(of: store.phase) { _ in
            withAnimation(reduceMotion ? Motion.fade : Motion.screen) { page = 0 }
        }
        #if DEBUG
        .onAppear { if UserDefaults.standard.string(forKey: "mikeDemo") == "next" { page = 1 } }
        #endif
    }

    private var isResting: Bool {
        if case .rest = store.phase { return true }
        return store.phase == .restUp
    }

    private func progress(_ workout: WatchWorkoutState.Workout) -> String {
        store.model.labels.progress
            .replacingOccurrences(of: "{done}", with: "\(workout.done)")
            .replacingOccurrences(of: "{total}", with: "\(workout.total)")
    }
}

// MARK: - Now

/// The first page. It gets plain values, so a screen on its way out keeps showing what it showed.
private struct NowView: View {
    let phase: WorkoutStore.Phase
    let workout: WatchWorkoutState.Workout
    let labels: WatchWorkoutState.Labels
    let bpm: Int?
    let store: WorkoutStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            switch phase {
            case .set(let id):
                if let set = workout.sets.first {
                    ActiveSetView(set: set, labels: labels, bpm: bpm, store: store)
                        .id(id)
                        .transition(.step(reduceMotion))
                }
            case .rest(let rest):
                RestView(rest: rest, isUp: false, next: workout.sets.first, labels: labels, store: store)
                    .transition(.step(reduceMotion))
            case .restUp:
                RestView(rest: nil, isUp: true, next: workout.sets.first, labels: labels, store: store)
                    .transition(.step(reduceMotion))
            case .done, .empty, .idle:
                DoneView(labels: labels).transition(.step(reduceMotion))
            }
        }
        .animation(reduceMotion ? Motion.fade : Motion.screen, value: phase)
        .padding(.horizontal, 4)
        // Down to just above the page dots: on the smallest watch every point goes to − and +.
        .padding(.bottom, -8)
    }
}

private struct SetHeader: View {
    let title: String
    let detail: String
    var bpm: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Palette.ink)
                .minimumScaleFactor(0.75)
            HStack(spacing: 4) {
                Text(detail).foregroundStyle(Palette.quiet)
                Spacer(minLength: 0)
                if let bpm {
                    Image(systemName: "heart.fill").font(.system(size: 10)).foregroundStyle(.pink)
                    Text("\(bpm)").foregroundStyle(Palette.ink).monospacedDigit()
                }
            }
            .font(.system(size: 14, weight: .medium))
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Active set

private struct ActiveSetView: View {
    let set: WatchWorkoutState.PlannedSet
    let labels: WatchWorkoutState.Labels
    let bpm: Int?
    let store: WorkoutStore
    @FocusState private var focus: WatchWorkoutModel.Field?
    @State private var needsWeight = false

    var body: some View {
        VStack(spacing: 4) {
            SetHeader(title: set.exercise, detail: set.detail, bpm: bpm)
            if set.load != .none {
                ValueRow(label: labels.weight, value: set.weightText, unit: set.unitLabel, number: set.weight ?? 0, isFocused: focus == .weight,
                         isMissing: needsWeight, crownStep: 0.5) { store.nudge(.weight, steps: $0, haptic: $1) }
                    .focused($focus, equals: .weight)
            }
            ValueRow(label: labels.reps, value: "\(set.reps)", unit: labels.reps.lowercased(), number: Double(set.reps), isFocused: focus == .reps,
                     isMissing: false, crownStep: 1) { store.nudge(.reps, steps: $0, haptic: $1) }
                .focused($focus, equals: .reps)
            Button {
                guard !store.completeSet() else { return }
                focus = .weight
                withAnimation(Motion.value) { needsWeight = true }
            } label: {
                Text(labels.log)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.onGreen)
                    .frame(maxWidth: .infinity, minHeight: 36)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Palette.green))
            }
            .buttonStyle(PressStyle())
        }
        .onAppear { focus = set.load == .none ? .reps : .weight }
        .onChange(of: set.weight) { _ in withAnimation(Motion.value) { needsWeight = false } }
    }
}

/// A value between − and +. The one with the green edge also follows the crown; tap the other to switch.
private struct ValueRow: View {
    let label: String
    let value: String
    let unit: String
    let number: Double
    let isFocused: Bool
    let isMissing: Bool
    let crownStep: Double
    /// How many taps' worth, and whether it still needs a click on the wrist.
    let change: (Double, Bool) -> Void
    /// Free-running, so turning the crown never rounds a value that is not on its grid.
    @State private var crown = 0.0
    @State private var detent = 0.0

    var body: some View {
        HStack(spacing: 0) {
            StepButton(symbol: "minus") { change(-1, true) }
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value)
                    .font(.system(size: 28, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(number > 0 ? Palette.ink : Palette.quiet)
                    .contentTransition(.numericText())
                Text(unit)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Palette.quiet)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
            .focusable()
            .digitalCrownRotation($crown, from: -100_000, through: 100_000, by: 1, sensitivity: .medium,
                                  isContinuous: false, isHapticFeedbackEnabled: true)
            StepButton(symbol: "plus") { change(1, true) }
        }
        .frame(maxHeight: 52)
        .card(isMissing ? .pink : isFocused ? Palette.green : Palette.edge, width: isMissing || isFocused ? 1.5 : 1)
        .animation(Motion.value, value: isFocused)
        .animation(Motion.value, value: value)
        .onChange(of: crown) { turned in
            let next = turned.rounded()
            guard next != detent else { return }
            change((next - detent) * crownStep, false)
            detent = next
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue("\(value) \(unit)")
        .accessibilityAdjustableAction { change($0 == .increment ? 1 : -1, true) }
    }
}

private struct StepButton: View {
    let symbol: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Palette.ink)
                .frame(width: 44)
                .frame(maxHeight: .infinity)
        }
        .buttonStyle(PressStyle())
    }
}

// MARK: - Rest

private struct RestView: View {
    /// Nil once it is up.
    let rest: WatchWorkoutState.Rest?
    let isUp: Bool
    let next: WatchWorkoutState.PlannedSet?
    let labels: WatchWorkoutState.Labels
    let store: WorkoutStore
    @State private var drawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 4) {
            // Side by side, so the countdown gets the whole height above the buttons on the smallest watch too.
            GeometryReader { area in
                let side = min(area.size.width * (next == nil ? 1 : 0.52), area.size.height)
                HStack(spacing: 8) {
                    ring(side)
                    if let next {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(labels.next).foregroundStyle(Palette.quiet)
                            Text(next.exercise)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Palette.ink)
                                .lineLimit(3)
                            Text(next.summary(labels)).foregroundStyle(Palette.quiet).lineLimit(1)
                        }
                        .font(.system(size: 13, weight: .medium))
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityElement(children: .combine)
                    }
                }
                .frame(width: area.size.width, height: area.size.height)
            }
            HStack(spacing: 4) {
                control(labels.less, spoken: labels.lessLabel) { store.adjustRest(by: -store.model.state.restStep) }
                control(labels.skip, spoken: labels.skip) { store.skipRest() }
                control(labels.more, spoken: labels.moreLabel) { store.adjustRest(by: store.model.state.restStep) }
            }
            .opacity(isUp ? 0 : 1)
            .disabled(isUp)
        }
        .onAppear { withAnimation(Animation.easeInOut(duration: 0.6)) { drawn = true } }
    }

    private func ring(_ side: CGFloat) -> some View {
        ZStack {
            RestRing(end: rest?.endAt ?? 0, seconds: rest?.seconds ?? 1, drawn: drawn || reduceMotion ? 1 : 0, full: isUp ? 1 : 0)
            VStack(spacing: 0) {
                if let rest {
                    Text(timerInterval: Date(timeIntervalSince1970: rest.endAt / 1000 - rest.seconds)...Date(timeIntervalSince1970: rest.endAt / 1000),
                         countsDown: true, showsHours: false)
                        .font(.system(size: side * 0.3, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                    Text(labels.rest)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Palette.quiet)
                        .lineLimit(1)
                } else {
                    Text(labels.restUp)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.green)
                        .lineLimit(2)
                }
            }
            .multilineTextAlignment(.center)
            .minimumScaleFactor(0.6)
            .padding(.horizontal, 12)
        }
        .frame(width: side, height: side)
        .accessibilityElement(children: .combine)
    }

    private func control(_ title: String, spoken: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.horizontal, 4)
                .frame(maxWidth: .infinity, minHeight: 36)
                .card()
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(spoken)
    }
}

/// Follows the clock by itself. Only a new length or the end of the rest is animated, so ±15s
/// glides to its place instead of jumping there.
private struct RestRing: View, Animatable {
    var end: Double
    var seconds: Double
    var drawn: Double
    var full: Double

    var animatableData: AnimatablePair<AnimatablePair<Double, Double>, AnimatablePair<Double, Double>> {
        get { .init(.init(end, seconds), .init(drawn, full)) }
        set {
            end = newValue.first.first
            seconds = newValue.first.second
            drawn = newValue.second.first
            full = newValue.second.second
        }
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 20)) { context in
            let left = WatchWorkoutState.Rest(setId: "", endAt: end, seconds: seconds)
                .progress(at: context.date.timeIntervalSince1970 * 1000) * drawn
            ZStack {
                Circle().stroke(Palette.track, lineWidth: 7)
                Circle().trim(from: 0, to: left + (1 - left) * full)
                    .stroke(Palette.green, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
            .padding(3.5)
        }
        .accessibilityHidden(true)
    }
}

// MARK: - What's next

private struct NextView: View {
    let workout: WatchWorkoutState.Workout
    let resting: Bool
    let progress: String
    let labels: WatchWorkoutState.Labels
    @ObservedObject var heartRate: HeartRateSession

    /// The set after the one on the first page, then where each later exercise starts.
    private var upcoming: [WatchWorkoutState.PlannedSet] {
        let rest = resting ? workout.sets[...] : workout.sets.dropFirst()
        guard let first = rest.first else { return [] }
        var seen: Set = [first.liftId]
        return [first] + rest.filter { seen.insert($0.liftId).inserted }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(labels.next)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.ink)
                    Spacer(minLength: 0)
                    Text(progress)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Palette.quiet)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, 4)
                .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                if upcoming.isEmpty {
                    Text(workout.sets.isEmpty ? labels.done : labels.last)
                        .font(.system(size: 15))
                        .foregroundStyle(Palette.quiet)
                        .padding(.horizontal, 4)
                }
                ForEach(upcoming) { set in
                    VStack(alignment: .leading, spacing: 1) {
                        Text(set.exercise)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Palette.ink)
                            .lineLimit(2)
                        Text(set.detail).foregroundStyle(Palette.quiet)
                        Text(set.summary(labels)).foregroundStyle(set.id == upcoming.first?.id ? Palette.green : Palette.quiet)
                    }
                    .font(.system(size: 13, weight: .medium))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .card()
                    .accessibilityElement(children: .combine)
                }
                HeartRateStatus(session: heartRate)
            }
            .padding(.horizontal, 4)
            .padding(.bottom, 12)
        }
    }
}

// MARK: - Idle, done, heart rate

private struct IdleView: View {
    let title: String
    let detail: String
    @ObservedObject var heartRate: HeartRateSession

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Image("WidgetMark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 40, height: 40)
                    .accessibilityHidden(true)
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.ink)
                Text(detail)
                    .font(.system(size: 14))
                    .foregroundStyle(Palette.quiet)
                HeartRateStatus(session: heartRate)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 8)
            .padding(.top, 4)
        }
    }
}

private struct DoneView: View {
    let labels: WatchWorkoutState.Labels
    @State private var drawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 8) {
            ZStack {
                Circle().trim(from: 0, to: drawn || reduceMotion ? 1 : 0)
                    .stroke(Palette.green, style: StrokeStyle(lineWidth: 6, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Image(systemName: "checkmark")
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(Palette.green)
                    .scaleEffect(drawn || reduceMotion ? 1 : 0.8)
                    .opacity(drawn || reduceMotion ? 1 : 0)
            }
            .frame(width: 56, height: 56)
            .accessibilityHidden(true)
            Text(labels.done)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Palette.ink)
            Text(labels.doneBody)
                .font(.system(size: 14))
                .foregroundStyle(Palette.quiet)
                .fixedSize(horizontal: false, vertical: true)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { withAnimation(Animation.easeInOut(duration: 0.6)) { drawn = true } }
    }
}

/// Only there while the watch shares heart rate, or when that just failed.
private struct HeartRateStatus: View {
    @ObservedObject var session: HeartRateSession

    var body: some View {
        if !session.status.isEmpty {
            VStack(spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "heart.fill").foregroundStyle(.pink)
                    Text(session.status).foregroundStyle(Palette.quiet).monospacedDigit()
                }
                .font(.system(size: 13, weight: .medium))
                if session.active {
                    Button("Stop sharing", role: .destructive) { session.stop() }
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 8)
        }
    }
}
