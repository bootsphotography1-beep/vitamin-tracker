import ActivityKit
import Foundation
import SwiftUI
import WidgetKit

// MARK: - Phase

@available(iOS 17.0, *)
private enum MikeWorkoutPhase {
    case resting
    case restUp
    case betweenRests
}

@available(iOS 17.0, *)
private extension ActivityViewContext where Attributes == MikeWorkoutAttributes {
    /// The three phases, derived in one place. The app sets the stale date to
    /// the end of the rest, so `isStale` with a rest present means the countdown
    /// reached zero and the system re-rendered on its own.
    var workoutPhase: MikeWorkoutPhase {
        guard state.rest != nil else { return .betweenRests }
        return isStale ? .restUp : .resting
    }
}

// MARK: - Widget

/// The workout Live Activity: Lock Screen plus Dynamic Island compact, minimal
/// and expanded. All copy comes from the attributes' content state, so the
/// extension needs no strings of its own.
@available(iOS 17.0, *)
struct MikeWorkoutLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MikeWorkoutAttributes.self) { context in
            MikeWorkoutLockScreenView(context: context)
        } dynamicIsland: { context in
            // The island always sits on black, so it always uses the dark palette.
            let theme = WidgetTheme.palette(.dark)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    MikeWorkoutIslandLeading(context: context, theme: theme)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    MikeWorkoutReadout(context: context, theme: theme, width: 88)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if context.workoutPhase == .resting {
                        MikeWorkoutRestProgress(context: context, theme: theme, circular: false)
                    }
                }
            } compactLeading: {
                MikeWorkoutCompactLeading(context: context, theme: theme)
            } compactTrailing: {
                MikeWorkoutCompactTrailing(context: context, theme: theme)
            } minimal: {
                MikeWorkoutMinimal(context: context, theme: theme)
            }
            .keylineTint(theme.clay)
        }
    }
}

// MARK: - Lock Screen

@available(iOS 17.0, *)
private struct MikeWorkoutLockScreenView: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    @Environment(\.colorScheme) private var colorScheme

    private var theme: WidgetTheme { WidgetTheme.palette(colorScheme) }
    private var state: MikeWorkoutAttributes.ContentState { context.state }

    var body: some View {
        VStack(spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                HStack(alignment: .center, spacing: 8) {
                    Image("WidgetMark")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 30, height: 30)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(state.title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(theme.ink)
                            .lineLimit(1)
                            .privacySensitive()
                        // Omit the detail text entirely when there is nothing to say.
                        if !state.detail.isEmpty {
                            Text(state.detail)
                                .font(.system(size: 12))
                                .foregroundStyle(theme.muted)
                                .lineLimit(1)
                                .privacySensitive()
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                Spacer(minLength: 8)
                MikeWorkoutReadout(context: context, theme: theme, width: 96)
            }
            // A thin progress bar only while a rest actually runs.
            if context.workoutPhase == .resting {
                MikeWorkoutRestProgress(context: context, theme: theme, circular: false)
            }
        }
        .padding(16)
        .activityBackgroundTint(theme.background)
        .activitySystemActionForegroundColor(theme.ink)
    }
}

// MARK: - Shared readout

/// The right-hand readout: a small label above large digits. Shared by the Lock
/// Screen and the island's expanded trailing region so both count the same way.
/// Timer texts size greedily, so every digit view gets a fixed width.
@available(iOS 17.0, *)
private struct MikeWorkoutReadout: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    let theme: WidgetTheme
    let width: CGFloat

    private var state: MikeWorkoutAttributes.ContentState { context.state }

    var body: some View {
        VStack(alignment: .trailing, spacing: 2) {
            // "Rest is up" says it all on its own.
            if context.workoutPhase != .restUp {
                Text(context.workoutPhase == .resting ? state.restLabel : state.elapsedLabel)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
            }
            digits
        }
    }

    @ViewBuilder
    private var digits: some View {
        switch context.workoutPhase {
        case .resting:
            if let rest = state.rest {
                Text(timerInterval: rest, countsDown: true)
                    .monospacedDigit()
                    .font(.system(size: 32, weight: .semibold))
                    .foregroundStyle(theme.ink)
                    .multilineTextAlignment(.trailing)
                    .frame(width: width, alignment: .trailing)
            }
        case .restUp:
            // The countdown reached zero; show the done label, never a frozen 0:00.
            Text(state.doneLabel)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(theme.clay)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .multilineTextAlignment(.trailing)
                .frame(width: width, alignment: .trailing)
        case .betweenRests:
            // Elapsed time can reach h:mm:ss, so it may scale down to fit.
            Text(context.attributes.startedAt, style: .timer)
                .monospacedDigit()
                .font(.system(size: 32, weight: .semibold))
                .foregroundStyle(theme.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .multilineTextAlignment(.trailing)
                .frame(width: width, alignment: .trailing)
        }
    }
}

// MARK: - Rest progress

/// The system-driven rest progress. Linear on the Lock Screen and in the
/// island's expanded bottom, circular in the minimal presentation.
@available(iOS 17.0, *)
private struct MikeWorkoutRestProgress: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    let theme: WidgetTheme
    let circular: Bool

    @ViewBuilder
    var body: some View {
        if let rest = context.state.rest {
            if circular {
                ProgressView(timerInterval: rest, countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.circular)
                .tint(theme.clay)
                .accessibilityLabel(context.state.restLabel)
            } else {
                ProgressView(timerInterval: rest, countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.linear)
                .tint(theme.clay)
                .frame(height: 4)
                .accessibilityHidden(true)
            }
        }
    }
}

// MARK: - Dynamic Island

@available(iOS 17.0, *)
private struct MikeWorkoutIslandLeading: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    let theme: WidgetTheme

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            Image("WidgetMark")
                .resizable()
                .scaledToFit()
                .frame(width: 24, height: 24)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(context.state.title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                if !context.state.detail.isEmpty {
                    Text(context.state.detail)
                        .font(.system(size: 11))
                        .foregroundStyle(theme.muted)
                        .lineLimit(1)
                }
            }
        }
    }
}

@available(iOS 17.0, *)
private struct MikeWorkoutCompactLeading: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    let theme: WidgetTheme

    private var phase: MikeWorkoutPhase { context.workoutPhase }

    /// The glyph's label comes from the app's own copy, so the extension
    /// needs no strings of its own.
    private var glyphLabel: String {
        switch phase {
        case .resting: return context.state.restLabel
        case .restUp: return context.state.doneLabel
        case .betweenRests: return context.state.elapsedLabel
        }
    }

    var body: some View {
        Image(systemName: phase == .resting ? "timer" : "dumbbell.fill")
            .foregroundStyle(phase == .resting ? theme.ink : theme.clay)
            .accessibilityLabel(glyphLabel)
    }
}

@available(iOS 17.0, *)
private struct MikeWorkoutCompactTrailing: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    let theme: WidgetTheme

    @ViewBuilder
    var body: some View {
        switch context.workoutPhase {
        case .resting:
            if let rest = context.state.rest {
                Text(timerInterval: rest, countsDown: true)
                    .monospacedDigit()
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(theme.ink)
                    .multilineTextAlignment(.trailing)
                    .frame(width: 44, alignment: .trailing)
            }
        case .restUp:
            Image(systemName: "checkmark")
                .foregroundStyle(theme.clay)
                .accessibilityLabel(context.state.doneLabel)
        case .betweenRests:
            Text(context.attributes.startedAt, style: .timer)
                .monospacedDigit()
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(theme.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .multilineTextAlignment(.trailing)
                .frame(width: 52, alignment: .trailing)
        }
    }
}

@available(iOS 17.0, *)
private struct MikeWorkoutMinimal: View {
    let context: ActivityViewContext<MikeWorkoutAttributes>
    let theme: WidgetTheme

    @ViewBuilder
    var body: some View {
        switch context.workoutPhase {
        case .resting:
            MikeWorkoutRestProgress(context: context, theme: theme, circular: true)
        case .restUp:
            Image(systemName: "checkmark")
                .foregroundStyle(theme.clay)
                .accessibilityLabel(context.state.doneLabel)
        case .betweenRests:
            Image(systemName: "dumbbell.fill")
                .foregroundStyle(theme.clay)
                .accessibilityLabel(context.state.elapsedLabel)
        }
    }
}
