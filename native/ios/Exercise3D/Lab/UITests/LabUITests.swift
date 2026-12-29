import XCTest

@MainActor
final class LabUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  func testOpensALiftAndUsesEveryControl() {
    let app = XCUIApplication()
    app.launch()
    app.staticTexts["Barbell deadlift"].tap()
    let stage = app.descendants(matching: .any)["Barbell deadlift, 3D demonstration"].firstMatch
    XCTAssertTrue(stage.waitForExistence(timeout: 20))
    for view in ["Front", "Side", "Back", "Best"] {
      app.buttons[view].tap()
      XCTAssertTrue(app.buttons[view].isSelected)
    }
    app.buttons["Glutes"].tap()
    XCTAssertTrue(app.buttons["Glutes"].isSelected)
    app.buttons["Glutes"].tap()
    XCTAssertFalse(app.buttons["Glutes"].isSelected)
    app.buttons["Pause"].tap()
    XCTAssertTrue(app.buttons["Play"].waitForExistence(timeout: 3))
    app.buttons["Full speed"].tap()
    XCTAssertTrue(app.buttons["Half speed"].waitForExistence(timeout: 3))
    app.buttons["Male"].tap()
    XCTAssertTrue(app.buttons["Female"].waitForExistence(timeout: 3))
    // Turning by hand leaves every set view.
    stage.swipeLeft()
    for view in ["Front", "Side", "Back", "Best"] { XCTAssertFalse(app.buttons[view].isSelected) }
    stage.pinch(withScale: 1.6, velocity: 1)
    XCTAssertTrue(stage.exists)
  }

  func testShowsBothLicences() {
    let app = XCUIApplication()
    app.launch()
    app.buttons["Licences"].tap()
    let text = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'devteamdrew' AND label CONTAINS 'Mustafa Cihat Ayka'"))
    XCTAssertTrue(text.firstMatch.waitForExistence(timeout: 5))
  }
}
