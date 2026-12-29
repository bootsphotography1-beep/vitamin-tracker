import CryptoKit
import Foundation
import simd

@available(iOS 18, *)
public enum LiftError: Error, Equatable {
  case damaged(String)
  case missing(String)
}

/// One "MK3D" container: magic, payload offset, JSON header, arrays.
/// `Tools/pack.mjs` writes them.
@available(iOS 18, *)
struct LiftFile<Header: Decodable & Sendable>: Sendable {
  let header: Header
  private let layout: [String: [Int]]
  private let payload: Data
  private let name: String

  private struct Layout: Decodable { let layout: [String: [Int]] }

  init(_ data: Data, name: String) throws {
    guard data.count >= 16, data.prefix(4) == Data("MK3D".utf8) else { throw LiftError.damaged(name) }
    let start = Int(data.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self)) })
    guard start >= 16, start.isMultiple(of: 16), start < data.count else { throw LiftError.damaged(name) }
    let json = data.subdata(in: 8..<start)
    header = try JSONDecoder().decode(Header.self, from: json)
    layout = try JSONDecoder().decode(Layout.self, from: json).layout
    payload = data.subdata(in: start..<data.count)
    self.name = name
    let size = payload.count
    guard layout.values.allSatisfy({ $0.count == 2 && $0[0] >= 0 && $0[1] >= 0 && $0[0] <= size - $0[1] })
    else { throw LiftError.damaged(name) }
  }

  init(contentsOf url: URL) throws {
    guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else {
      throw LiftError.missing(url.lastPathComponent)
    }
    try self.init(data, name: url.lastPathComponent)
  }

  var hash: String { SHA256.hash(data: payload).map { String(format: "%02x", $0) }.joined() }

  func has(_ key: String) -> Bool { layout[key] != nil }

  /// Copies a section into an aligned array. `T` has to be a plain number or SIMD type.
  func array<T: BitwiseCopyable>(_ key: String, of _: T.Type = T.self) throws -> [T] {
    guard let span = layout[key], span[1].isMultiple(of: MemoryLayout<T>.stride) else {
      throw LiftError.damaged("\(name) \(key)")
    }
    let count = span[1] / MemoryLayout<T>.stride
    return [T](unsafeUninitializedCapacity: count) { buffer, initialized in
      payload.copyBytes(to: UnsafeMutableRawBufferPointer(buffer), from: span[0]..<(span[0] + span[1]))
      initialized = count
    }
  }

  /// Three packed floats per point.
  func points(_ key: String) throws -> [SIMD3<Float>] {
    let v = try array(key, of: Float.self)
    guard v.count.isMultiple(of: 3) else { throw LiftError.damaged("\(name) \(key)") }
    return stride(from: 0, to: v.count, by: 3).map { SIMD3(v[$0], v[$0 + 1], v[$0 + 2]) }
  }
}

@available(iOS 18, *)
struct ClipHeader: Decodable, Sendable {
  struct Piece: Decodable, Sendable {
    let name: String
    /// Position and turn: x, y, z, then a quaternion.
    let place: [Float]
  }
  let rig, rigHash: String
  let fps: Int
  /// Indices per group: the resting body, then one group per muscle.
  let groups: [Int]
  let prop: String?
  let propJoints: [String]?
  let stationary: String?
  let pieces: [Piece]
  let rigid: [String]
  /// Shape, width, depth and colour. Six more numbers fix both ends in place.
  let parts: [[Float]]
  let bounds: [SIMD3<Float>]
  /// x, z, radius, opacity.
  let shadows: [[Float]]

  var gear: Set<String> { Set([prop, stationary].compactMap { $0 } + pieces.map(\.name) + rigid) }
}

@available(iOS 18, *)
struct RigHeader: Decodable, Sendable { let joints: [String] }

@available(iOS 18, *)
struct GearHeader: Decodable, Sendable { let groups, colors: [Int] }
