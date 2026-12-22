import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const swift = readFileSync("native/ios/App/App/MikeFoodVisionPlugin.swift", "utf8").replace(/\r\n/g, "\n");

function sectionBetween(startMarker: string, endMarker: string): string {
  const start = swift.indexOf(startMarker);
  expect(start, `missing start marker: ${startMarker}`).toBeGreaterThanOrEqual(0);
  const end = swift.indexOf(endMarker, start);
  expect(end, `missing end marker: ${endMarker}`).toBeGreaterThan(start);
  return swift.slice(start, end);
}

describe("MikeFoodVisionPlugin capturePackage native contract", () => {
  it("registers capturePackage alongside captureAndEstimate and guards single active call", () => {
    expect(swift).toContain('CAPPluginMethod(name: "captureAndEstimate", returnType: CAPPluginReturnPromise)');
    expect(swift).toContain('CAPPluginMethod(name: "capturePackage", returnType: CAPPluginReturnPromise)');

    const method = sectionBetween("@objc func capturePackage(_ call: CAPPluginCall)", "// MARK: - Private Presentation & Helpers");
    expect(method).toContain("!self.openingPicker, self.activeCall == nil");
    expect(method).toContain("self.ensureCameraPermission()");
    expect(method).toContain("UIImagePickerController.isSourceTypeAvailable(.camera)");
    expect(method).toContain('call.resolve([\n                    "status": "permission_denied"');
    expect(method).toContain('call.resolve([\n                    "status": "camera_unavailable"');
    expect(method).toContain('"status": "error"');
    expect(method).toContain('"status": "cancelled"');
  });

  it("declares all package capture statuses and clamps uploadMaxDimension to 512...1600 with preview 640", () => {
    const pluginSection = sectionBetween("@objc(MikeFoodVisionPlugin)", "// MARK: - Picker Coordinator");
    expect(pluginSection).toContain('Self.resolvePackageImages(images, status: "captured"');
    expect(pluginSection).toContain('Self.resolvePackageImages(images, status: "manual"');
    expect(pluginSection).toContain('call.resolve(["status": status, "photos": photos])');
    for (const status of ["cancelled", "permission_denied", "camera_unavailable", "error"]) {
      expect(pluginSection).toContain(`"status": "${status}"`);
    }
    expect(pluginSection).toContain('call.getInt("uploadMaxDimension") ?? 1600');
    expect(pluginSection).toContain("min(max(requested, 512), 1600)");
    expect(pluginSection).toContain('rawManualLabel.isEmpty ? "Type it in" : rawManualLabel');

    const encoder = sectionBetween("private enum MikePackagePhotoEncoder", "/// Library picks.");
    expect(encoder).toContain("static let previewMaxDimension: CGFloat = 640");
    expect(encoder).toContain("static let previewQuality: CGFloat = 0.7");
    expect(encoder).toContain("static let uploadQuality: CGFloat = 0.9");
    expect(encoder).toContain("min(max(uploadMaxDimension, 512), 1600)");
    expect(encoder).toContain("jpeg.count <= byteLimit");
    expect(encoder).toContain("isLabel ? 900_000 : 270_000");
    expect(encoder).toContain("UIGraphicsImageRenderer(size: target, format: format)");
    expect(encoder).toContain('"data:image/jpeg;base64,\\(jpeg.base64EncodedString())"');
    expect(encoder).toContain('"previewDataUrl": previewDataUrl');
    expect(encoder).toContain('"uploadDataUrl": uploadDataUrl');
    expect(pluginSection).toContain("Task.detached(priority: .userInitiated)");
  });

  it("never calls MikeAppleVisionAnalyzer.analyze or writes photos to disk in the package path", () => {
    const capturePackage = sectionBetween("@objc func capturePackage(_ call: CAPPluginCall)", "// MARK: - Private Presentation & Helpers");
    const packagePresentation = sectionBetween("private func presentPackageCamera(", "private func handlePickerOutcome(");
    const packageEncoder = sectionBetween("private enum MikePackagePhotoEncoder", "/// Library picks.");
    const packageStepHandler = sectionBetween("private func handlePackageShot(", "/// Where the frame sits");
    const packageFinish = sectionBetween("private func finishPackage(", "/// Warm white");

    for (const block of [capturePackage, packagePresentation, packageEncoder, packageStepHandler, packageFinish]) {
      expect(block).not.toContain("MikeAppleVisionAnalyzer.analyze");
      expect(block).not.toContain("FileManager");
      expect(block).not.toContain(".write(to:");
      expect(block).not.toContain("print(");
    }
  });

  it("defaults the two package steps and caps parsed steps at 1 to 3", () => {
    const stepDef = sectionBetween("private struct MikePackageCaptureStep", "private enum MikePackagePhotoEncoder");
    expect(stepDef).toContain('title: "Take picture of nutrition label"');
    expect(stepDef).toContain('hint: "Fill the frame with the nutrition facts"');
    expect(stepDef).toContain("shape: .label");
    expect(stepDef).toContain('title: "Now take a picture of the front of the package"');
    expect(stepDef).toContain('hint: "Show the name and brand"');
    expect(stepDef).toContain("shape: .package");
    expect(stepDef).toContain("Array(parsed.prefix(3))");
  });

  it("uses label and package frame geometry, expands package crops by 6% with full-photo fallback, and keeps manual control accessible", () => {
    const frameFn = sectionBetween("private func currentFrameRect(", "private func currentTopBarHeight(");
    expect(frameFn).toContain("width = previewW * 0.78");
    expect(frameFn).toContain("height = min(previewH * 0.86, width * 1.45)");
    expect(frameFn).toContain("width = previewW * 0.86");
    expect(frameFn).toContain("height = min(previewH * 0.86, width * 1.15)");

    expect(swift).toContain("MikePlateCrop.cropRect(image, toFraction: fraction, expandBy: 0.06) ?? image");
    const cropRect = sectionBetween("static func cropRect(", "// MARK: - On-Device Apple Vision Analyzer");
    expect(cropRect).toContain("expandBy: CGFloat = 0.06");
    expect(cropRect).toContain("max(0, fraction.minX - padX)");
    expect(cropRect).toContain("min(1, fraction.maxX + padX)");

    const manual = sectionBetween("private func configureManualButton()", "override func viewDidAppear");
    expect(manual).toContain('systemName: "keyboard"');
    expect(swift).toContain("manualButton.accessibilityLabel = manualLabel");
    expect(swift).toContain("let manualHeight = max(44, ceil(fitting.height))");
    expect(swift).toContain("manualButton.isEnabled = false");
    expect(swift).toContain("manualButton.isEnabled = true");
  });

  it("handles Reduce Motion, step animations, thumbnail spring, haptics, announcements, and real dismissals", () => {
    const stepHandler = sectionBetween("private func handlePackageShot(", "/// Where the frame sits");
    expect(stepHandler).toContain("shutter.alpha = 1");
    expect(stepHandler).toContain("shutter.isEnabled = captureDevice != nil");
    expect(stepHandler).toContain("UIAccessibility.post(notification: .announcement, argument: nextStep.title)");

    const transition = sectionBetween("private func transitionStepText(", "private func animateThumbnail(");
    expect(transition).toContain("let reduce = UIAccessibility.isReduceMotionEnabled");
    expect(transition).toContain("withDuration: 0.16");
    expect(transition).toContain("curveEaseIn");
    expect(transition).toContain("translationX: 0, y: -6");
    expect(transition).toContain("translationX: 0, y: 6");
    expect(transition).toContain("withDuration: 0.24");
    expect(transition).toContain("curveEaseOut");
    expect(transition).toContain("if reduce {");

    const thumbnail = sectionBetween("private func animateThumbnail(", "/// Where the frame sits");
    expect(thumbnail).toContain("if UIAccessibility.isReduceMotionEnabled");
    expect(thumbnail).toContain("withDuration: 0.42");
    expect(thumbnail).toContain("usingSpringWithDamping: 0.86");
    expect(thumbnail).toContain("layer.cornerRadius = 12");
    expect(thumbnail).toContain("layer.borderWidth = 1");

    expect(swift).toContain("let thumbSide: CGFloat = 52");
    expect(swift).toContain("UIImpactFeedbackGenerator(style: .light).impactOccurred()");
    expect(swift).toContain("if isBeingDismissed && !finished");
    expect(swift).toContain("presentingViewController != nil && !isBeingDismissed");
  });

  it("builds corner brackets per corner for rectangles instead of rotating one bracket around the centre", () => {
    const guideSection = sectionBetween("private final class MikePlateGuideView", "/// Cuts the framed square");
    expect(guideSection).toContain("private static func makeCornerBrackets(for rect: CGRect) -> [UIBezierPath]");
    expect(guideSection).toContain("let topLeft = UIBezierPath()");
    expect(guideSection).toContain("let topRight = UIBezierPath()");
    expect(guideSection).toContain("let bottomRight = UIBezierPath()");
    expect(guideSection).toContain("let bottomLeft = UIBezierPath()");
    expect(guideSection).not.toContain(".rotated(by: .pi / 2)");
    expect(guideSection).toContain("let radius = min(15, rect.width / 2, rect.height / 2)");
    expect(guideSection).toContain("let arm = min(36, max(24, rect.width * 0.1))");
    expect(guideSection).toContain("stroke.lineCap = .round");
    expect(guideSection).toContain("let duration: CFTimeInterval = 0.28");
    expect(guideSection).toContain("if UIAccessibility.isReduceMotionEnabled");
  });

  it("preserves captureAndEstimate with a square four-corner crop and frozen preview until Vision returns", () => {
    const platePresenter = sectionBetween("private func presentCameraPicker(", "private func presentLibraryPicker(");
    expect(platePresenter).toContain("MikePlateCameraViewController {");
    expect(platePresenter).toContain('handlePickerOutcome(outcome, source: "camera", camera: camera)');
    expect(swift).toContain("Center your food inside the four corners.");
    expect(swift).toContain("let side = previewW * Self.frameFraction");
    expect(swift).toContain("if !isPackageMode {\n            still.image = image");
    expect(swift).toContain("if case .picked = outcome {");
    expect(swift).toContain("camera?.dismiss(animated: true)");
    expect(swift).not.toContain("zoomButton");
    expect(swift).toContain("MikePlateCrop.crop(image, toFraction: fraction)");
    expect(swift).toContain("MikeAppleVisionAnalyzer.analyze(");
  });
});
