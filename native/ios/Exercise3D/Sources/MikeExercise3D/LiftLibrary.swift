import Foundation

@available(iOS 18, *)
public enum LiftBody: String, CaseIterable, Sendable, Identifiable {
  case male, female
  public var id: Self { self }
}

/// One entry of `catalog.json`.
@available(iOS 18, *)
public struct Lift: Decodable, Identifiable, Hashable, Sendable {
  public struct Muscle: Decodable, Hashable, Sendable {
    public let name: String
    /// How hard it works. The hardest working muscle has 1.
    public let share: Float
  }
  /// The opening camera, in degrees. 0 faces the chest, 180 the back.
  public struct Hero: Decodable, Hashable, Sendable {
    public let yaw, pitch: Float
  }
  public let id, name: String
  public let frames: Int
  public let hero: Hero
  public let muscles: [Muscle]
}

/// A folder of packed lifts: the one in this package, or later a downloaded pack.
@available(iOS 18, *)
public struct LiftLibrary: Sendable {
  public let folder: URL
  public init(folder: URL) { self.folder = folder }

  public static let bundled = LiftLibrary(folder: Bundle.module.resourceURL!.appending(path: "Lifts3D"))

  public func lifts() throws -> [Lift] {
    try JSONDecoder().decode([Lift].self, from: Data(contentsOf: folder.appending(path: "catalog.json")))
  }

  /// The licences that have to ship with the files.
  public func notices() throws -> String {
    try String(contentsOf: folder.appending(path: "THIRD-PARTY-NOTICES.txt"), encoding: .utf8)
  }

  func fibre(_ body: LiftBody) -> URL { folder.appending(path: "skins/\(body.rawValue).jpg") }

  struct Assets: Sendable {
    let clip: LiftFile<ClipHeader>
    let rig: LiftFile<RigHeader>
    let gear: [String: LiftFile<GearHeader>]
  }

  func assets(_ lift: Lift.ID, _ body: LiftBody) throws -> Assets {
    let clip = try LiftFile<ClipHeader>(contentsOf: folder.appending(path: "clips/\(lift)-\(body.rawValue).bin"))
    let h = clip.header
    guard (h.gear.union([h.rig])).allSatisfy({ !$0.isEmpty && !$0.contains("/") && !$0.contains("..") }) else {
      throw LiftError.damaged(lift)
    }
    let rig = try LiftFile<RigHeader>(contentsOf: folder.appending(path: "rigs/\(h.rig).bin"))
    guard rig.hash == h.rigHash else { throw LiftError.damaged(h.rig) }
    var gear = [String: LiftFile<GearHeader>]()
    for name in h.gear { gear[name] = try LiftFile(contentsOf: folder.appending(path: "gear/\(name).bin")) }
    return Assets(clip: clip, rig: rig, gear: gear)
  }
}
