import WidgetKit
import SwiftUI

/// Gallery order: the Today scores widget first, then the meal check-in widget.
@main
struct MikeWidgetsBundle: WidgetBundle {
    var body: some Widget {
        if #available(iOS 17.0, *) {
            MikeTodayWidget()
        }
        MikeMealCheckInWidget()
    }
}
