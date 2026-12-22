import Foundation

// Entry point for the plain-Swift heart-rate tests (built by run.sh).
let vectorsPath = CommandLine.arguments.count > 1
    ? CommandLine.arguments[1]
    : "tests/fixtures/heart-rate-vectors.json"

var failures = runDetectorVectors(path: vectorsPath)
failures += runRecorderTests()
failures += runWristRepTests()
failures += runWearableMatcherTests()

if failures == 0 {
    print("Heart-rate tests passed.")
    exit(EXIT_SUCCESS)
} else {
    print("\(failures) heart-rate check(s) failed.")
    exit(EXIT_FAILURE)
}
