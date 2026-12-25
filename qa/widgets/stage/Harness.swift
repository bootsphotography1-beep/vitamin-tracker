import Foundation
import SwiftUI
import WidgetKit

/// Draws every widget in MikeWidgetsBundle from the app's own snapshots. Run by qa/widgets/render.mts: harness <states.json> <out.json> [kind,kind]
@main struct Harness {
    static let sizes: [WidgetFamily: CGSize] = [.systemSmall: CGSize(width: 158, height: 158), .systemMedium: CGSize(width: 338, height: 158), .systemLarge: CGSize(width: 338, height: 354)]

    static func main() async throws {
        let args = CommandLine.arguments, only = args.count > 3 ? Set(args[3].split(separator: ",").map(String.init)) : []
        let states = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[1]))) as! [[String: Any]]
        let store = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup)!
        let specs = (MikeWidgetsBundle().body as! Specs).all
        var out: [[String: Any]] = []
        for state in states {
            for (name, key) in [("today", TodayWidgetSnapshot.defaultsKey), ("training", TrainingWidgetSnapshot.defaultsKey), ("water", WaterWidgetState.defaultsKey)] {
                if let v = state[name], !(v is NSNull) { store.set(try JSONSerialization.data(withJSONObject: v), forKey: key) } else { store.removeObject(forKey: key) }
            }
            let id = state["id"] as! String, moment: Spec.Moment = id == "gallery" ? .gallery : id == "next-day" ? .next : .now
            for (order, spec) in specs.enumerated() where only.isEmpty || only.contains(spec.kind) {
                for family in spec.families {
                    guard let size = sizes[family] else { continue }
                    for (choice, intent) in choices[spec.kind] ?? [("", nil)] {
                        for (look, scheme, mode) in [("light", ColorScheme.light, WidgetRenderingMode.fullColor), ("dark", .dark, .fullColor), ("tinted", .dark, .accented)] {
                            var env = EnvironmentValues(); env.colorScheme = scheme; env.widgetFamily = family; env.widgetRenderingMode = mode
                            EnvironmentValues._current = env
                            let view = await spec.view!(intent, moment, TimelineProviderContext(family: family, isPreview: moment == .gallery, displaySize: size))
                            let (svg, report) = _picture(view, size, env, margins: spec.margins ? 16 : 0)
                            out.append(["state": id, "kind": spec.kind, "order": order, "name": spec.name, "about": spec.about, "family": family.rawValue, "choice": choice, "look": look,
                                        "width": Double(size.width), "height": Double(size.height), "svg": svg, "url": report.url ?? "", "links": report.links, "problems": report.problems, "spoken": report.spoken,
                                        "words": report.words.map(\.text), "smallest": Double(report.words.map(\.size).min() ?? 0)])
                        }
                    }
                }
            }
        }
        try JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: args[2]))
    }
}
