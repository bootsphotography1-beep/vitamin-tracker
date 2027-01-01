import RealityKit
import UIKit

/// The body mesh. Positions change every pose, the paint only when the
/// highlighted muscle changes, and the rest never.
@available(iOS 18, *)
@MainActor
final class BodyMesh {
  let entity: ModelEntity
  private let mesh: LowLevelMesh
  private let weld: [UInt16]

  init(_ skinner: Skinner, rig: LiftFile<RigHeader>, bounds: BoundingBox, material: any Material) throws {
    weld = skinner.weld
    var d = LowLevelMesh.Descriptor()
    d.vertexCapacity = weld.count
    d.vertexAttributes = [
      .init(semantic: .position, format: .float3, layoutIndex: 0, offset: 0),
      .init(semantic: .normal, format: .float3, layoutIndex: 0, offset: 12),
      .init(semantic: .uv0, format: .float2, layoutIndex: 1, offset: 0),
      .init(semantic: .color, format: .float4, layoutIndex: 2, offset: 0),
    ]
    d.vertexLayouts = [
      .init(bufferIndex: 0, bufferStride: MemoryLayout<BodyVertex>.stride),
      .init(bufferIndex: 1, bufferStride: 8),
      .init(bufferIndex: 2, bufferStride: 16),
    ]
    d.indexCapacity = skinner.indices.count
    d.indexType = .uint16
    let mesh = try LowLevelMesh(descriptor: d)
    mesh.withUnsafeMutableIndices { out in skinner.indices.withUnsafeBytes { out.copyMemory(from: $0) } }
    let uv = try rig.array("uv", of: SIMD2<UInt16>.self)
    guard uv.count == weld.count else { throw LiftError.damaged("uv") }
    mesh.withUnsafeMutableBytes(bufferIndex: 1) { raw in
      let out = raw.bindMemory(to: SIMD2<Float>.self)
      for (i, p) in uv.enumerated() { out[i] = SIMD2(Float(p.x) / 65535, 1 - Float(p.y) / 65535) }
    }
    mesh.parts.replaceAll([.init(indexCount: skinner.indices.count, topology: .triangle, bounds: bounds)])
    self.mesh = mesh
    entity = ModelEntity(mesh: try MeshResource(from: mesh), materials: [material])
  }

  func show(_ frame: PoseFrame) {
    mesh.withUnsafeMutableBytes(bufferIndex: 0) { $0.copyMemory(from: UnsafeRawBufferPointer(frame.vertices)) }
  }

  func paint(_ colors: [SIMD4<Float>]) {
    mesh.withUnsafeMutableBytes(bufferIndex: 2) { raw in
      let out = raw.bindMemory(to: SIMD4<Float>.self)
      for (i, j) in weld.enumerated() { out[i] = colors[Int(j)] }
    }
  }
}

/// Everything about the lift on screen.
@available(iOS 18, *)
@MainActor
struct Scene {
  let lift: Lift
  let skinner: Skinner
  let solver: PoseSolver
  let bounds: BoundingBox
  let root = Entity()
  let body: BodyMesh
  var props: [Entity] = []
  var machines: [Entity] = []
  var rods: [Entity] = []
  /// The pose on screen, and the spare one to solve into.
  var shown: PoseFrame
  var spare: PoseFrame?
}

/// Plays one lift in 3D. Drag to turn, pinch to come closer, tap a muscle to see only that one.
@available(iOS 18, *)
public final class LiftStageView: UIView, UIGestureRecognizerDelegate {
  public var onReady: (() -> Void)?
  public var onError: ((any Error) -> Void)?
  /// The number of the tapped muscle, counted from 1, or nil for all.
  public var onMuscle: ((Int?) -> Void)?
  /// The person turned the lifter by hand.
  public var onTurn: (() -> Void)?

  public var isPlaying = true { didSet { if isPlaying != oldValue { updateClock() } } }
  public var speed = 1.0
  public var muscle: Int? { didSet { if muscle != oldValue { repaint(animated: true) } } }
  /// Highest number of pictures and poses per second.
  public var frameRate = 60 { didSet { clock?.preferredFrameRateRange = rates } }

  static let lens: Float = 16
  // The icon renderer in the tests reaches into these.
  let view = ARView(frame: .zero, cameraMode: .nonAR, automaticallyConfigureSession: false)
  private let world = AnchorEntity(world: .zero)
  let camera = PerspectiveCamera()
  let lightRig = Entity()
  var dotFloor: Entity?
  private var look: StudioLook
  private var orbit = OrbitCamera(.init(yaw: 0.6, pitch: 0.15))
  /// The view that was picked last, also while the lift is still loading.
  private var picked = StageAngle.best
  private(set) var scene: Scene?
  /// The id of the lift on the stage.
  var shown: String? { scene?.lift.id }
  /// Where the camera is now.
  var pose: OrbitCamera.Pose { orbit.pose }
  private var clock: CADisplayLink?
  private var lastTick: CFTimeInterval?
  private var time = 0.0
  private var isSolving = false, wantsPose = false
  private var loading: Task<Void, Never>?
  private var relighting: Task<Void, Never>?
  private var fade: (from: [SIMD4<Float>], to: [SIMD4<Float>], start: CFTimeInterval)?
  private var painted: [SIMD4<Float>] = []
  let meter = StageMeter()

  private static var materialCache: ShaderGraphMaterial?
  private static var lightCache: [Bool: EnvironmentResource] = [:]

  public init(dark: Bool) {
    look = StudioLook(dark: dark)
    super.init(frame: .zero)
    clipsToBounds = true
    view.renderOptions = [.disableMotionBlur, .disableDepthOfField, .disableCameraGrain, .disableHDR,
                          .disablePersonOcclusion, .disableFaceMesh, .disableAREnvironmentLighting,
                          .disableGroundingShadows]
    view.isUserInteractionEnabled = false
    addSubview(view)
    camera.camera.fieldOfViewInDegrees = Self.lens
    world.addChild(camera)
    world.addChild(lightRig)
    view.scene.addAnchor(world)
    dress()

    let pan = UIPanGestureRecognizer(target: self, action: #selector(turn))
    pan.maximumNumberOfTouches = 1
    let press = UILongPressGestureRecognizer(target: self, action: #selector(press))
    press.minimumPressDuration = 0
    press.cancelsTouchesInView = false
    for g in [pan, press, UIPinchGestureRecognizer(target: self, action: #selector(pinch)),
              UITapGestureRecognizer(target: self, action: #selector(tap))] {
      g.delegate = self
      addGestureRecognizer(g)
    }
    isAccessibilityElement = true
    accessibilityTraits = .image
  }
  public required init?(coder: NSCoder) { nil }

  // MARK: Loading

  /// Lets go of everything on the stage. The view is finished after this.
  func tearDown() {
    loading?.cancel()
    relighting?.cancel()
    clock?.invalidate()
    clock = nil
    (onReady, onError, onMuscle, onTurn) = (nil, nil, nil, nil)
    scene = nil
    view.environment.lighting.resource = nil
    view.scene.anchors.removeAll()
    view.removeFromSuperview()
  }

  static var holdsShared: Bool { materialCache != nil || !lightCache.isEmpty }

  /// Drops the shader and the light that every stage shares. The next lift loads them again.
  /// RealityKit keeps its own engine loaded for the life of the app, so the first lift leaves some memory in use.
  static func dropShared() {
    materialCache = nil
    lightCache = [:]
  }

  /// Shows a lift. A second call replaces the first.
  public func load(_ lift: Lift, _ body: LiftBody, from library: LiftLibrary, at angle: StageAngle = .best) {
    loading?.cancel()
    picked = angle
    let asked = CACurrentMediaTime(), keepsAngle = scene?.lift.id == lift.id
    loading = Task { [weak self] in
      do {
        let (assets, skinner, first) = try await Self.prepare(lift.id, body, library)
        let fibre = try await TextureResource(contentsOf: library.fibre(body), options: .init(semantic: .raw))
        if Self.materialCache == nil {
          let material = try await StudioLook.bodyMaterial()
          try Task.checkCancellation()
          Self.materialCache = material
        }
        guard let self, !Task.isCancelled, let material = Self.materialCache else { return }
        try self.build(lift, assets, skinner, first, material, fibre)
        if !keepsAngle { self.orbit = OrbitCamera(OrbitCamera.pose(self.picked, for: lift.hero, liftID: lift.id)) }
        self.placeCamera()
        self.updateClock()
        self.meter.loadMilliseconds = (CACurrentMediaTime() - asked) * 1000
        // RealityKit needs a moment for its first picture.
        try await Task.sleep(for: .milliseconds(80))
        self.onReady?()
      } catch is CancellationError {
      } catch {
        if !Task.isCancelled { self?.onError?(error) }
      }
    }
  }

  /// Reading, checking and the first pose, away from the main thread.
  @concurrent
  private nonisolated static func prepare(
    _ lift: Lift.ID, _ body: LiftBody, _ library: LiftLibrary
  ) async throws -> (LiftLibrary.Assets, Skinner, PoseFrame) {
    let assets = try library.assets(lift, body)
    let skinner = try Skinner(clip: assets.clip, rig: assets.rig)
    let frame = skinner.makeFrame()
    skinner.solve(0, into: frame)
    return (assets, skinner, frame)
  }

  private func build(_ lift: Lift, _ assets: LiftLibrary.Assets, _ skinner: Skinner, _ first: PoseFrame,
                     _ material: ShaderGraphMaterial, _ fibre: TextureResource) throws {
    var material = material
    try look.dress(&material, fibre: fibre)
    let h = assets.clip.header
    let bounds = BoundingBox(min: h.bounds[0], max: h.bounds[1])
    var next = Scene(lift: lift, skinner: skinner, solver: PoseSolver(skinner), bounds: bounds,
                     body: try BodyMesh(skinner, rig: assets.rig, bounds: BoundingBox(min: bounds.min - 0.3, max: bounds.max + 0.3),
                                        material: material),
                     shown: first, spare: skinner.makeFrame())
    next.root.addChild(next.body.entity)
    func gear(_ name: String) throws -> ModelEntity {
      guard let file = assets.gear[name] else { throw LiftError.missing(name) }
      let entity = try Self.gear(file, look)
      next.root.addChild(entity)
      return entity
    }
    if let prop = h.prop {
      let first = try gear(prop)
      next.props = [first]
      if skinner.handJoints.count == 2 {
        let second = first.clone(recursive: false)
        next.root.addChild(second)
        next.props.append(second)
      }
    }
    if let name = h.stationary { _ = try gear(name) }
    for piece in h.pieces {
      let entity = try gear(piece.name), place = Placement(piece.place)
      entity.position = place.position
      entity.orientation = place.turn
    }
    next.machines = try h.rigid.map(gear)
    for part in h.parts {
      let mesh: MeshResource = switch Int(part[0]) {
      case 0: .generateCylinder(height: 1, radius: 0.5)
      case 1: .generateBox(size: 1, cornerRadius: 0.06)
      default: .generateSphere(radius: 0.5)
      }
      let rod = ModelEntity(mesh: mesh, materials: [look.gear(Int(part[3]))])
      rod.name = String(Int(part[3]))
      rod.scale = [part[1], 1, part[2]]
      next.root.addChild(rod)
      if part.count == 10 {
        Self.span(rod, SIMD3(part[4], part[5], part[6]), SIMD3(part[7], part[8], part[9]))
      } else {
        next.rods.append(rod)
      }
    }
    let contact = try look.contact(h.shadows)
    contact.name = Self.contactName
    next.root.addChild(contact)
    shadowSpots = h.shadows

    scene?.root.removeFromParent()
    scene = next
    time = 0
    isSolving = false
    fade = nil
    painted = []
    if let muscle, muscle > lift.muscles.count { self.muscle = nil }
    repaint(animated: false)
    show(first)
    world.addChild(next.root)
  }

  static let contactName = "contact"
  private var shadowSpots: [[Float]] = []

  /// Remembers the source colour in the entity name, so a theme change can repaint it.
  private static func gear(_ file: LiftFile<GearHeader>, _ look: StudioLook) throws -> ModelEntity {
    let points = try file.points("positions"), normals = try file.points("normals")
    let indices = try file.array("indices", of: UInt16.self)
    guard points.count == normals.count, file.header.groups.reduce(0, +) == indices.count,
          Int(indices.max() ?? 0) < points.count else { throw LiftError.damaged("gear") }
    var parts: [MeshDescriptor] = [], at = 0
    for (i, size) in file.header.groups.enumerated() {
      var d = MeshDescriptor(name: "\(i)")
      // Keep only the points this material uses.
      var lookup = [UInt16: UInt32](), own: [SIMD3<Float>] = [], turned: [SIMD3<Float>] = [], corners: [UInt32] = []
      for index in indices[at..<at + size] {
        if let known = lookup[index] {
          corners.append(known)
        } else {
          let new = UInt32(own.count)
          lookup[index] = new
          own.append(points[Int(index)])
          turned.append(normals[Int(index)])
          corners.append(new)
        }
      }
      at += size
      d.positions = MeshBuffer(own)
      d.normals = MeshBuffer(turned)
      d.primitives = .triangles(corners)
      d.materials = .allFaces(UInt32(i))
      parts.append(d)
    }
    let entity = ModelEntity(mesh: try .generate(from: parts), materials: file.header.colors.map(look.gear))
    entity.name = file.header.colors.map(String.init).joined(separator: ",")
    return entity
  }

  private static func span(_ rod: Entity, _ a: SIMD3<Float>, _ b: SIMD3<Float>) {
    let length = simd_distance(a, b)
    rod.isEnabled = length > 1e-4
    guard rod.isEnabled else { return }
    rod.transform = Transform(scale: [rod.scale.x, length, rod.scale.z],
                              rotation: simd_quatf(from: [0, 1, 0], to: (b - a) / length), translation: (a + b) / 2)
  }

  // MARK: Look

  public var isDark: Bool {
    get { look.dark }
    set {
      guard newValue != look.dark else { return }
      look = StudioLook(dark: newValue)
      dress()
      guard let scene else { return }
      if let model = scene.body.entity.model, var material = model.materials.first as? ShaderGraphMaterial,
         case .textureResource(let fibre)? = material.getParameter(name: "Fibre") {
        try? look.dress(&material, fibre: fibre)
        scene.body.entity.model?.materials = [material]
      }
      for child in scene.root.children {
        if child.name == Self.contactName {
          child.removeFromParent()
        } else if let model = child as? ModelEntity, !child.name.isEmpty {
          model.model?.materials = child.name.split(separator: ",").compactMap { Int($0) }.map(look.gear)
        }
      }
      if let contact = try? look.contact(shadowSpots) {
        contact.name = Self.contactName
        scene.root.addChild(contact)
      }
      repaint(animated: false)
    }
  }

  private func dress() {
    view.environment.background = .color(look.canvas)
    backgroundColor = look.canvas
    for light in Array(lightRig.children) { light.removeFromParent() }
    for light in look.lights() { lightRig.addChild(light) }
    dotFloor?.removeFromParent()
    dotFloor = try? look.dots()
    if let dotFloor { world.addChild(dotFloor) }
    let look = look
    relighting?.cancel()
    relighting = Task { [weak self] in
      if Self.lightCache[look.dark] == nil {
        let light = try? await look.surroundings()
        if Task.isCancelled { return }
        Self.lightCache[look.dark] = light
      }
      guard let self, !Task.isCancelled else { return }
      self.view.environment.lighting.resource = Self.lightCache[look.dark]
      self.view.environment.lighting.intensityExponent = look.surroundingsExponent
    }
  }

  private func repaint(animated: Bool) {
    guard let scene else { return }
    let load = MuscleLoad(scene.skinner, shares: scene.lift.muscles.map(\.share), only: muscle)
    var goal = load.paint(dark: look.dark)
    if animated, painted.count == goal.count {
      // Fading in or out changes how much colour there is, never its tone.
      for i in goal.indices where goal[i].w < 0.02 { goal[i] = SIMD4(painted[i].x, painted[i].y, painted[i].z, goal[i].w) }
      let from = zip(painted, goal).map { a, b in a.w < 0.02 ? SIMD4(b.x, b.y, b.z, a.w) : a }
      fade = (from, goal, CACurrentMediaTime())
      updateClock()
    } else {
      fade = nil
      painted = goal
      scene.body.paint(goal)
    }
  }

  // MARK: Camera

  /// Flies to a set view. Reduce Motion cuts straight there.
  public func go(to angle: StageAngle) {
    picked = angle
    guard let scene else { return }
    orbit.fly(to: OrbitCamera.pose(angle, for: scene.lift.hero, liftID: scene.lift.id), at: CACurrentMediaTime(),
              animated: !UIAccessibility.isReduceMotionEnabled)
    placeCamera()
    updateClock()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    view.frame = bounds
    placeCamera()
  }

  private func placeCamera() {
    guard let scene, bounds.width > 0, bounds.height > 0 else { return }
    let box = scene.bounds, center = box.center
    let distance = orbit.distance(toFit: box.min, box.max, aspect: Float(bounds.width / bounds.height),
                                  verticalFieldOfView: Self.lens * .pi / 180)
    camera.look(at: center, from: center + orbit.direction * distance, relativeTo: nil)
    lightRig.position = center
    lightRig.orientation = simd_quatf(angle: orbit.pose.yaw, axis: [0, 1, 0])
  }

  // MARK: Clock

  private var rates: CAFrameRateRange {
    CAFrameRateRange(minimum: 30, maximum: Float(max(30, frameRate)), preferred: Float(max(30, frameRate)))
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    updateClock()
  }

  /// The clock only runs while something moves.
  private func updateClock() {
    let needed = window != nil && scene != nil && (isPlaying || orbit.isMoving || fade != nil || wantsPose)
    if !needed {
      clock?.invalidate()
      clock = nil
      lastTick = nil
    } else if clock == nil {
      // The link keeps its target alive, so it gets a weak one.
      let link = CADisplayLink(target: WeakTick(self), selector: #selector(WeakTick.tick))
      link.preferredFrameRateRange = rates
      link.add(to: .main, forMode: .common)
      clock = link
    }
  }

  fileprivate func tick(_ link: CADisplayLink) {
    guard let scene else { return }
    let started = CACurrentMediaTime(), now = link.timestamp
    if orbit.advance(to: now) { placeCamera() }
    if let fade {
      let t = Float(CubicBezier.sCurve((now - fade.start) / 0.32))
      painted = t >= 1 ? fade.to : zip(fade.from, fade.to).map { $0 + ($1 - $0) * t }
      scene.body.paint(painted)
      if t >= 1 { self.fade = nil }
    }
    if isPlaying {
      // After a stall the rep goes on from where it was.
      time += min(0.1, max(0, now - (lastTick ?? now))) * Double(scene.skinner.fps) * speed
      wantsPose = true
    }
    lastTick = now
    solve()
    meter.callback(at: now, every: 1 / Double(max(30, frameRate)), spent: CACurrentMediaTime() - started)
    updateClock()
  }

  /// Asks for the pose of this moment. A slow phone skips poses, it never queues them.
  private func solve() {
    guard wantsPose, !isSolving, let scene, let spare = scene.spare else { return }
    isSolving = true
    wantsPose = false
    self.scene?.spare = nil
    let solver = scene.solver, time = time
    Task { [weak self] in
      let frame = await solver.solve(time, into: spare)
      guard let self, self.scene?.solver === solver else { return }
      let started = CACurrentMediaTime()
      self.show(frame)
      self.scene?.spare = scene.shown
      self.scene?.shown = frame
      self.isSolving = false
      self.meter.pose(skin: frame.seconds, main: CACurrentMediaTime() - started)
    }
  }

  func show(_ frame: PoseFrame) {
    guard let scene else { return }
    scene.body.show(frame)
    if frame.hands.isEmpty {
      scene.props.first?.position = frame.bar
    } else {
      for (entity, hand) in zip(scene.props, frame.hands) {
        entity.position = hand.position
        entity.orientation = hand.turn
      }
    }
    for (entity, place) in zip(scene.machines, frame.machines) {
      entity.position = place.position
      entity.orientation = place.turn
    }
    for (i, rod) in scene.rods.enumerated() { Self.span(rod, frame.ends[2 * i], frame.ends[2 * i + 1]) }
  }

  /// Jumps to a moment of the rep, from 0 to 1.
  public func seek(to share: Double) {
    guard let scene else { return }
    time = min(max(share, 0), 1) * Double(scene.skinner.frames)
    wantsPose = true
    updateClock()
  }

  // MARK: Touch

  public func gestureRecognizer(_ a: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith b: UIGestureRecognizer) -> Bool {
    a.view === self && b.view === self
  }

  /// Stops a spinning lifter the moment a finger lands.
  @objc private func press(_ g: UILongPressGestureRecognizer) {
    switch g.state {
    case .began: orbit.grab()
    case .ended, .cancelled, .failed:
      if !isTurning { orbit.release() }
      updateClock()
    default: break
    }
  }
  private var isTurning = false

  @objc private func turn(_ g: UIPanGestureRecognizer) {
    let reach: CGFloat = 0.0085
    switch g.state {
    case .began, .changed:
      if g.state == .began {
        isTurning = true
        orbit.grab()
        onTurn?()
      }
      let d = g.translation(in: self)
      g.setTranslation(.zero, in: self)
      orbit.drag(yaw: Float(-d.x * reach), pitch: Float(d.y * reach))
      placeCamera()
    default:
      isTurning = false
      let v = g.velocity(in: self)
      orbit.release(velocity: UIAccessibility.isReduceMotionEnabled ? .zero : SIMD2(Float(-v.x * reach), Float(v.y * reach)))
      updateClock()
    }
  }

  @objc private func pinch(_ g: UIPinchGestureRecognizer) {
    switch g.state {
    case .began, .changed:
      orbit.grab()
      orbit.zoom(by: Float(g.scale))
      g.scale = 1
      placeCamera()
    default:
      orbit.release()
      updateClock()
    }
  }

  @objc private func tap(_ g: UITapGestureRecognizer) {
    guard let scene, let ray = view.ray(through: g.location(in: view)) else { return }
    let hit = scene.skinner.muscle(under: ray.origin, ray.direction, in: scene.shown)
    onMuscle?(hit == 0 || hit == muscle ? nil : hit)
  }
}

@available(iOS 18, *)
@MainActor
private final class WeakTick: NSObject {
  weak var view: LiftStageView?
  init(_ view: LiftStageView) { self.view = view }
  @objc func tick(_ link: CADisplayLink) {
    if let view { view.tick(link) } else { link.invalidate() }
  }
}

@available(iOS 18, *)
extension Skinner {
  /// The muscle a ray meets first, or 0. Only runs on a tap.
  func muscle(under origin: SIMD3<Float>, _ direction: SIMD3<Float>, in frame: PoseFrame) -> Int {
    var nearest = Float.infinity, result = 0
    for face in muscleOfTriangle.indices {
      let a = frame.points[Int(triangles[3 * face])]
      let ab = frame.points[Int(triangles[3 * face + 1])] - a, ac = frame.points[Int(triangles[3 * face + 2])] - a
      let p = simd_cross(direction, ac), det = simd_dot(ab, p)
      if abs(det) < 1e-10 { continue }
      let s = origin - a, u = simd_dot(s, p) / det
      if u < 0 || u > 1 { continue }
      let q = simd_cross(s, ab), v = simd_dot(direction, q) / det
      if v < 0 || u + v > 1 { continue }
      let distance = simd_dot(ac, q) / det
      if distance > 0, distance < nearest { (nearest, result) = (distance, Int(muscleOfTriangle[face])) }
    }
    return result
  }
}
