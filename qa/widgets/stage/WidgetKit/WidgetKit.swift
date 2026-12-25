import AppIntents
import Foundation
import SwiftUI

public enum WidgetFamily: String, CaseIterable, Sendable { case systemSmall, systemMedium, systemLarge, systemExtraLarge, accessoryCircular, accessoryRectangular, accessoryInline }
public struct WidgetRenderingMode: Equatable, Sendable { let n: Int; public static let fullColor = Self(n: 0), accented = Self(n: 1), vibrant = Self(n: 2) }
extension EnvironmentValues {
    public var widgetFamily: WidgetFamily { get { _bag["family"] as? WidgetFamily ?? .systemSmall } set { _bag["family"] = newValue } }
    public var widgetRenderingMode: WidgetRenderingMode { get { _bag["mode"] as? WidgetRenderingMode ?? .fullColor } set { _bag["mode"] = newValue } }
    public var showsWidgetContainerBackground: Bool { get { _bag["ground"] as? Bool ?? true } set { _bag["ground"] = newValue } }
}
public struct ContainerBackgroundPlacement { public static let widget = Self() }
extension View {
    public func widgetURL(_ url: URL?) -> some View { _Change(self, node: { n, _ in wrapDraw(n) { $0.report.url = url?.absoluteString } }) }
    public func widgetAccentable(_ v: Bool = true) -> some View { self }
    public func containerBackground<V: View>(for p: ContainerBackgroundPlacement, @ViewBuilder content: () -> V) -> some View { let c = content(); return _Change(self, node: { n, e in ground(n, _node(of: c, e)) }) }
    public func containerBackground<S: ShapeStyle>(_ s: S, for p: ContainerBackgroundPlacement) -> some View { containerBackground(for: p) { Rectangle().fill(s) } }
}

public struct TimelineReloadPolicy: Equatable { public let date: Date?; public static let atEnd = Self(date: nil), never = Self(date: .distantFuture); public static func after(_ d: Date) -> Self { Self(date: d) } }
public struct TimelineEntryRelevance { public init(score: Float, duration: TimeInterval = 0) {} }
public protocol TimelineEntry { var date: Date { get }; var relevance: TimelineEntryRelevance? { get } }
extension TimelineEntry { public var relevance: TimelineEntryRelevance? { nil } }
public struct Timeline<E: TimelineEntry> { public let entries: [E], policy: TimelineReloadPolicy; public init(entries: [E], policy: TimelineReloadPolicy) { self.entries = entries; self.policy = policy } }
public struct TimelineProviderContext { public let family: WidgetFamily, isPreview: Bool, displaySize: CGSize; public init(family: WidgetFamily, isPreview: Bool, displaySize: CGSize) { self.family = family; self.isPreview = isPreview; self.displaySize = displaySize } }
public protocol TimelineProvider { associatedtype Entry: TimelineEntry; typealias Context = TimelineProviderContext
    func placeholder(in context: Context) -> Entry; func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void); func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) }
public protocol WidgetConfigurationIntent: AppIntent {}
extension WidgetConfigurationIntent { public func perform() async throws -> _Same { _Same() } }
public protocol AppIntentTimelineProvider { associatedtype Entry: TimelineEntry; associatedtype Intent: WidgetConfigurationIntent; typealias Context = TimelineProviderContext
    func placeholder(in context: Context) -> Entry; func snapshot(for configuration: Intent, in context: Context) async -> Entry; func timeline(for configuration: Intent, in context: Context) async -> Timeline<Entry> }

/// Everything the gallery and the harness need to know about one widget.
public struct Spec {
    public var kind = "", name = "", about = "", families: [WidgetFamily] = [], margins = true
    /// Which picture: what the gallery shows, or the entry now or after the day turns.
    public enum Moment { case gallery, now, next }
    public var view: ((_ intent: Any?, _ moment: Moment, _ context: TimelineProviderContext) async -> any View)?
}
public protocol WidgetConfiguration { var _spec: Spec { get } }
public struct _Config: WidgetConfiguration { public var _spec: Spec }
extension WidgetConfiguration {
    func with(_ f: (inout Spec) -> Void) -> _Config { var s = _spec; f(&s); return _Config(_spec: s) }
    public func configurationDisplayName(_ s: String) -> some WidgetConfiguration { with { $0.name = s } }
    public func description(_ s: String) -> some WidgetConfiguration { with { $0.about = s } }
    public func supportedFamilies(_ v: [WidgetFamily]) -> some WidgetConfiguration { with { $0.families = v } }
    public func contentMarginsDisabled() -> some WidgetConfiguration { with { $0.margins = false } }
    public func containerBackgroundRemovable(_ v: Bool = true) -> some WidgetConfiguration { with { _ in } }
}
public struct StaticConfiguration<Content: View>: WidgetConfiguration { public let _spec: Spec
    public init<P: TimelineProvider>(kind: String, provider: P, @ViewBuilder content: @escaping (P.Entry) -> Content) {
        var s = Spec(); s.kind = kind
        s.view = { _, moment, c in
            if moment == .gallery { return await withCheckedContinuation { k in provider.getSnapshot(in: c) { k.resume(returning: content($0)) } } }
            return await withCheckedContinuation { k in provider.getTimeline(in: c) { t in k.resume(returning: content(moment == .next ? t.entries.last! : t.entries.first!)) } } }
        _spec = s } }
public struct AppIntentConfiguration<I: WidgetConfigurationIntent, Content: View>: WidgetConfiguration { public let _spec: Spec
    public init<P: AppIntentTimelineProvider>(kind: String, intent: I.Type, provider: P, @ViewBuilder content: @escaping (P.Entry) -> Content) where P.Intent == I {
        var s = Spec(); s.kind = kind
        s.view = { given, moment, c in let i = given as? I ?? I()
            if moment == .gallery { return content(await provider.snapshot(for: i, in: c)) }
            let t = await provider.timeline(for: i, in: c); return content(moment == .next ? t.entries.last! : t.entries.first!) }
        _spec = s } }
public protocol Widget { associatedtype B: WidgetConfiguration; init(); var body: B { get } }
public protocol WidgetBundle { associatedtype B: Widget; init(); @WidgetBundleBuilder var body: B { get } }
/// Every widget of a bundle, in the gallery’s order.
public struct Specs: Widget { public var all: [Spec] = []; public init() {}; public var body: _Config { _Config(_spec: Spec()) } }
@resultBuilder public enum WidgetBundleBuilder { public static func buildBlock<each W: Widget>(_ w: repeat each W) -> Specs { var a = Specs(); repeat a.all.append((each w).body._spec); return a } }
public final class WidgetCenter { public static let shared = WidgetCenter(); public func reloadAllTimelines() {}; public func reloadTimelines(ofKind: String) {} }
