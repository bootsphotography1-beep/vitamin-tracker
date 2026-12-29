import RealityKit
import UIKit

/// Mike's studio: a flat page, a satin body, a dotted floor and soft boxes
/// that stay with the camera, so every angle is lit like the first.
@available(iOS 18, *)
@MainActor
struct StudioLook {
  let dark: Bool

  private func pick<T>(_ dark: T, _ light: T) -> T { self.dark ? dark : light }

  /// The same flat canvas as the app, so the stage has no visible edge.
  static func canvas(dark: Bool) -> UIColor { UIColor(rgb: dark ? 0x100F0E : 0xFBFBFA) }
  var canvas: UIColor { Self.canvas(dark: dark) }

  // MARK: Body

  /// Loads the body shader. It is a text material graph, so the package needs no Metal compiler.
  static func bodyMaterial() async throws -> ShaderGraphMaterial {
    guard let url = Bundle.module.url(forResource: "Materials/MikeBody", withExtension: "usda") else {
      throw LiftError.missing("MikeBody.usda")
    }
    return try await ShaderGraphMaterial(named: "/Root/MikeBody", from: Data(contentsOf: url))
  }

  func dress(_ material: inout ShaderGraphMaterial, fibre: TextureResource) throws {
    func color(_ name: String, _ rgb: UInt32) throws {
      try material.setParameter(name: name, value: .color(UIColor(rgb: rgb).cgColor))
    }
    // The skin folds over itself at the fingers and ankles.
    material.faceCulling = .none
    try material.setParameter(name: "Fibre", value: .textureResource(fibre))
    try color("BodyTint", pick(0xC2B6A6, 0xA79F95))
    try color("RimTint", pick(0xFFF3E2, 0xFFFFFF))
    try material.setParameter(name: "RimStrength", value: .float(pick(0.30, 0.10)))
    try material.setParameter(name: "MuscleGlow", value: .float(pick(0.16, 0.05)))
    try material.setParameter(name: "FibreDepth", value: .float(pick(0.85, 0.80)))
    try material.setParameter(name: "BodyRoughness", value: .float(pick(0.52, 0.56)))
  }

  // MARK: Equipment

  /// Sorts the source colours into a few real materials.
  func gear(_ rgb: Int) -> PhysicallyBasedMaterial {
    var m = PhysicallyBasedMaterial()
    func set(_ tint: UInt32, metal: Float, rough: Float) {
      m.baseColor = .init(tint: UIColor(rgb: tint))
      m.metallic = .init(floatLiteral: metal)
      m.roughness = .init(floatLiteral: rough)
    }
    switch rgb {
    case 0xD4DCDE, 0xBAC1C2, 0xC9D0D4: set(pick(0xD9D3CA, 0xC4C0BA), metal: 1, rough: 0.30) // steel
    case 0xB4BBBF, 0xE9E9E4: set(pick(0x5A554E, 0x6D6862), metal: 0.15, rough: 0.50) // painted frame
    case 0x2B2F36: set(pick(0x413B35, 0x3A3632), metal: 0, rough: 0.55) // pads
    default: set(pick(0x4A443E, 0x2F2C29), metal: 0, rough: 0.58) // rubber and cables
    }
    m.faceCulling = .none
    return m
  }

  // MARK: Floor

  /// Mike's dot matrix, laid on the floor and fading out before it ends.
  func dots() throws -> ModelEntity {
    let size: CGFloat = 1536, metres: CGFloat = 4.2, step: CGFloat = 0.14, radius: CGFloat = 0.0095
    let ink = UIColor(rgb: pick(0xECE8E2, 0x100F0E))
    let image = Self.draw(size, size) { context in
      let scale = size / metres, count = Int(metres / step / 2)
      for column in -count...count {
        for row in -count...count {
          let x = CGFloat(column) * step, z = CGFloat(row) * step
          let far = min(1, hypot(x, z) / (metres * 0.47))
          let fade = pow(1 - far, 1.8) * pick(0.50, 0.42)
          guard fade > 0.01 else { continue }
          context.setFillColor(ink.withAlphaComponent(fade).cgColor)
          context.fillEllipse(in: CGRect(x: (x + metres / 2 - radius) * scale, y: (z + metres / 2 - radius) * scale,
                                         width: 2 * radius * scale, height: 2 * radius * scale))
        }
      }
    }
    return try floor(image, metres: Float(metres), height: 0)
  }

  /// Soft contact where feet and equipment stand.
  func contact(_ spots: [[Float]]) throws -> ModelEntity {
    let size: CGFloat = 512, metres: CGFloat = 3.2, scale = size / metres
    let image = Self.draw(size, size) { context in
      for spot in spots where spot.count == 4 {
        let center = CGPoint(x: (CGFloat(spot[0]) + metres / 2) * scale, y: (CGFloat(spot[1]) + metres / 2) * scale)
        let alpha = CGFloat(spot[3]) * pick(1.5, 0.8)
        let colors = [0, 0.35, 0.7, 1].map { t in
          UIColor(rgb: pick(0x000000, 0x1C1712)).withAlphaComponent(alpha * pow(1 - t, 2)).cgColor
        }
        guard let fade = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray,
                                    locations: [0, 0.35, 0.7, 1]) else { continue }
        context.drawRadialGradient(fade, startCenter: center, startRadius: 0, endCenter: center,
                                   endRadius: CGFloat(spot[2]) * 1.35 * scale, options: [])
      }
    }
    return try floor(image, metres: Float(metres), height: 0.002)
  }

  private func floor(_ image: CGImage, metres: Float, height: Float) throws -> ModelEntity {
    let texture = try TextureResource(image: image, options: .init(semantic: .color, mipmapsMode: .allocateAndGenerateAll))
    let sampler = MTLSamplerDescriptor()
    sampler.minFilter = .linear
    sampler.magFilter = .linear
    sampler.mipFilter = .linear
    // The floor is seen almost edge on. Without this the dots smear to grey.
    sampler.maxAnisotropy = 16
    var material = UnlitMaterial(applyPostProcessToneMap: false)
    material.color = .init(tint: .white, texture: .init(texture, sampler: .init(sampler)))
    material.blending = .transparent(opacity: .init(floatLiteral: 1))
    let entity = ModelEntity(mesh: .generatePlane(width: metres, depth: metres), materials: [material])
    entity.position.y = height
    return entity
  }

  // MARK: Light

  /// The soft boxes, painted once as a small panorama that the satin can reflect.
  func surroundings() async throws -> EnvironmentResource {
    let image = Self.draw(512, 256, opaque: true) { context in
      func grey(_ v: CGFloat, warm: CGFloat = 0) -> UIColor {
        UIColor(red: v, green: v * (1 - 0.05 * warm), blue: v * (1 - 0.13 * warm), alpha: 1)
      }
      let room = [grey(pick(0.30, 0.86)), grey(pick(0.10, 0.62)), grey(pick(0.04, 0.50))].map(\.cgColor)
      if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: room as CFArray, locations: [0, 0.55, 1]) {
        context.drawLinearGradient(g, start: .zero, end: CGPoint(x: 0, y: 256), options: [])
      }
      func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: UIColor) {
        context.saveGState()
        context.setShadow(offset: .zero, blur: 14, color: color.cgColor)
        context.setFillColor(color.cgColor)
        for wrap in [-512, 0, 512] as [CGFloat] {
          context.addPath(CGPath(roundedRect: CGRect(x: x - w / 2 + wrap, y: y - h / 2, width: w, height: h),
                                 cornerWidth: 6, cornerHeight: 6, transform: nil))
        }
        context.fillPath()
        context.restoreGState()
      }
      box(256, 34, 230, 34, grey(1, warm: 0.6)) // overhead
      box(96, 118, 26, 120, grey(pick(0.95, 1), warm: 1)) // tall strip, one side
      box(420, 118, 26, 120, grey(pick(0.80, 1))) // tall strip, other side
      box(0, 104, 40, 96, grey(pick(0.70, 0.95), warm: 0.4)) // behind
    }
    return try await EnvironmentResource(equirectangular: image)
  }
  var surroundingsExponent: Float { pick(0.1, 0.35) }

  /// Key, fill and edge. The rig turns with the camera.
  func lights() -> [DirectionalLight] {
    let rig: [(Float, SIMD3<Float>, UInt32)] = [
      (pick(2300, 1900), SIMD3(-2.4, 3.6, 3.0), 0xFFF8EE),
      (pick(420, 700), SIMD3(3.0, 1.2, 2.4), 0xFFFFFF),
      (pick(2100, 900), SIMD3(1.8, 2.6, -3.4), 0xFFF1DE),
    ]
    return rig.enumerated().map { i, spec in
      let light = DirectionalLight()
      light.light.intensity = spec.0
      light.light.color = UIColor(rgb: spec.2)
      light.look(at: .zero, from: spec.1, relativeTo: nil)
      if i == 0 {
        light.shadow = DirectionalLightComponent.Shadow(
          shadowProjection: .fixed(zNear: 0.1, zFar: 9, orthographicScale: 1.7), depthBias: 2)
      }
      return light
    }
  }

  static func draw(_ width: CGFloat, _ height: CGFloat, opaque: Bool = false, _ body: (CGContext) -> Void) -> CGImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = opaque
    format.preferredRange = .standard
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
    return renderer.image { body($0.cgContext) }.cgImage!
  }
}

@available(iOS 18, *)
extension UIColor {
  convenience init(rgb: UInt32) {
    self.init(red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
              blue: CGFloat(rgb & 255) / 255, alpha: 1)
  }
}
