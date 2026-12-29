import SwiftUI
import simd

/// Mike's muscle colours, the same yellow, lime and green as the muscle map.
/// The harder a muscle works, the greener it is.
@available(iOS 18, *)
public enum MuscleTone {
  enum Role { case main, helpsALot, helpsALittle }
  static func role(_ share: Float) -> Role {
    share >= 0.85 ? .main : share >= 0.55 ? .helpsALot : .helpsALittle
  }

  public static func color(_ share: Float, dark: Bool) -> Color {
    let c = sRGB(share, dark: dark)
    return Color(red: Double(c.x), green: Double(c.y), blue: Double(c.z))
  }

  private static func sRGB(_ share: Float, dark: Bool) -> SIMD3<Float> {
    // The light theme needs deeper tones to stand out on a pale page.
    let stops: [(Float, UInt32)] = dark
      ? [(0.35, 0xE9CD4C), (0.65, 0xA8E27C), (1, 0x3FCA72)]
      : [(0.35, 0xE0B21E), (0.65, 0x7CC748), (1, 0x14864A)]
    guard let after = stops.firstIndex(where: { share <= $0.0 }) else { return SIMD3(rgb: stops[2].1) }
    guard after > 0 else { return SIMD3(rgb: stops[0].1) }
    let (a, b) = (stops[after - 1], stops[after])
    return simd_mix(SIMD3(rgb: a.1), SIMD3(rgb: b.1), SIMD3(repeating: (share - a.0) / (b.0 - a.0)))
  }

  static func linear(_ share: Float, dark: Bool) -> SIMD3<Float> { sRGB(share, dark: dark).linearized }
}

@available(iOS 18, *)
extension SIMD3<Float> {
  init(rgb: UInt32) {
    self.init(Float(rgb >> 16 & 255) / 255, Float(rgb >> 8 & 255) / 255, Float(rgb & 255) / 255)
  }
  var linearized: Self {
    func f(_ c: Float) -> Float { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
    return Self(f(x), f(y), f(z))
  }
}

/// How strongly each point of the skin is lit up, and in which tone.
@available(iOS 18, *)
struct MuscleLoad: Sendable {
  /// Coverage from 0 to 1 and the share it stands for, per seamless vertex.
  let coverage, share: [Float]

  /// `only` keeps one muscle, counted from 1. Nil shows them all.
  init(_ skinner: Skinner, shares: [Float], only: Int? = nil) {
    let triangles = skinner.triangles, count = skinner.pointCount
    var cover = [Float](repeating: 0, count: count), tone = cover, degree = cover
    for (face, muscle) in skinner.muscleOfTriangle.enumerated() {
      let m = Int(muscle)
      let lit = m > 0 && m <= shares.count && (only == nil || only == m)
      for corner in 3 * face..<3 * face + 3 {
        let v = Int(triangles[corner])
        degree[v] += 1
        if lit {
          cover[v] += 1
          tone[v] += shares[m - 1]
        }
      }
    }
    for v in 0..<count where degree[v] > 0 {
      cover[v] /= degree[v]
      tone[v] /= degree[v]
    }
    // Spread along the skin only, so a wrist near the chest cannot tint it.
    var nextCover = [Float](repeating: 0, count: count), nextTone = nextCover
    for _ in 0..<4 {
      for i in stride(from: 0, to: triangles.count, by: 3) {
        let a = Int(triangles[i]), b = Int(triangles[i + 1]), c = Int(triangles[i + 2])
        let x = (cover[a] + cover[b] + cover[c]) / 3, y = (tone[a] + tone[b] + tone[c]) / 3
        nextCover[a] += x; nextCover[b] += x; nextCover[c] += x
        nextTone[a] += y; nextTone[b] += y; nextTone[c] += y
      }
      for v in 0..<count {
        let d = max(1, degree[v])
        cover[v] = nextCover[v] / d
        tone[v] = nextTone[v] / d
        nextCover[v] = 0
        nextTone[v] = 0
      }
    }
    coverage = cover
    share = zip(cover, tone).map { $0 > 1e-4 ? $1 / $0 : 0 }
  }

  /// Linear colour with the coverage in the last lane.
  func paint(dark: Bool) -> [SIMD4<Float>] {
    // Shares repeat a lot, so look the colours up in a small table.
    let table = (0...64).map { MuscleTone.linear(Float($0) / 64, dark: dark) }
    return zip(coverage, share).map { cover, share in
      SIMD4(table[min(64, max(0, Int(share * 64 + 0.5)))], cover)
    }
  }
}
