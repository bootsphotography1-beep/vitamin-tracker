import ActivityKit
import Foundation

/// The workout Live Activity. Compiled into the app (which starts, updates and
/// ends it) and into the widget extension (which draws it).
///
/// One activity covers one workout. `restStart`/`restEnd` are set while a rest
/// runs; both are nil between rests, when the elapsed time shows instead. The
/// system counts from the dates on its own, so nothing has to run in the
/// background to keep the digits right.
@available(iOS 17.0, *)
struct MikeWorkoutAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// The next set's exercise, or the workout name once every set is done.
        var title: String
        /// "Set 2 of 4". Empty when Mike cannot know it (a set logged behind
        /// the lock screen by a wearable).
        var detail: String
        /// Copy from the app's own catalogs, so the extension needs no strings.
        var restLabel: String
        var doneLabel: String
        var elapsedLabel: String
        var restStart: Date?
        var restEnd: Date?

        /// The running rest, or nil. A reversed range would trap in
        /// `Text(timerInterval:)`, so it never leaves this getter.
        var rest: ClosedRange<Date>? {
            guard let restStart, let restEnd, restStart < restEnd else { return nil }
            return restStart...restEnd
        }
    }

    let draftId: String
    let name: String
    let startedAt: Date
}
