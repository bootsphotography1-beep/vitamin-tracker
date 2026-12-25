import SwiftUI
import WidgetKit

@available(iOS 17.0, *)
struct TrainingEntry: TimelineEntry {
    let date: Date
    let snapshot: TrainingWidgetSnapshot?
}

/// The saved snapshot now, and again when the day turns, so an unopened app never shows yesterday.
@available(iOS 17.0, *)
struct TrainingProvider: TimelineProvider {
    func placeholder(in context: Context) -> TrainingEntry {
        TrainingEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (TrainingEntry) -> Void) {
        completion(TrainingEntry(date: Date(), snapshot: TrainingWidgetSnapshot.current(at: Date())))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TrainingEntry>) -> Void) {
        let now = Date()
        let current = TrainingEntry(date: now, snapshot: TrainingWidgetSnapshot.current(at: now))
        guard let snapshot = current.snapshot, let next = WidgetDay.next(after: now, cutoffHour: snapshot.cutoffHour) else {
            completion(Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60))))
            return
        }
        completion(Timeline(entries: [current, TrainingEntry(date: next, snapshot: TrainingWidgetSnapshot.current(at: next))], policy: .after(next)))
    }
}

@available(iOS 17.0, *)
struct MikeWeekWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.week.kind, provider: TrainingProvider()) { _ in
            RingCard { theme in Text("week").word(13, theme.ink) }
                .widgetURL(URL(string: WidgetGallery.week.url))
        }
        .configurationDisplayName(WidgetGallery.week.name)
        .description(WidgetGallery.week.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct MikeMusclesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.muscles.kind, provider: TrainingProvider()) { _ in
            RingCard { theme in Text("muscles").word(13, theme.ink) }
                .widgetURL(URL(string: WidgetGallery.muscles.url))
        }
        .configurationDisplayName(WidgetGallery.muscles.name)
        .description(WidgetGallery.muscles.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct MikeStartWorkoutWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.start.kind, provider: TrainingProvider()) { _ in
            RingCard { theme in Text("start").word(13, theme.ink) }
                .widgetURL(URL(string: WidgetGallery.start.url))
        }
        .configurationDisplayName(WidgetGallery.start.name)
        .description(WidgetGallery.start.about)
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct MikeTrainingNumbersWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.numbers.kind, provider: TrainingProvider()) { _ in
            RingCard { theme in Text("numbers").word(13, theme.ink) }
                .widgetURL(URL(string: WidgetGallery.numbers.url))
        }
        .configurationDisplayName(WidgetGallery.numbers.name)
        .description(WidgetGallery.numbers.about)
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}
