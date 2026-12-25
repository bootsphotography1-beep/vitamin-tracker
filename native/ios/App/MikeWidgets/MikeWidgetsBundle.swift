import WidgetKit
import SwiftUI

/// Gallery order: nutrition first, then training. The workout Live Activity never shows in the gallery.
@main
struct MikeWidgetsBundle: WidgetBundle {
    var body: some Widget {
        MikeTodayWidget()
        MikeMacrosWidget()
        MikeVitaminsWidget()
        MikeWaterWidget()
        MikeWeekWidget()
        MikeMusclesWidget()
        MikeStartWorkoutWidget()
        MikeTrainingNumbersWidget()
        MikeWorkoutLiveActivity()
    }
}
