@_exported import Foundation

// A small stand-in for SwiftUI that runs on Linux: it lays out and draws the subset of SwiftUI that Mike's widgets use, as SVG.
// The layout rules are SwiftUI's (propose, choose, place). The letters are Inter's, because SF Pro is not on this machine.
// It is for pictures and layout checks only. A real Xcode build still decides.

public struct Proposal { public var w: CGFloat?, h: CGFloat? }

public final class Node {
    var size: (Proposal) -> CGSize
    var draw: (CGRect, Pen) -> Void
    /// Distance from the top to the first text baseline.
    var baseline: (CGSize) -> CGFloat
    var priority: Double = 0
    var spacer: CGFloat?
    init(size: @escaping (Proposal) -> CGSize, draw: @escaping (CGRect, Pen) -> Void, baseline: @escaping (CGSize) -> CGFloat = { $0.height }) {
        self.size = size; self.draw = draw; self.baseline = baseline
    }
    /// A node that wraps this one and changes only what is said.
    func wrap(size: ((Proposal) -> CGSize)? = nil, draw: ((CGRect, Pen) -> Void)? = nil) -> Node {
        let n = Node(size: size ?? self.size, draw: draw ?? self.draw, baseline: baseline)
        n.priority = priority; n.spacer = spacer
        return n
    }
}

/// What the harness learns while drawing.
public final class Report {
    public struct Word { public let text: String; public let rect: CGRect; public let size: CGFloat }
    public var words: [Word] = []
    public var problems: [String] = []
    public var url: String?
    public var links: [String] = []
    public var spoken: [String] = []
    public var background: ((CGRect, Pen) -> Void)?
}

public final class Pen {
    public var out = ""
    public let report: Report
    var scale: CGFloat = 1, dx: CGFloat = 0, dy: CGFloat = 0, turned = false
    static var ids = 0
    public init(report: Report) { self.report = report }
    func group(_ attributes: String, _ body: () -> Void) { out += "<g \(attributes)>"; body(); out += "</g>" }
}
func f(_ v: CGFloat) -> String { let r = (Double(v) * 1000).rounded() / 1000; return r == r.rounded() ? String(Int(r)) : String(r) }

public struct EnvironmentValues {
    public var colorScheme: ColorScheme = .light
    public var font: Font?
    public var lineLimit: Int?
    public var minimumScaleFactor: CGFloat = 1
    public var multilineTextAlignment: TextAlignment = .leading
    public var _foreground: AnyShapeStyle?
    public var _digits = false
    public var _tracking: CGFloat = 0
    public var _weight: Font.Weight?
    public var _bag: [String: Any] = [:]
    public static var _current = EnvironmentValues()
    public init() {}
}
@propertyWrapper public struct Environment<Value> {
    let path: KeyPath<EnvironmentValues, Value>
    public init(_ path: KeyPath<EnvironmentValues, Value>) { self.path = path }
    public var wrappedValue: Value { EnvironmentValues._current[keyPath: path] }
}
public enum ColorScheme: Sendable { case light, dark }
public enum TextAlignment: Sendable { case leading, center, trailing }
public enum ColorRenderingMode { case nonLinear }

// MARK: - View

public protocol View { associatedtype Body: View; @ViewBuilder var body: Body { get } }
extension Never: View { public var body: Never { fatalError() } }
/// Drawn here rather than made of other views.
public protocol _Leaf: View where Body == Never { func _nodes(_ env: EnvironmentValues) -> [Node] }
extension _Leaf { public var body: Never { fatalError() } }

public func _nodes(of view: any View, _ env: EnvironmentValues) -> [Node] {
    if let leaf = view as? any _Leaf { return leaf._nodes(env) }
    if let shape = view as? any Shape { return [shapeNode(shape, env._foreground ?? AnyShapeStyle(HierarchicalShapeStyle.primary), nil, env)] }
    func open<V: View>(_ v: V) -> [Node] {
        let before = EnvironmentValues._current
        EnvironmentValues._current = env
        let body = v.body
        EnvironmentValues._current = before
        return SwiftUI._nodes(of: body, env)
    }
    return open(view)
}
/// One node: several views stand on top of each other, as in SwiftUI.
public func _node(of view: any View, _ env: EnvironmentValues, _ alignment: Alignment = .center) -> Node {
    let nodes = _nodes(of: view, env)
    return nodes.count == 1 ? nodes[0] : pile(nodes, alignment)
}

public struct _Many: _Leaf {
    let views: [any View]
    public init(_ views: [any View]) { self.views = views }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { views.flatMap { SwiftUI._nodes(of: $0, env) } }
}
@resultBuilder public enum ViewBuilder {
    public static func buildBlock() -> EmptyView { EmptyView() }
    public static func buildBlock<C: View>(_ c: C) -> C { c }
    public static func buildBlock<A: View, B: View, each C: View>(_ a: A, _ b: B, _ c: repeat each C) -> _Many {
        var all: [any View] = [a, b]
        repeat all.append(each c)
        return _Many(all)
    }
    public static func buildExpression<C: View>(_ c: C) -> C { c }
    public static func buildIf<C: View>(_ c: C?) -> _Maybe<C> { _Maybe(v: c) }
    public static func buildEither<A: View, B: View>(first c: A) -> _Either<A, B> { _Either(v: c) }
    public static func buildEither<A: View, B: View>(second c: B) -> _Either<A, B> { _Either(v: c) }
    public static func buildLimitedAvailability<C: View>(_ c: C) -> _Many { _Many([c]) }
}
public struct _Maybe<C: View>: _Leaf { let v: C?; public func _nodes(_ env: EnvironmentValues) -> [Node] { v.map { SwiftUI._nodes(of: $0, env) } ?? [] } }
public struct _Either<A: View, B: View>: _Leaf { let v: any View; public func _nodes(_ env: EnvironmentValues) -> [Node] { SwiftUI._nodes(of: v, env) } }
public struct EmptyView: _Leaf { public init() {}; public func _nodes(_ env: EnvironmentValues) -> [Node] { [] } }
public struct AnyView: _Leaf { let v: any View; public init<V: View>(_ v: V) { self.v = v }; public func _nodes(_ env: EnvironmentValues) -> [Node] { SwiftUI._nodes(of: v, env) } }
public struct Group<Content: View>: _Leaf {
    let c: Content
    public init(@ViewBuilder content: () -> Content) { c = content() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { SwiftUI._nodes(of: c, env) }
}
public struct ForEach<Data: RandomAccessCollection, ID: Hashable, Content: View>: _Leaf {
    let data: Data, content: (Data.Element) -> Content
    public init(_ data: Data, id: KeyPath<Data.Element, ID>, @ViewBuilder content: @escaping (Data.Element) -> Content) { self.data = data; self.content = content }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { data.flatMap { SwiftUI._nodes(of: content($0), env) } }
}
extension ForEach where Data.Element: Identifiable, ID == Data.Element.ID {
    public init(_ data: Data, @ViewBuilder content: @escaping (Data.Element) -> Content) { self.data = data; self.content = content }
}
extension ForEach where Data == Range<Int>, ID == Int {
    public init(_ data: Range<Int>, @ViewBuilder content: @escaping (Int) -> Content) { self.data = data; self.content = content }
}

// MARK: - Alignment

public enum HorizontalAlignment: Sendable { case leading, center, trailing
    var at: CGFloat { self == .leading ? 0 : self == .center ? 0.5 : 1 } }
public enum VerticalAlignment: Sendable { case top, center, bottom, firstTextBaseline, lastTextBaseline
    var at: CGFloat { self == .top ? 0 : self == .center ? 0.5 : 1 } }
public struct Alignment: Sendable {
    public var horizontal: HorizontalAlignment, vertical: VerticalAlignment
    public init(horizontal: HorizontalAlignment, vertical: VerticalAlignment) { self.horizontal = horizontal; self.vertical = vertical }
    public static let center = Alignment(horizontal: .center, vertical: .center), leading = Alignment(horizontal: .leading, vertical: .center), trailing = Alignment(horizontal: .trailing, vertical: .center)
    public static let top = Alignment(horizontal: .center, vertical: .top), bottom = Alignment(horizontal: .center, vertical: .bottom)
    public static let topLeading = Alignment(horizontal: .leading, vertical: .top), topTrailing = Alignment(horizontal: .trailing, vertical: .top)
    public static let bottomLeading = Alignment(horizontal: .leading, vertical: .bottom), bottomTrailing = Alignment(horizontal: .trailing, vertical: .bottom)
    public static let leadingFirstTextBaseline = Alignment(horizontal: .leading, vertical: .firstTextBaseline)
    func place(_ s: CGSize, in r: CGRect) -> CGRect { CGRect(x: r.minX + (r.width - s.width) * horizontal.at, y: r.minY + (r.height - s.height) * vertical.at, width: s.width, height: s.height) }
}

// MARK: - Stacks

let huge: CGFloat = 10_000

func pile(_ nodes: [Node], _ alignment: Alignment) -> Node {
    Node(size: { p in nodes.reduce(CGSize.zero) { let s = $1.size(p); return CGSize(width: max($0.width, s.width), height: max($0.height, s.height)) } },
         draw: { r, pen in for n in nodes { n.draw(alignment.place(n.size(Proposal(w: r.width, h: r.height)), in: r), pen) } },
         baseline: { s in nodes.first.map { $0.baseline(s) } ?? s.height })
}

struct Line {
    let nodes: [Node], spacing: CGFloat, across: Bool, align: CGFloat, onBaseline: Bool
    func main(_ s: CGSize) -> CGFloat { across ? s.width : s.height }
    func cross(_ s: CGSize) -> CGFloat { across ? s.height : s.width }
    func ask(_ n: Node, _ m: CGFloat?, _ c: CGFloat?) -> CGSize {
        if let least = n.spacer { let v = max(least, m ?? least); return across ? CGSize(width: v, height: 0) : CGSize(width: 0, height: v) }
        return n.size(across ? Proposal(w: m, h: c) : Proposal(w: c, h: m))
    }
    /// SwiftUI's order: highest priority first, then the least flexible, each offered an equal share of what is left.
    func sizes(_ p: Proposal) -> [CGSize] {
        let total = across ? p.w : p.h, c = across ? p.h : p.w
        guard let total else { return nodes.map { ask($0, nil, c) } }
        var left = total - spacing * CGFloat(max(0, nodes.count - 1)), out = [CGSize](repeating: .zero, count: nodes.count)
        let least = nodes.map { main(ask($0, 0, c)) }, most = nodes.map { main(ask($0, huge, c)) }
        // Spacers come last: words take the room they need before a spacer grows.
        let level = nodes.map { $0.spacer == nil ? $0.priority : -.infinity }
        for now in Set(level).sorted(by: >) {
            let group = nodes.indices.filter { level[$0] == now }.sorted { (most[$0] - least[$0], $0) < (most[$1] - least[$1], $1) }
            let reserved = nodes.indices.filter { level[$0] < now }.reduce(0) { $0 + least[$1] }
            var room = left - reserved
            for (k, i) in group.enumerated() {
                out[i] = ask(nodes[i], max(0, room / CGFloat(group.count - k)), c)
                room -= main(out[i]); left -= main(out[i])
            }
        }
        return out
    }
    func total(_ s: [CGSize]) -> CGSize {
        let m = s.reduce(0) { $0 + main($1) } + spacing * CGFloat(max(0, nodes.count - 1))
        if across {
            if onBaseline {
                let up = zip(nodes, s).filter { $0.0.spacer == nil }.map { $0.0.baseline($0.1) }.max() ?? 0
                let down = zip(nodes, s).filter { $0.0.spacer == nil }.map { $0.1.height - $0.0.baseline($0.1) }.max() ?? 0
                return CGSize(width: m, height: up + down)
            }
            return CGSize(width: m, height: s.map(\.height).max() ?? 0)
        }
        return CGSize(width: s.map(\.width).max() ?? 0, height: m)
    }
    var node: Node {
        Node(size: { total(sizes($0)) }, draw: { r, pen in
            let s = sizes(Proposal(w: r.width, h: r.height)), up = zip(nodes, s).filter { $0.0.spacer == nil }.map { $0.0.baseline($0.1) }.max() ?? 0
            var at = across ? r.minX : r.minY
            let over = main(total(s)) - main(r.size)
            if over > 0.75 { pen.report.problems.append("\(across ? "row" : "column") needs \(f(over)) pt more than it has") }
            for (n, z) in zip(nodes, s) {
                if n.spacer == nil {
                    let o = onBaseline ? r.minY + up - n.baseline(z) : (across ? r.minY : r.minX) + (cross(r.size) - cross(z)) * align
                    n.draw(across ? CGRect(x: at, y: o, width: z.width, height: z.height) : CGRect(x: o, y: at, width: z.width, height: z.height), pen)
                }
                at += main(z) + spacing
            }
        }, baseline: { size in
            let s = sizes(Proposal(w: size.width, h: size.height))
            if across { return zip(nodes, s).filter { $0.0.spacer == nil }.map { $0.0.baseline($0.1) }.max() ?? size.height }
            return Array(zip(nodes, s)).first.map { $0.0.baseline($0.1) } ?? size.height
        })
    }
}
public struct HStack<Content: View>: _Leaf {
    let a: VerticalAlignment, s: CGFloat, c: Content
    public init(alignment: VerticalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) { a = alignment; s = spacing ?? 8; c = content() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { [Line(nodes: SwiftUI._nodes(of: c, env), spacing: s, across: true, align: a.at, onBaseline: a == .firstTextBaseline || a == .lastTextBaseline).node] }
}
public struct VStack<Content: View>: _Leaf {
    let a: HorizontalAlignment, s: CGFloat, c: Content
    public init(alignment: HorizontalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) { a = alignment; s = spacing ?? 8; c = content() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { [Line(nodes: SwiftUI._nodes(of: c, env), spacing: s, across: false, align: a.at, onBaseline: false).node] }
}
public struct ZStack<Content: View>: _Leaf {
    let a: Alignment, c: Content
    public init(alignment: Alignment = .center, @ViewBuilder content: () -> Content) { a = alignment; c = content() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { [pile(SwiftUI._nodes(of: c, env), a)] }
}
public struct Spacer: _Leaf {
    let least: CGFloat
    public init(minLength: CGFloat? = nil) { least = minLength ?? 8 }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { let n = Node(size: { CGSize(width: $0.w ?? 0, height: $0.h ?? 0) }, draw: { _, _ in }); n.spacer = least; return [n] }
}
public struct Axis { public struct Set: OptionSet, Sendable { public let rawValue: Int; public init(rawValue: Int) { self.rawValue = rawValue }
    public static let horizontal = Set(rawValue: 1), vertical = Set(rawValue: 2) } }
/// The first view whose ideal size fits, or the last one.
public struct ViewThatFits<Content: View>: _Leaf {
    let axes: Axis.Set, c: Content
    public init(in axes: Axis.Set = [.horizontal, .vertical], @ViewBuilder content: () -> Content) { self.axes = axes; c = content() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] {
        let all = SwiftUI._nodes(of: c, env)
        func pick(_ p: Proposal) -> Node { all.first { let s = $0.size(Proposal(w: nil, h: nil)); return (!axes.contains(.horizontal) || s.width <= (p.w ?? .infinity) + 0.01) && (!axes.contains(.vertical) || s.height <= (p.h ?? .infinity) + 0.01) } ?? all.last! }
        return [Node(size: { pick($0).size($0) }, draw: { r, pen in pick(Proposal(w: r.width, h: r.height)).draw(r, pen) })]
    }
}
public struct GeometryProxy { public let size: CGSize }
public struct GeometryReader<Content: View>: _Leaf {
    let content: (GeometryProxy) -> Content
    public init(@ViewBuilder content: @escaping (GeometryProxy) -> Content) { self.content = content }
    public func _nodes(_ env: EnvironmentValues) -> [Node] {
        [Node(size: { CGSize(width: $0.w ?? 10, height: $0.h ?? 10) }, draw: { r, pen in
            let before = EnvironmentValues._current
            EnvironmentValues._current = env
            let n = SwiftUI._node(of: content(GeometryProxy(size: r.size)), env, .topLeading)
            EnvironmentValues._current = before
            n.draw(CGRect(origin: r.origin, size: n.size(Proposal(w: r.width, h: r.height))), pen)
        })]
    }
}

// MARK: - Modifiers

public struct _Change: _Leaf {
    let view: any View, env: (inout EnvironmentValues) -> Void, alignment: Alignment, node: ((Node, EnvironmentValues) -> Node)?
    public init(_ view: any View, env: @escaping (inout EnvironmentValues) -> Void = { _ in }, alignment: Alignment = .center, node: ((Node, EnvironmentValues) -> Node)? = nil) { self.view = view; self.env = env; self.alignment = alignment; self.node = node }
    public func _nodes(_ given: EnvironmentValues) -> [Node] {
        var e = given; env(&e)
        guard let node else { return SwiftUI._nodes(of: view, e) }
        return SwiftUI._nodes(of: view, e).map { node($0, e) }
    }
}
public struct EdgeInsets { public var top, leading, bottom, trailing: CGFloat
    public init(top: CGFloat = 0, leading: CGFloat = 0, bottom: CGFloat = 0, trailing: CGFloat = 0) { self.top = top; self.leading = leading; self.bottom = bottom; self.trailing = trailing } }
public struct Edge { public struct Set: OptionSet, Sendable { public let rawValue: Int; public init(rawValue: Int) { self.rawValue = rawValue }
    public static let top = Set(rawValue: 1), leading = Set(rawValue: 2), bottom = Set(rawValue: 4), trailing = Set(rawValue: 8), horizontal: Set = [.leading, .trailing], vertical: Set = [.top, .bottom], all: Set = [.horizontal, .vertical] } }

extension View {
    public func padding(_ i: EdgeInsets) -> some View {
        _Change(self, node: { n, _ in
            let out = Node(size: { p in let s = n.size(Proposal(w: p.w.map { max(0, $0 - i.leading - i.trailing) }, h: p.h.map { max(0, $0 - i.top - i.bottom) })); return CGSize(width: s.width + i.leading + i.trailing, height: s.height + i.top + i.bottom) },
                 draw: { r, pen in n.draw(CGRect(x: r.minX + i.leading, y: r.minY + i.top, width: r.width - i.leading - i.trailing, height: r.height - i.top - i.bottom), pen) },
                 baseline: { s in i.top + n.baseline(CGSize(width: s.width - i.leading - i.trailing, height: s.height - i.top - i.bottom)) })
            out.priority = n.priority
            return out
        })
    }
    public func padding(_ edges: Edge.Set = .all, _ length: CGFloat? = nil) -> some View {
        let v = length ?? 16
        return padding(EdgeInsets(top: edges.contains(.top) ? v : 0, leading: edges.contains(.leading) ? v : 0, bottom: edges.contains(.bottom) ? v : 0, trailing: edges.contains(.trailing) ? v : 0))
    }
    public func padding(_ length: CGFloat) -> some View { padding(.all, length) }

    public func frame(width: CGFloat? = nil, height: CGFloat? = nil, alignment: Alignment = .center) -> some View {
        _Change(self, node: { n, _ in
            let inner = { (p: Proposal) in Proposal(w: width ?? p.w, h: height ?? p.h) }
            return self.framed(n, inner, { p in let s = n.size(inner(p)); return CGSize(width: width ?? s.width, height: height ?? s.height) }, alignment)
        })
    }
    public func frame(minWidth: CGFloat? = nil, idealWidth: CGFloat? = nil, maxWidth: CGFloat? = nil, minHeight: CGFloat? = nil, idealHeight: CGFloat? = nil, maxHeight: CGFloat? = nil, alignment: Alignment = .center) -> some View {
        func clamp(_ v: CGFloat, _ lo: CGFloat?, _ hi: CGFloat?) -> CGFloat { min(max(v, lo ?? -.infinity), hi ?? .infinity) }
        return _Change(self, node: { n, _ in
            let inner = { (p: Proposal) in Proposal(w: (p.w ?? idealWidth).map { clamp($0, minWidth, maxWidth) }, h: (p.h ?? idealHeight).map { clamp($0, minHeight, maxHeight) }) }
            func one(_ asked: CGFloat?, _ child: CGFloat, _ lo: CGFloat?, _ ideal: CGFloat?, _ hi: CGFloat?) -> CGFloat {
                if lo == nil && hi == nil { return ideal != nil && asked == nil ? ideal! : child }
                guard let asked else { return clamp(ideal ?? child, lo, hi) }
                return clamp(asked, lo ?? min(child, hi!), hi ?? max(child, lo!))
            }
            return self.framed(n, inner, { p in let s = n.size(inner(p)); return CGSize(width: one(p.w, s.width, minWidth, idealWidth, maxWidth), height: one(p.h, s.height, minHeight, idealHeight, maxHeight)) }, alignment)
        })
    }
    func framed(_ n: Node, _ inner: @escaping (Proposal) -> Proposal, _ size: @escaping (Proposal) -> CGSize, _ alignment: Alignment) -> Node {
        let place = { (r: CGRect) in alignment.place(n.size(inner(Proposal(w: r.width, h: r.height))), in: r) }
        let out = Node(size: size, draw: { r, pen in n.draw(place(r), pen) }, baseline: { s in let c = place(CGRect(origin: .zero, size: s)); return c.minY + n.baseline(c.size) })
        out.priority = n.priority
        return out
    }
    public func fixedSize(horizontal: Bool = true, vertical: Bool = true) -> some View {
        _Change(self, node: { n, _ in n.wrap(size: { n.size(Proposal(w: horizontal ? nil : $0.w, h: vertical ? nil : $0.h)) }) })
    }
    public func layoutPriority(_ v: Double) -> some View { _Change(self, node: { n, _ in let m = n.wrap(); m.priority = v; return m }) }
    public func overlay<V: View>(alignment: Alignment = .center, @ViewBuilder content: () -> V) -> some View {
        let top = content()
        return _Change(self, node: { n, e in let o = SwiftUI._node(of: top, e, alignment); return n.wrap(draw: { r, pen in n.draw(r, pen); o.draw(alignment.place(o.size(Proposal(w: r.width, h: r.height)), in: r), pen) }) })
    }
    public func overlay<V: View>(_ v: V, alignment: Alignment = .center) -> some View { overlay(alignment: alignment) { v } }
    public func background<V: View>(alignment: Alignment = .center, @ViewBuilder content: () -> V) -> some View {
        let under = content()
        return _Change(self, node: { n, e in let o = SwiftUI._node(of: under, e, alignment); return n.wrap(draw: { r, pen in o.draw(alignment.place(o.size(Proposal(w: r.width, h: r.height)), in: r), pen); n.draw(r, pen) }) })
    }
    public func background<S: ShapeStyle>(_ style: S) -> some View { background { Rectangle().fill(style) } }
    public func background<S: ShapeStyle, T: Shape>(_ style: S, in shape: T) -> some View { background { shape.fill(style) } }
    func grouped(_ attributes: @escaping (CGRect) -> String, _ before: @escaping (CGRect, Pen) -> Void = { _, _ in }) -> some View {
        _Change(self, node: { n, _ in n.wrap(draw: { r, pen in before(r, pen); pen.group(attributes(r)) { n.draw(r, pen) } }) })
    }
    public func opacity(_ v: Double) -> some View { grouped { _ in "opacity=\"\(v)\"" } }
    public func offset(x: CGFloat = 0, y: CGFloat = 0) -> some View { _Change(self, node: { n, _ in n.wrap(draw: { r, pen in n.draw(r.offsetBy(dx: x, dy: y), pen) }) }) }
    public func shadow(color: Color = Color.black.opacity(0.33), radius: CGFloat, x: CGFloat = 0, y: CGFloat = 0) -> some View {
        _Change(self, node: { n, e in n.wrap(draw: { r, pen in pen.group("style=\"filter:drop-shadow(\(f(x))px \(f(y))px \(f(radius))px \(color.css(e)))\"") { n.draw(r, pen) } }) })
    }
    public func rotationEffect(_ a: Angle, anchor: UnitPoint = .center) -> some View {
        _Change(self, node: { n, _ in n.wrap(draw: { r, pen in let was = pen.turned; pen.turned = true
            pen.group("transform=\"rotate(\(f(CGFloat(a.degrees))) \(f(r.minX + r.width * anchor.x)) \(f(r.minY + r.height * anchor.y)))\"") { n.draw(r, pen) }; pen.turned = was }) })
    }
    public func scaleEffect(_ s: CGFloat, anchor: UnitPoint = .center) -> some View {
        _Change(self, node: { n, _ in n.wrap(draw: { r, pen in
            let x = r.minX + r.width * anchor.x, y = r.minY + r.height * anchor.y, was = (pen.scale, pen.dx, pen.dy)
            pen.dx += pen.scale * (x - s * x); pen.dy += pen.scale * (y - s * y); pen.scale *= s
            pen.group("transform=\"translate(\(f(x - s * x)) \(f(y - s * y))) scale(\(f(s)))\"") { n.draw(r, pen) }
            (pen.scale, pen.dx, pen.dy) = was }) })
    }
    public func clipShape<S: Shape>(_ s: S) -> some View {
        _Change(self, node: { n, _ in n.wrap(draw: { r, pen in Pen.ids += 1; let id = "c\(Pen.ids)"
            pen.out += "<clipPath id=\"\(id)\"><path d=\"\(s.path(in: r).d)\"/></clipPath>"; pen.group("clip-path=\"url(#\(id))\"") { n.draw(r, pen) } }) })
    }
    public func environment<V>(_ path: WritableKeyPath<EnvironmentValues, V>, _ value: V) -> some View { _Change(self, env: { $0[keyPath: path] = value }) }
    public func font(_ v: Font?) -> some View { environment(\.font, v) }
    public func fontWeight(_ v: Font.Weight?) -> some View { environment(\._weight, v) }
    public func foregroundStyle<S: ShapeStyle>(_ s: S) -> some View { environment(\._foreground, AnyShapeStyle(s)) }
    public func lineLimit(_ n: Int?) -> some View { environment(\.lineLimit, n) }
    public func minimumScaleFactor(_ v: CGFloat) -> some View { environment(\.minimumScaleFactor, v) }
    public func multilineTextAlignment(_ v: TextAlignment) -> some View { environment(\.multilineTextAlignment, v) }
    public func monospacedDigit() -> some View { environment(\._digits, true) }
    public func tracking(_ v: CGFloat) -> some View { environment(\._tracking, v) }
    public func accessibilityLabel(_ s: String) -> some View { _Change(self, node: { n, _ in n.wrap(draw: { r, pen in pen.report.spoken.append(s); n.draw(r, pen) }) }) }
    public func accessibilityValue(_ s: String) -> some View { _Change(self, node: { n, _ in n.wrap(draw: { r, pen in pen.report.spoken.append("= " + s); n.draw(r, pen) }) }) }
    public func accessibilityHidden(_ v: Bool) -> some View { self }
    public func accessibilityElement(children: AccessibilityChildBehavior = .ignore) -> some View { self }
    public func accessibilityAddTraits(_ t: AccessibilityTraits) -> some View { self }
    public func privacySensitive(_ v: Bool = true) -> some View { self }
    public func contentTransition(_ t: ContentTransition) -> some View { self }
    public func buttonStyle(_ s: PlainButtonStyle) -> some View { self }
    public func id<I: Hashable>(_ i: I) -> some View { self }
}
public struct AccessibilityChildBehavior: Sendable { public static let ignore = Self(), combine = Self(), contain = Self() }
public struct AccessibilityTraits: Sendable { public static let isHeader = Self(), isButton = Self() }
public struct ContentTransition: Sendable { public static func numericText() -> Self { Self() }; public static let identity = Self() }
public struct PlainButtonStyle: Sendable {}
extension PlainButtonStyle { public static var plain: PlainButtonStyle { PlainButtonStyle() } }
public struct Link<Label: View>: _Leaf {
    let url: URL, label: Label
    public init(destination: URL, @ViewBuilder label: () -> Label) { url = destination; self.label = label() }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { let n = SwiftUI._node(of: label, env); return [n.wrap(draw: { r, pen in pen.report.links.append(url.absoluteString); n.draw(r, pen) })] }
}

// MARK: - For WidgetKit's stand-in and the harness

public func wrapDraw(_ n: Node, _ also: @escaping (Pen) -> Void) -> Node { n.wrap(draw: { r, pen in also(pen); n.draw(r, pen) }) }
public func ground(_ n: Node, _ under: Node) -> Node { n.wrap(draw: { r, pen in pen.report.background = { under.draw($0, $1) }; n.draw(r, pen) }) }
/// Draws a widget at its real size. Returns the inside of an SVG and what went wrong.
public func _picture(_ view: any View, _ size: CGSize, _ env: EnvironmentValues, margins: CGFloat) -> (String, Report) {
    let report = Report(), pen = Pen(report: report), under = Pen(report: Report())
    let n = _node(of: view, env), inside = CGRect(x: margins, y: margins, width: size.width - 2 * margins, height: size.height - 2 * margins)
    n.draw(Alignment.center.place(n.size(Proposal(w: inside.width, h: inside.height)), in: inside), pen)
    report.background?(CGRect(origin: .zero, size: size), under)
    let words = report.words.filter { !$0.text.trimmingCharacters(in: .whitespaces).isEmpty }
    for w in words where w.rect.minX < 7.5 || w.rect.minY < 7.5 || w.rect.maxX > size.width - 7.5 || w.rect.maxY > size.height - 7.5 { report.problems.append("\"\(w.text)\" stands closer than 8 pt to the edge") }
    for (i, a) in words.enumerated() { for b in words.dropFirst(i + 1) { let o = a.rect.intersection(b.rect); if !o.isNull, o.width > 1, o.height > 1 { report.problems.append("\"\(a.text)\" and \"\(b.text)\" overlap") } } }
    return (under.out + pen.out, report)
}
public protocol Layout { func _lay<V: View>(_ v: V) -> AnyView }
public struct HStackLayout: Layout { let a: VerticalAlignment, s: CGFloat?; public init(alignment: VerticalAlignment = .center, spacing: CGFloat? = nil) { a = alignment; s = spacing }
    public func _lay<V: View>(_ v: V) -> AnyView { AnyView(HStack(alignment: a, spacing: s) { v }) } }
public struct VStackLayout: Layout { let a: HorizontalAlignment, s: CGFloat?; public init(alignment: HorizontalAlignment = .center, spacing: CGFloat? = nil) { a = alignment; s = spacing }
    public func _lay<V: View>(_ v: V) -> AnyView { AnyView(VStack(alignment: a, spacing: s) { v }) } }
public struct AnyLayout: Layout { let l: any Layout; public init(_ v: any Layout) { l = v }
    public func _lay<V: View>(_ v: V) -> AnyView { l._lay(v) }
    public func callAsFunction<V: View>(@ViewBuilder _ c: () -> V) -> some View { _lay(c()) } }
