import SwiftUI
import WidgetKit

private struct MealCheckInSnapshot: Decodable {
    enum PrivacyMode: String, Decodable {
        case `private`, progress
    }

    let headline: String
    let ideaHeadline: String?
    let timeRange: String?
    let mealSlot: String?
    let mealsLogged: Int?
    let mealsTotal: Int?
    let energyLogged: Double?
    let energyTarget: Double?
    let privacyMode: PrivacyMode
    let validUntil: Double?

    var expiry: Date? {
        guard privacyMode == .progress, let validUntil, validUntil.isFinite else { return nil }
        return Date(timeIntervalSince1970: validUntil / 1_000)
    }

    static func load(at now: Date) -> Self? {
        let shared = UserDefaults(suiteName: "group.com.bootsphotography.Mike")
        guard let json = shared?.string(forKey: "mike.widget.snapshot.v1"),
              let data = json.data(using: .utf8),
              let snapshot = try? JSONDecoder().decode(Self.self, from: data) else { return nil }

        if snapshot.privacyMode == .private { return snapshot }
        guard let expiry = snapshot.expiry, now < expiry else { return nil }
        return snapshot
    }
}

private struct MealCheckInEntry: TimelineEntry {
    let date: Date
    let snapshot: MealCheckInSnapshot?
}

private struct MealCheckInProvider: TimelineProvider {
    func placeholder(in context: Context) -> MealCheckInEntry {
        MealCheckInEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (MealCheckInEntry) -> Void) {
        let now = Date()
        completion(MealCheckInEntry(date: now, snapshot: MealCheckInSnapshot.load(at: now)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<MealCheckInEntry>) -> Void) {
        let now = Date()
        let snapshot = MealCheckInSnapshot.load(at: now)
        let current = MealCheckInEntry(date: now, snapshot: snapshot)
        if let expiry = snapshot?.expiry {
            let expired = MealCheckInEntry(date: expiry, snapshot: nil)
            completion(Timeline(entries: [current, expired], policy: .after(expiry)))
        } else {
            completion(Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60))))
        }
    }
}

private struct MikeMealCheckInView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var textSize
    let entry: MealCheckInEntry

    private var progress: MealCheckInSnapshot? {
        entry.snapshot?.privacyMode == .progress ? entry.snapshot : nil
    }

    private var headline: String {
        if let progress { return progress.headline }
        return entry.snapshot?.ideaHeadline ?? "Open Mike for a check-in"
    }

    private var mealCount: String? {
        guard let count = progress?.mealsLogged else { return nil }
        // Older snapshots carry no total and counted three meals.
        let total = progress?.mealsTotal ?? 3
        guard total > 0, (0...total).contains(count) else { return nil }
        return "\(count) of \(total) meals logged today"
    }

    private var energySummary: String {
        let logged = progress?.energyLogged?.formatted(.number.precision(.fractionLength(0))) ?? "—"
        let target = progress?.energyTarget?.formatted(.number.precision(.fractionLength(0))) ?? "—"
        return "\(logged) / \(target) kcal"
    }

    private var logURL: URL? {
        var url = URLComponents()
        url.scheme = "mike"
        url.host = "log"
        if let meal = progress?.mealSlot, ["breakfast", "lunch", "dinner"].contains(meal) {
            url.queryItems = [URLQueryItem(name: "meal", value: meal)]
        }
        return url.url
    }

    private var dark: Bool { colorScheme == .dark }
    private var surface: Color { dark ? Color(red: 22 / 255, green: 25 / 255, blue: 29 / 255) : .white }
    private var quiet: Color {
        dark ? Color(red: 32 / 255, green: 36 / 255, blue: 42 / 255) : Color(red: 239 / 255, green: 239 / 255, blue: 234 / 255)
    }
    private var ink: Color {
        dark ? Color(red: 243 / 255, green: 245 / 255, blue: 244 / 255) : Color(red: 18 / 255, green: 23 / 255, blue: 22 / 255)
    }
    private var secondaryInk: Color {
        dark ? Color(red: 156 / 255, green: 166 / 255, blue: 162 / 255) : Color(red: 82 / 255, green: 92 / 255, blue: 88 / 255)
    }
    private var emerald: Color {
        dark ? Color(red: 56 / 255, green: 209 / 255, blue: 148 / 255) : Color(red: 20 / 255, green: 128 / 255, blue: 90 / 255)
    }
    private var coral: Color {
        dark ? Color(red: 255 / 255, green: 111 / 255, blue: 89 / 255) : Color(red: 217 / 255, green: 70 / 255, blue: 50 / 255)
    }
    private var amber: Color {
        dark ? Color(red: 245 / 255, green: 174 / 255, blue: 69 / 255) : Color(red: 201 / 255, green: 122 / 255, blue: 22 / 255)
    }

    var body: some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(for: .widget) {
                if family != .accessoryRectangular { surface }
            }
        } else {
            content.background(family == .accessoryRectangular ? Color.clear : surface)
        }
    }

    private var content: some View {
        Group {
            switch family {
            case .systemMedium: medium
            case .accessoryRectangular: rectangular
            default: small
            }
        }
        .widgetURL(logURL)
    }

    private func emblem(_ size: CGFloat) -> some View {
        Circle()
            .fill(emerald.opacity(0.14))
            .overlay {
                Text("M")
                    .font(.title2.weight(.heavy))
                    .foregroundStyle(LinearGradient(colors: [emerald, coral, amber], startPoint: .leading, endPoint: .trailing))
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !textSize.isAccessibilitySize { emblem(36) }
            Text(headline)
                .font(.headline)
                .foregroundStyle(ink)
                .lineLimit(3)
            if progress != nil {
                Text(energySummary)
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(secondaryInk)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var medium: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                if !textSize.isAccessibilitySize { emblem(52) }
                VStack(alignment: .leading, spacing: 4) {
                    Text(headline)
                        .font(.headline)
                        .foregroundStyle(ink)
                        .lineLimit(3)
                    if let timeRange = progress?.timeRange {
                        Text(timeRange)
                            .font(.subheadline)
                            .monospacedDigit()
                            .foregroundStyle(secondaryInk)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let logURL {
                    Link(destination: logURL) {
                        Image(systemName: "plus")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(ink)
                            .frame(width: 44, height: 44)
                            .background(quiet, in: Circle())
                    }
                    .accessibilityLabel("Log a meal")
                }
            }
            Text(progress == nil ? "Food and nutrient details stay inside Mike." : [mealCount, energySummary].compactMap { $0 }.joined(separator: " · "))
                .font(.caption)
                .foregroundStyle(secondaryInk)
                .monospacedDigit()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(quiet, in: RoundedRectangle(cornerRadius: 8))
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(headline)
                .font(.headline)
                .lineLimit(2)
            if let summary = progress?.timeRange ?? mealCount {
                Text(summary)
                    .font(.caption)
                    .monospacedDigit()
                    .lineLimit(1)
            }
            if let target = progress?.energyTarget, target.isFinite, target > 0, let logged = progress?.energyLogged, logged.isFinite {
                ProgressView(value: min(max(0, logged), target), total: target)
                    .accessibilityLabel("Energy logged")
                    .accessibilityValue(energySummary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct MikeMealCheckInWidget: Widget {
    var body: some WidgetConfiguration {
        let configuration = StaticConfiguration(kind: "MikeMealCheckIn", provider: MealCheckInProvider()) { entry in
            MikeMealCheckInView(entry: entry)
        }
        .configurationDisplayName("Mike")
        .description("See your meal check-in and open Mike to log food.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])

        if #available(iOS 17.0, *) {
            return configuration.contentMarginsDisabled()
        }
        return configuration
    }
}
