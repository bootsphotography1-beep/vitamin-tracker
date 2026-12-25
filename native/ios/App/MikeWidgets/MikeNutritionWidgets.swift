import SwiftUI
import WidgetKit

@available(iOS 17.0, *)
struct NutritionEntry: TimelineEntry {
    let date: Date
    let snapshot: TodayWidgetSnapshot?
}

/// The saved snapshot now, and again when the day turns, so an unopened app never shows yesterday.
@available(iOS 17.0, *)
struct NutritionProvider: TimelineProvider {
    func placeholder(in context: Context) -> NutritionEntry {
        NutritionEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (NutritionEntry) -> Void) {
        completion(NutritionEntry(date: Date(), snapshot: TodayWidgetSnapshot.current(at: Date())))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NutritionEntry>) -> Void) {
        let now = Date()
        let current = NutritionEntry(date: now, snapshot: TodayWidgetSnapshot.current(at: now))
        guard let snapshot = current.snapshot, let next = WidgetDay.next(after: now, cutoffHour: snapshot.cutoffHour) else {
            completion(Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60))))
            return
        }
        completion(Timeline(entries: [current, NutritionEntry(date: next, snapshot: TodayWidgetSnapshot.current(at: next))], policy: .after(next)))
    }
}

@available(iOS 17.0, *)
struct MikeMacrosWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.macros.kind, provider: NutritionProvider()) { _ in
            RingCard { theme in Text("macros").word(13, theme.ink) }
                .widgetURL(URL(string: WidgetGallery.macros.url))
        }
        .configurationDisplayName(WidgetGallery.macros.name)
        .description(WidgetGallery.macros.about)
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

@available(iOS 17.0, *)
struct MikeVitaminsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetGallery.vitamins.kind, provider: NutritionProvider()) { _ in
            RingCard { theme in Text("vitamins").word(13, theme.ink) }
                .widgetURL(URL(string: WidgetGallery.vitamins.url))
        }
        .configurationDisplayName(WidgetGallery.vitamins.name)
        .description(WidgetGallery.vitamins.about)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}
