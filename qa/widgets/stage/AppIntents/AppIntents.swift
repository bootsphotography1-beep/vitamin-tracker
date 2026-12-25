import Foundation
import SwiftUI

public typealias LocalizedStringResource = String
public struct IntentDescription { public init(_ s: String, categoryName: String? = nil) {} }
public struct TypeDisplayRepresentation: ExpressibleByStringLiteral { public init(stringLiteral v: String) {}; public init(name: String) {} }
public struct DisplayRepresentation: ExpressibleByStringLiteral { public let title: String; public init(stringLiteral v: String) { title = v }; public init(title: String, subtitle: String? = nil) { self.title = title } }
public protocol AppEnum: RawRepresentable, CaseIterable, Hashable, Sendable where RawValue == String { static var typeDisplayRepresentation: TypeDisplayRepresentation { get }; static var caseDisplayRepresentations: [Self: DisplayRepresentation] { get } }
public protocol IntentResult {}
struct Done: IntentResult {}
extension IntentResult { public static func result() -> some IntentResult { Done() } }
public protocol AppIntent { associatedtype R: IntentResult; init(); static var title: LocalizedStringResource { get }; static var openAppWhenRun: Bool { get }; static var isDiscoverable: Bool { get }; func perform() async throws -> R }
extension AppIntent { public static var openAppWhenRun: Bool { false }; public static var isDiscoverable: Bool { true } }
public struct _Same: IntentResult { public init() {} }
extension IntentResult where Self == _Same { public static func result() -> _Same { _Same() } }
@propertyWrapper public final class IntentParameter<V> { public var wrappedValue: V; public init(title: String, default v: V) { wrappedValue = v }; public init(title: String, description: String?, default v: V) { wrappedValue = v }; public var projectedValue: IntentParameter<V> { self } }
extension AppIntent { public typealias Parameter = IntentParameter; public typealias Summary = _Summary<Self> }
public protocol ParameterSummary {}
public struct _Summary<I: AppIntent>: ParameterSummary { public init(_ s: Words) {}
    public struct Words: ExpressibleByStringInterpolation { public init(stringLiteral v: String) {}; public init(stringInterpolation: Bits) {}; public struct Bits: StringInterpolationProtocol { public init(literalCapacity: Int, interpolationCount: Int) {}; public mutating func appendLiteral(_ s: String) {}; public mutating func appendInterpolation<V>(_ v: KeyPath<I, IntentParameter<V>>) {} } } }
public struct Button<Label: View>: _Leaf { let label: Label
    public init<I: AppIntent>(intent: I, @ViewBuilder label: () -> Label) { self.label = label() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { [_node(of: label, env)] } }
