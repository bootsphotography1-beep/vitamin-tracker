// swift-tools-version: 6.0
import PackageDescription

// Mike still runs on iOS 15, so the package has to build for it. Everything in it
// needs iOS 18 and says so with @available. Run the tests with
// IPHONEOS_DEPLOYMENT_TARGET=18.0.
let package = Package(
  name: "MikeExercise3D",
  platforms: [.iOS(.v15)],
  products: [.library(name: "MikeExercise3D", targets: ["MikeExercise3D"])],
  targets: [
    .target(name: "MikeExercise3D", resources: [.copy("Lifts3D"), .copy("Materials")]),
    .testTarget(name: "MikeExercise3DTests", dependencies: ["MikeExercise3D"], resources: [.copy("golden-poses.json")]),
  ],
  swiftLanguageModes: [.v6]
)
