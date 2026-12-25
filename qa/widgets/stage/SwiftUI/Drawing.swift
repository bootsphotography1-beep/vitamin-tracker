import Foundation

public struct Angle: Sendable { public var degrees: Double; public static func degrees(_ v: Double) -> Angle { Angle(degrees: v) }; public static func radians(_ v: Double) -> Angle { Angle(degrees: v * 180 / .pi) }
    public init(degrees: Double) { self.degrees = degrees }; public init(radians: Double) { degrees = radians * 180 / .pi }; public var radians: Double { degrees * .pi / 180 } }
public struct UnitPoint: Sendable { public var x, y: CGFloat; public init(x: CGFloat, y: CGFloat) { self.x = x; self.y = y }
    public static let center = UnitPoint(x: 0.5, y: 0.5), top = UnitPoint(x: 0.5, y: 0), bottom = UnitPoint(x: 0.5, y: 1), leading = UnitPoint(x: 0, y: 0.5), trailing = UnitPoint(x: 1, y: 0.5), topLeading = UnitPoint(x: 0, y: 0), bottomTrailing = UnitPoint(x: 1, y: 1) }

// MARK: - Style

public protocol ShapeStyle { func _paint(_ env: EnvironmentValues, _ pen: Pen) -> String }
public struct AnyShapeStyle: ShapeStyle { let s: any ShapeStyle; public init<S: ShapeStyle>(_ s: S) { self.s = s }; public func _paint(_ env: EnvironmentValues, _ pen: Pen) -> String { s._paint(env, pen) } }
public struct Color: ShapeStyle, View, _Leaf, Hashable, Sendable {
    var r, g, b, a: Double, primary = false
    public init(red: Double, green: Double, blue: Double, opacity: Double = 1) { r = red; g = green; b = blue; a = opacity }
    init(primary a: Double) { r = 0; g = 0; b = 0; self.a = a; primary = true }
    public static let black = Color(red: 0, green: 0, blue: 0), white = Color(red: 1, green: 1, blue: 1), clear = Color(red: 0, green: 0, blue: 0, opacity: 0), primary = Color(primary: 1), secondary = Color(primary: 0.6)
    public func opacity(_ v: Double) -> Color { var c = self; c.a *= v; return c }
    func css(_ env: EnvironmentValues) -> String {
        let w = primary && env.colorScheme == .dark ? 1.0 : 0
        let v = primary ? [w, w, w] : [r, g, b]
        return "rgba(\(v.map { String(Int(($0 * 255).rounded())) }.joined(separator: ",")),\(a))"
    }
    public func _paint(_ env: EnvironmentValues, _ pen: Pen) -> String { css(env) }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { SwiftUI._nodes(of: Rectangle().fill(self), env) }
}
public struct HierarchicalShapeStyle: ShapeStyle, Sendable { let a: Double; public func _paint(_ env: EnvironmentValues, _ pen: Pen) -> String { Color.primary.opacity(a).css(env) }
    public static let primary = Self(a: 1), secondary = Self(a: 0.6), tertiary = Self(a: 0.3) }
extension ShapeStyle where Self == Color { public static var primary: Color { Color.primary }; public static var white: Color { Color.white }; public static var black: Color { Color.black }; public static var clear: Color { Color.clear } }
public struct Gradient { public struct Stop { let c: Color, at: CGFloat; public init(color: Color, location: CGFloat) { c = color; at = location } }; let stops: [Stop]
    public init(stops: [Stop]) { self.stops = stops }; public init(colors: [Color]) { stops = colors.enumerated().map { Stop(color: $1, location: colors.count < 2 ? 0 : CGFloat($0) / CGFloat(colors.count - 1)) } } }
public struct LinearGradient: ShapeStyle {
    let g: Gradient, a: UnitPoint, b: UnitPoint
    public init(colors: [Color], startPoint: UnitPoint, endPoint: UnitPoint) { g = Gradient(colors: colors); a = startPoint; b = endPoint }
    public init(stops: [Gradient.Stop], startPoint: UnitPoint, endPoint: UnitPoint) { g = Gradient(stops: stops); a = startPoint; b = endPoint }
    public init(gradient: Gradient, startPoint: UnitPoint, endPoint: UnitPoint) { g = gradient; a = startPoint; b = endPoint }
    public func _paint(_ env: EnvironmentValues, _ pen: Pen) -> String {
        Pen.ids += 1
        pen.out += "<linearGradient id=\"g\(Pen.ids)\" x1=\"\(f(a.x))\" y1=\"\(f(a.y))\" x2=\"\(f(b.x))\" y2=\"\(f(b.y))\">" + g.stops.map { "<stop offset=\"\(f($0.at))\" stop-color=\"\($0.c.css(env))\"/>" }.joined() + "</linearGradient>"
        return "url(#g\(Pen.ids))"
    }
}

// MARK: - Paths and shapes

public struct StrokeStyle { public var lineWidth: CGFloat, lineCap: CGLineCap, lineJoin: CGLineJoin, dash: [CGFloat], dashPhase: CGFloat
    public init(lineWidth: CGFloat = 1, lineCap: CGLineCap = .butt, lineJoin: CGLineJoin = .miter, miterLimit: CGFloat = 10, dash: [CGFloat] = [], dashPhase: CGFloat = 0) { self.lineWidth = lineWidth; self.lineCap = lineCap; self.lineJoin = lineJoin; self.dash = dash; self.dashPhase = dashPhase }
    var svg: String { "stroke-width=\"\(f(lineWidth))\" stroke-linecap=\"\(lineCap)\" stroke-linejoin=\"\(lineJoin)\"" + (dash.isEmpty ? "" : " stroke-dasharray=\"\(dash.map(f).joined(separator: " "))\" stroke-dashoffset=\"\(f(dashPhase))\"") } }
public enum CGLineCap: Sendable { case butt, round, square }
public enum CGLineJoin: Sendable { case miter, round, bevel }

public struct Path: Shape {
    enum Step { case move(CGPoint), line(CGPoint), curve(CGPoint, CGPoint, CGPoint), close }
    var steps: [Step] = []
    public init() {}
    public init(_ make: (inout Path) -> Void) { make(&self) }
    public init(ellipseIn r: CGRect) { addEllipse(in: r) }
    public init(_ r: CGRect) { addRect(r) }
    public init(roundedRect r: CGRect, cornerRadius c: CGFloat) { addRoundedRect(in: r, cornerSize: CGSize(width: c, height: c)) }
    public func path(in rect: CGRect) -> Path { self }
    public var isEmpty: Bool { steps.isEmpty }
    public mutating func move(to p: CGPoint) { steps.append(.move(p)) }
    public mutating func addLine(to p: CGPoint) { steps.append(.line(p)) }
    public mutating func addCurve(to p: CGPoint, control1 a: CGPoint, control2 b: CGPoint) { steps.append(.curve(a, b, p)) }
    public mutating func closeSubpath() { steps.append(.close) }
    public mutating func addPath(_ p: Path) { steps += p.steps }
    public mutating func addRect(_ r: CGRect) { move(to: r.origin); addLine(to: CGPoint(x: r.maxX, y: r.minY)); addLine(to: CGPoint(x: r.maxX, y: r.maxY)); addLine(to: CGPoint(x: r.minX, y: r.maxY)); closeSubpath() }
    /// Starts at 3 o'clock and goes clockwise on screen, as SwiftUI's circle does.
    public mutating func addEllipse(in r: CGRect) {
        let k: CGFloat = 0.5522847, x = r.midX, y = r.midY, w = r.width / 2, h = r.height / 2
        move(to: CGPoint(x: x + w, y: y))
        addCurve(to: CGPoint(x: x, y: y + h), control1: CGPoint(x: x + w, y: y + h * k), control2: CGPoint(x: x + w * k, y: y + h))
        addCurve(to: CGPoint(x: x - w, y: y), control1: CGPoint(x: x - w * k, y: y + h), control2: CGPoint(x: x - w, y: y + h * k))
        addCurve(to: CGPoint(x: x, y: y - h), control1: CGPoint(x: x - w, y: y - h * k), control2: CGPoint(x: x - w * k, y: y - h))
        addCurve(to: CGPoint(x: x + w, y: y), control1: CGPoint(x: x + w * k, y: y - h), control2: CGPoint(x: x + w, y: y - h * k))
        closeSubpath()
    }
    public mutating func addRoundedRect(in r: CGRect, cornerSize s: CGSize, style: RoundedCornerStyle = .continuous) {
        let c = min(s.width, r.width / 2, r.height / 2), k = c * (1 - 0.5522847)
        move(to: CGPoint(x: r.minX + c, y: r.minY)); addLine(to: CGPoint(x: r.maxX - c, y: r.minY))
        addCurve(to: CGPoint(x: r.maxX, y: r.minY + c), control1: CGPoint(x: r.maxX - k, y: r.minY), control2: CGPoint(x: r.maxX, y: r.minY + k)); addLine(to: CGPoint(x: r.maxX, y: r.maxY - c))
        addCurve(to: CGPoint(x: r.maxX - c, y: r.maxY), control1: CGPoint(x: r.maxX, y: r.maxY - k), control2: CGPoint(x: r.maxX - k, y: r.maxY)); addLine(to: CGPoint(x: r.minX + c, y: r.maxY))
        addCurve(to: CGPoint(x: r.minX, y: r.maxY - c), control1: CGPoint(x: r.minX + k, y: r.maxY), control2: CGPoint(x: r.minX, y: r.maxY - k)); addLine(to: CGPoint(x: r.minX, y: r.minY + c))
        addCurve(to: CGPoint(x: r.minX + c, y: r.minY), control1: CGPoint(x: r.minX, y: r.minY + k), control2: CGPoint(x: r.minX + k, y: r.minY)); closeSubpath()
    }
    public mutating func addArc(center c: CGPoint, radius r: CGFloat, startAngle a: Angle, endAngle b: Angle, clockwise: Bool) {
        // SwiftUI's "clockwise" is in flipped coordinates: false goes clockwise on screen.
        var span = b.radians - a.radians
        if clockwise { while span > 0 { span -= 2 * .pi } } else { while span < 0 { span += 2 * .pi } }
        let n = max(2, Int(abs(span) * 40))
        for i in 0...n { let t = a.radians + span * Double(i) / Double(n), p = CGPoint(x: c.x + r * CGFloat(cos(t)), y: c.y + r * CGFloat(sin(t))); if i == 0 && (steps.isEmpty) { move(to: p) } else { addLine(to: p) } }
    }
    func map(_ t: (CGPoint) -> CGPoint) -> Path { var p = Path(); p.steps = steps.map { switch $0 { case .move(let a): return .move(t(a)); case .line(let a): return .line(t(a)); case .curve(let a, let b, let c): return .curve(t(a), t(b), t(c)); case .close: return .close } }; return p }
    public func applying(_ m: CGAffineTransform) -> Path { map { CGPoint(x: m.a * $0.x + m.c * $0.y + m.tx, y: m.b * $0.x + m.d * $0.y + m.ty) } }
    public func offsetBy(dx: CGFloat, dy: CGFloat) -> Path { map { CGPoint(x: $0.x + dx, y: $0.y + dy) } }
    public func trimmedPath(from a: CGFloat, to b: CGFloat) -> Path {
        var lines: [[CGPoint]] = [], start = CGPoint.zero, now = CGPoint.zero
        for s in steps { switch s {
            case .move(let p): lines.append([p]); start = p; now = p
            case .line(let p): lines[lines.count - 1].append(p); now = p
            case .curve(let c1, let c2, let p):
                for i in 1...32 { let t = CGFloat(i) / 32, u = 1 - t; lines[lines.count - 1].append(CGPoint(x: u*u*u*now.x + 3*u*u*t*c1.x + 3*u*t*t*c2.x + t*t*t*p.x, y: u*u*u*now.y + 3*u*u*t*c1.y + 3*u*t*t*c2.y + t*t*t*p.y)) }
                now = p
            case .close: if now != start { lines[lines.count - 1].append(start); now = start } } }
        let long = { (p: CGPoint, q: CGPoint) in hypot(q.x - p.x, q.y - p.y) }
        let total = lines.reduce(CGFloat(0)) { $0 + zip($1, $1.dropFirst()).reduce(CGFloat(0)) { $0 + long($1.0, $1.1) } }
        let from = max(0, a) * total, to = min(1, b) * total
        var at: CGFloat = 0, out = Path()
        guard to > from else { return out }
        for l in lines { var open = false
            for (p, q) in zip(l, l.dropFirst()) { let d = long(p, q); defer { at += d }
                guard d > 0, at + d > from, at < to else { continue }
                let s = max(0, (from - at) / d), e = min(1, (to - at) / d)
                if !open { out.move(to: CGPoint(x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s)); open = true }
                out.addLine(to: CGPoint(x: p.x + (q.x - p.x) * e, y: p.y + (q.y - p.y) * e)) } }
        return out
    }
    var d: String { steps.map { switch $0 { case .move(let p): return "M\(f(p.x)) \(f(p.y))"; case .line(let p): return "L\(f(p.x)) \(f(p.y))"; case .curve(let a, let b, let c): return "C\(f(a.x)) \(f(a.y)) \(f(b.x)) \(f(b.y)) \(f(c.x)) \(f(c.y))"; case .close: return "Z" } }.joined() }
}
public struct CGAffineTransform: Sendable { public var a, b, c, d, tx, ty: CGFloat
    public init(a: CGFloat, b: CGFloat, c: CGFloat, d: CGFloat, tx: CGFloat, ty: CGFloat) { self.a = a; self.b = b; self.c = c; self.d = d; self.tx = tx; self.ty = ty }
    public static let identity = CGAffineTransform(a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0)
    public init(scaleX x: CGFloat, y: CGFloat) { self.init(a: x, b: 0, c: 0, d: y, tx: 0, ty: 0) }
    public init(translationX x: CGFloat, y: CGFloat) { self.init(a: 1, b: 0, c: 0, d: 1, tx: x, ty: y) }
    public func concatenating(_ m: CGAffineTransform) -> CGAffineTransform { .init(a: a * m.a + b * m.c, b: a * m.b + b * m.d, c: c * m.a + d * m.c, d: c * m.b + d * m.d, tx: tx * m.a + ty * m.c + m.tx, ty: tx * m.b + ty * m.d + m.ty) }
    public func scaledBy(x: CGFloat, y: CGFloat) -> CGAffineTransform { CGAffineTransform(scaleX: x, y: y).concatenating(self) }
    public func translatedBy(x: CGFloat, y: CGFloat) -> CGAffineTransform { CGAffineTransform(translationX: x, y: y).concatenating(self) }
}
public enum RoundedCornerStyle: Sendable { case circular, continuous }

public protocol Shape: View { func path(in rect: CGRect) -> Path }
extension Shape { public var body: _Many { fatalError() } }
public protocol InsettableShape: Shape { associatedtype InsetShape: InsettableShape; func inset(by amount: CGFloat) -> InsetShape }
public struct _Inset<S: Shape>: InsettableShape { let s: S, by: CGFloat; public func path(in r: CGRect) -> Path { s.path(in: r.insetBy(dx: by, dy: by)) }; public func inset(by amount: CGFloat) -> _Inset<S> { _Inset(s: s, by: by + amount) } }
/// Corners shrink with the inset, as SwiftUI's do.
public struct RoundedRectangle: InsettableShape { let c: CGFloat; var i: CGFloat = 0
    public init(cornerRadius: CGFloat, style: RoundedCornerStyle = .continuous) { c = cornerRadius }
    public func path(in r: CGRect) -> Path { Path(roundedRect: r.insetBy(dx: i, dy: i), cornerRadius: max(0, c - i)) }
    public func inset(by amount: CGFloat) -> RoundedRectangle { var s = self; s.i += amount; return s } }
/// The widget's own outline. 24 pt here; iOS picks the real one.
public struct ContainerRelativeShape: InsettableShape { var i: CGFloat = 0; public init() {}
    public func path(in r: CGRect) -> Path { Path(roundedRect: r.insetBy(dx: i, dy: i), cornerRadius: max(0, 24 - i)) }
    public func inset(by amount: CGFloat) -> ContainerRelativeShape { var s = self; s.i += amount; return s } }
public struct Circle: InsettableShape { public init() {}; public func path(in r: CGRect) -> Path { let d = min(r.width, r.height); return Path(ellipseIn: CGRect(x: r.midX - d / 2, y: r.midY - d / 2, width: d, height: d)) }; public func inset(by a: CGFloat) -> _Inset<Circle> { _Inset(s: self, by: a) } }
public struct Capsule: InsettableShape { public init(style: RoundedCornerStyle = .continuous) {}; public func path(in r: CGRect) -> Path { Path(roundedRect: r, cornerRadius: min(r.width, r.height) / 2) }; public func inset(by a: CGFloat) -> _Inset<Capsule> { _Inset(s: self, by: a) } }
public struct Rectangle: InsettableShape { public init() {}; public func path(in r: CGRect) -> Path { Path(r) }; public func inset(by a: CGFloat) -> _Inset<Rectangle> { _Inset(s: self, by: a) } }
public struct UnevenRoundedRectangle: Shape { let a, b, c, d: CGFloat
    public init(topLeadingRadius: CGFloat = 0, bottomLeadingRadius: CGFloat = 0, bottomTrailingRadius: CGFloat = 0, topTrailingRadius: CGFloat = 0, style: RoundedCornerStyle = .continuous) { a = topLeadingRadius; b = topTrailingRadius; c = bottomTrailingRadius; d = bottomLeadingRadius }
    public func path(in r: CGRect) -> Path { let m = min(r.width, r.height), l = min(a, m), t = min(b, m), z = min(c, m), y = min(d, m), k: CGFloat = 1 - 0.5522847
        return Path { p in p.move(to: CGPoint(x: r.minX + l, y: r.minY)); p.addLine(to: CGPoint(x: r.maxX - t, y: r.minY)); p.addCurve(to: CGPoint(x: r.maxX, y: r.minY + t), control1: CGPoint(x: r.maxX - t * k, y: r.minY), control2: CGPoint(x: r.maxX, y: r.minY + t * k))
            p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - z)); p.addCurve(to: CGPoint(x: r.maxX - z, y: r.maxY), control1: CGPoint(x: r.maxX, y: r.maxY - z * k), control2: CGPoint(x: r.maxX - z * k, y: r.maxY)); p.addLine(to: CGPoint(x: r.minX + y, y: r.maxY))
            p.addCurve(to: CGPoint(x: r.minX, y: r.maxY - y), control1: CGPoint(x: r.minX + y * k, y: r.maxY), control2: CGPoint(x: r.minX, y: r.maxY - y * k)); p.addLine(to: CGPoint(x: r.minX, y: r.minY + l)); p.addCurve(to: CGPoint(x: r.minX + l, y: r.minY), control1: CGPoint(x: r.minX, y: r.minY + l * k), control2: CGPoint(x: r.minX + l * k, y: r.minY)); p.closeSubpath() } } }
public struct _Trimmed<S: Shape>: Shape { let s: S, a: CGFloat, b: CGFloat; public func path(in r: CGRect) -> Path { s.path(in: r).trimmedPath(from: a, to: b) } }

func shapeNode(_ s: any Shape, _ fill: AnyShapeStyle, _ stroke: StrokeStyle?, _ env: EnvironmentValues, eo: Bool = false) -> Node {
    Node(size: { p in if s is Circle { let d = min(p.w ?? 10, p.h ?? 10); return CGSize(width: p.w == nil && p.h == nil ? 10 : d, height: d) }; return CGSize(width: p.w ?? 10, height: p.h ?? 10) },
         draw: { r, pen in let paint = fill._paint(env, pen), d = s.path(in: r).d
            guard !d.isEmpty else { return }
            pen.out += stroke.map { "<path d=\"\(d)\" fill=\"none\" stroke=\"\(paint)\" \($0.svg)/>" } ?? "<path d=\"\(d)\" fill=\"\(paint)\"\(eo ? " fill-rule=\"evenodd\"" : "")/>" })
}
public struct FillStyle { let eo: Bool; public init(eoFill: Bool = false, antialiased: Bool = true) { eo = eoFill } }
public struct _Painted: _Leaf { let s: any Shape, p: AnyShapeStyle, st: StrokeStyle?, eo: Bool; public func _nodes(_ env: EnvironmentValues) -> [Node] { [shapeNode(s, p, st, env, eo: eo)] } }
extension Shape {
    public func fill<S: ShapeStyle>(_ s: S, style: FillStyle = FillStyle()) -> _Painted { _Painted(s: self, p: AnyShapeStyle(s), st: nil, eo: style.eo) }
    public func stroke<S: ShapeStyle>(_ s: S, lineWidth: CGFloat = 1) -> _Painted { _Painted(s: self, p: AnyShapeStyle(s), st: StrokeStyle(lineWidth: lineWidth), eo: false) }
    public func stroke<S: ShapeStyle>(_ s: S, style: StrokeStyle) -> _Painted { _Painted(s: self, p: AnyShapeStyle(s), st: style, eo: false) }
    public func trim(from a: CGFloat = 0, to b: CGFloat = 1) -> _Trimmed<Self> { _Trimmed(s: self, a: a, b: b) }
}
extension InsettableShape { public func strokeBorder<S: ShapeStyle>(_ s: S, lineWidth: CGFloat = 1) -> _Painted { inset(by: lineWidth / 2).stroke(s, lineWidth: lineWidth) } }

public struct GraphicsContext {
    let env: EnvironmentValues, pen: Pen, o: CGPoint
    public struct Shading { let s: AnyShapeStyle; public static func color(_ c: Color) -> Shading { Shading(s: AnyShapeStyle(c)) }; public static func style<S: ShapeStyle>(_ v: S) -> Shading { Shading(s: AnyShapeStyle(v)) } }
    public func fill(_ p: Path, with s: Shading, style: FillStyle = FillStyle()) { pen.out += "<path d=\"\(p.offsetBy(dx: o.x, dy: o.y).d)\" fill=\"\(s.s._paint(env, pen))\"\(style.eo ? " fill-rule=\"evenodd\"" : "")/>" }
    public func stroke(_ p: Path, with s: Shading, style: StrokeStyle) { pen.out += "<path d=\"\(p.offsetBy(dx: o.x, dy: o.y).d)\" fill=\"none\" stroke=\"\(s.s._paint(env, pen))\" \(style.svg)/>" }
    public func stroke(_ p: Path, with s: Shading, lineWidth: CGFloat = 1) { stroke(p, with: s, style: StrokeStyle(lineWidth: lineWidth)) }
}
public struct Canvas: _Leaf { let r: (inout GraphicsContext, CGSize) -> Void
    public init(opaque: Bool = false, rendersAsynchronously: Bool = false, renderer: @escaping (inout GraphicsContext, CGSize) -> Void) { r = renderer }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { [Node(size: { CGSize(width: $0.w ?? 10, height: $0.h ?? 10) }, draw: { rect, pen in var c = GraphicsContext(env: env, pen: pen, o: rect.origin); r(&c, rect.size) })] } }

// MARK: - Text

public struct Font: Sendable { public struct Weight: Hashable, Sendable { let v: Int; public static let regular = Weight(v: 400), medium = Weight(v: 500), semibold = Weight(v: 600), bold = Weight(v: 700), heavy = Weight(v: 700) }
    public enum Design: Sendable { case `default`, rounded }
    var size: CGFloat, w: Weight
    public static func system(size: CGFloat, weight: Weight = .regular, design: Design = .default) -> Font { Font(size: size, w: weight) }
    public func weight(_ w: Weight) -> Font { Font(size: size, w: w) }
    public func monospacedDigit() -> Font { self } }
public struct Text: _Leaf {
    struct Part { var s: String, font: Font? = nil, style: AnyShapeStyle? = nil, digits = false, track: CGFloat? = nil }
    var parts: [Part]
    public init<S: StringProtocol>(_ s: S) { parts = [Part(s: String(s))] }
    public init(verbatim s: String) { parts = [Part(s: s)] }
    func each(_ f: (inout Part) -> Void) -> Text { var t = self; for i in t.parts.indices { f(&t.parts[i]) }; return t }
    public func font(_ v: Font?) -> Text { each { $0.font = $0.font ?? v } }
    public func foregroundStyle<S: ShapeStyle>(_ v: S) -> Text { each { $0.style = $0.style ?? AnyShapeStyle(v) } }
    public func monospacedDigit() -> Text { each { $0.digits = true } }
    public func tracking(_ v: CGFloat) -> Text { each { $0.track = $0.track ?? v } }
    public func kerning(_ v: CGFloat) -> Text { tracking(v) }
    public static func + (a: Text, b: Text) -> Text { var t = a; t.parts += b.parts; return t }
    public func _nodes(_ env: EnvironmentValues) -> [Node] {
        let base = env.font ?? .system(size: 17)
        let runs = parts.map { p -> (s: String, size: CGFloat, w: Int, digits: Bool, track: CGFloat, style: AnyShapeStyle) in
            let font = p.font ?? base
            return (p.s, font.size, (env._weight ?? font.w).v, p.digits || env._digits, p.track ?? env._tracking, p.style ?? env._foreground ?? AnyShapeStyle(Color.primary)) }
        let big = runs.map(\.size).max() ?? 17, all = runs.map(\.s).joined()
        func wide(_ s: String, _ r: (s: String, size: CGFloat, w: Int, digits: Bool, track: CGFloat, style: AnyShapeStyle)) -> CGFloat { Metrics.width(s, weight: r.w, digits: r.digits) * r.size + r.track * CGFloat(s.count) }
        let ideal = runs.reduce(CGFloat(0)) { $0 + wide($1.s, $1) }
        let high = { (k: CGFloat) in (big * k * 1.193).rounded(.up) }
        /// Lines of words, for one-run text only.
        func broken(_ width: CGFloat) -> [String] {
            guard runs.count == 1, env.lineLimit != 1, ideal > width + 0.01 else { return [all] }
            var lines: [String] = [], now = ""
            for word in all.split(separator: " ").map(String.init) { let next = now.isEmpty ? word : now + " " + word; if wide(next, runs[0]) <= width + 0.01 || now.isEmpty { now = next } else { lines.append(now); now = word } }
            return lines + [now]
        }
        func fit(_ w: CGFloat?) -> (k: CGFloat, lines: [String], width: CGFloat) {
            guard let w, ideal > w + 0.01 else { return (1, [all], ideal) }
            let lines = broken(w)
            if lines.count > 1 { let kept = env.lineLimit.map { Array(lines.prefix($0)) } ?? lines; return (1, kept, min(w, kept.map { wide($0, runs[0]) }.max() ?? 0)) }
            let k = max(env.minimumScaleFactor, w / ideal)
            return (k, [all], min(w, ideal * k))
        }
        return [Node(size: { p in let s = fit(p.w); return CGSize(width: s.width, height: high(s.k) * CGFloat(s.lines.count)) }, draw: { r, pen in
            let s = fit(r.width + 0.02), h = high(s.k)
            if s.k < 0.995 { pen.report.problems.append("\"\(all)\" shrinks to \(Int(s.k * 100))%") }
            if s.lines.count == 1 && ideal * s.k > r.width + 0.5 { pen.report.problems.append("\"\(all)\" is cut off (\(f(ideal * s.k)) in \(f(r.width)))") }
            if s.lines.count > 1 && s.lines.joined(separator: " ").count < all.count { pen.report.problems.append("\"\(all)\" loses its last lines") }
            for (i, line) in s.lines.enumerated() {
                let y = r.minY + CGFloat(i) * h + big * s.k * 0.952 + (h - big * s.k * 1.193) / 2, w = s.lines.count > 1 ? wide(line, runs[0]) : s.width
                var x = r.minX + (r.width - w) * (env.multilineTextAlignment == .leading ? 0 : env.multilineTextAlignment == .center ? 0.5 : 1)
                pen.report.words.append(.init(text: line, rect: CGRect(x: pen.dx + pen.scale * x, y: pen.dy + pen.scale * (y - big * s.k * 0.74), width: pen.scale * w, height: pen.scale * big * s.k * 0.76), size: (runs.filter { !$0.s.trimmingCharacters(in: .whitespaces).isEmpty }.map(\.size).min() ?? big) * s.k * pen.scale))
                for run in runs { let t = s.lines.count > 1 ? line : run.s
                    pen.out += "<text x=\"\(f(x))\" y=\"\(f(y))\" font-size=\"\(f(run.size * s.k))\" font-weight=\"\(run.w)\" letter-spacing=\"\(f(run.track * s.k))\" fill=\"\(run.style._paint(env, pen))\"\(run.digits ? " class=\"t\"" : "") xml:space=\"preserve\">\(t.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;"))</text>"
                    x += wide(t, run) * s.k; if s.lines.count > 1 { break } }
            }
        }, baseline: { _ in (big * 0.952).rounded() })]
    }
}
/// SF Symbols are not on this machine: a grey square says where one goes. Mike's own icons are paths and draw as they are.
public struct Image: _Leaf { let n: String, system: Bool; public init(systemName: String) { n = systemName; system = true }; public init(_ name: String) { n = name; system = false }
    public func resizable() -> Image { self }; public func scaledToFit() -> Image { self }
    public func _nodes(_ env: EnvironmentValues) -> [Node] { let s = env.font?.size ?? 17
        return [Node(size: { _ in CGSize(width: s * 1.1, height: s * 1.193) }, draw: { r, pen in pen.report.problems.append("symbol \(n) is only a placeholder here"); pen.out += "<path d=\"\(Path(roundedRect: r.insetBy(dx: 1, dy: 1), cornerRadius: 3).d)\" fill=\"\((env._foreground ?? AnyShapeStyle(Color.primary))._paint(env, pen))\"/>" })] } }
