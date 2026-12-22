import WidgetKit
import SwiftUI

/// Gallery order: the Today scores widget. The workout Live Activity never shows in the gallery.
@main
struct MikeWidgetsBundle: WidgetBundle {
    var body: some Widget {
        MikeTodayWidget()
        MikeWorkoutLiveActivity()
    }
}
