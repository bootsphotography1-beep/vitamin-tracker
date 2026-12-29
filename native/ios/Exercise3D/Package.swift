// swift-tools-version: 6.0
import PackageDescription

// A prototype. The Mike app does not depend on this package, so nothing here
// ships until it is added to App.xcodeproj on purpose.
let package = Package(
  name: "MikeExercise3D",
  platforms: [.iOS(.v18)],
  products: [.library(name: "MikeExercise3D", targets: ["MikeExercise3D"])],
  targets: [
    .target(name: "MikeExercise3D", resources: [.copy("Lifts3D"), .copy("Materials")]),
    .testTarget(name: "MikeExercise3DTests", dependencies: ["MikeExercise3D"], resources: [.copy("golden-poses.json")]),
  ],
  swiftLanguageModes: [.v6]
)
