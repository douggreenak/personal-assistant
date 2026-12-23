import XCTest

/// Drives the real app against the throw-away server that ios/uitest.sh starts.
final class RemoteTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let server = env["SERVER"] else { throw XCTSkip("Run these with ios/uitest.sh") }
        app = XCUIApplication()
        app.launchArguments = ["-serverURL", server]
        app.launchEnvironment["UITEST_TOKEN"] = String(repeating: "t", count: 32)
        app.launch()
    }

    override func tearDown() { if (testRun?.failureCount ?? 0) > 0 { shot("fail-" + name.filter(\.isLetter)) } }

    // MARK: helpers
    private func gone(_ s: String, _ why: String = "", line: UInt = #line) { XCTAssert(text(s).waitForNonExistence(timeout: 8), "Still on screen: \(s). \(why)", line: line) }
    private func box(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }
    private func shot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
    }
    private func text(_ s: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", s)).firstMatch }
    @discardableResult private func see(_ s: String, _ t: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let e = text(s); if !e.waitForExistence(timeout: t) { XCTFail("Not on screen: \(s)", file: file, line: line) }; return e
    }
    private func tab(_ s: String) { let b = app.tabBars.buttons[s].firstMatch; XCTAssert(b.waitForExistence(timeout: 12)); b.tap() }
    private func more(_ s: String) { tab("More"); let b = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", s)).firstMatch; XCTAssert(b.waitForExistence(timeout: 8)); b.tap() }
    private func scroll(to s: String, _ n: Int = 8) -> XCUIElement { let e = text(s); for _ in 0..<n where !(e.exists && e.isHittable) { app.swipeUp() }; return e }

    // MARK: tests
    func testHome() {
        tab("Home"); see("Items: "); see("waiting for you"); shot("home")
        _ = scroll(to: "Recent activity"); shot("home-2")
        for _ in 0..<5 { app.swipeDown() }
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Tasks: '")).firstMatch.tap()
        see("Water the plants"); gone("Projector is dim", "The Tasks tile should leave tickets out"); shot("items-tasks")
    }

    func testItemsFilterAndQuickAdd() {
        tab("Items"); see("Projector is dim"); shot("items")
        app.buttons["Overdue"].firstMatch.tap(); gone("Projector is dim"); see("Renew the domain")
        app.buttons["Any time"].firstMatch.tap()
        let f = app.textFields["Quick add a task"]; f.tap(); f.typeText("Buy filters\n"); see("Buy filters")
    }

    func testItemKeepsUnsavedEdits() {
        tab("Items"); see("Projector is dim").tap(); see("Stage"); shot("item")
        let title = app.descendants(matching: .any).matching(NSPredicate(format: "value == 'Projector is dim'")).firstMatch
        XCTAssert(title.waitForExistence(timeout: 8)); title.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap(); title.typeText(" again"); see("Unsaved changes")
        let c = box("comment")
        see("Stage").swipeUp()
        for _ in 0..<14 where !(c.exists && c.isHittable) { app.swipeUp() }
        c.tap(); c.typeText("Second lamp"); app.buttons["Post"].tap(); see("Second lamp"); see("Unsaved changes"); shot("item-dirty")
        app.buttons["Back"].firstMatch.tap(); see("Leave without saving?"); shot("item-leave")
        app.buttons["Save and leave"].firstMatch.tap(); see("dim again")
    }

    // Named to run last: it uses up the approvals that Home shows.
    func testZApprovals() {
        more("Approvals"); see("Pay the hosting bill"); see("The message that caused this"); shot("approvals")
        app.buttons["Approve all"].firstMatch.tap(); see("Approve all 2?"); shot("approve-all")
        app.buttons.matching(identifier: "Approve all").allElementsBoundByIndex.last!.tap()
        app.alerts.buttons["OK"].firstMatch.tap(); see("Nothing needs your OK")
    }

    func testInboxAndWorkflows() {
        more("Inbox"); see("Lunch on Friday?"); see("skipped"); shot("inbox")
        see("Lunch on Friday?").tap(); see("Process again"); shot("message")
        app.navigationBars.buttons.firstMatch.tap(); app.navigationBars.buttons.firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Workflows'")).firstMatch.tap(); see("default for tickets"); shot("workflows")
        app.buttons["New workflow"].tap(); let n = app.textFields["Name"]; XCTAssert(n.waitForExistence(timeout: 5)); n.tap(); n.typeText("Repairs"); shot("workflow-new")
        app.buttons["Save"].tap(); see("Repairs")
    }

    func testConnectors() {
        more("Connectors"); see("Weather"); shot("connectors"); see("Weather").tap(); see("What it can do"); shot("connector")
        app.navigationBars.buttons.firstMatch.tap(); scroll(to: "Speech-to-text").tap(); see("Guided setup").tap(); see("What to paste"); shot("connector-setup")
    }

    func testSystemAndSettings() {
        more("System"); see("Version"); shot("system"); scroll(to: "Restart assistant").tap(); see("Restart the assistant?"); shot("restart")
        app.terminate(); app.launch()
        more("Settings"); see("Appearance"); shot("settings"); see("Assistant settings").tap(); see("Quiet hours"); shot("server-settings")
        app.navigationBars.buttons.firstMatch.tap(); see("Backups").tap(); see("Save one on the server now").tap(); see("manual"); shot("backups")
    }

    func testSearch() {
        tab("Search"); let f = app.searchFields.firstMatch; XCTAssert(f.waitForExistence(timeout: 8)); f.tap(); f.typeText("plants")
        see("Water the plants"); shot("search"); see("Water the plants").tap(); see("Progress")
    }

    func testCodeSession() {
        see("billing-api"); shot("code"); see("Fix flaky invoice").tap()
        see("Root cause", 20); see("Fix flaky invoice"); shot("session-replies"); XCTAssertFalse(text("Thinking").exists, "replies only hides thinking")
        app.buttons["Session actions"].firstMatch.tap(); see("Show all activity").tap()
        let edit = text("totals.py, +"); for _ in 0..<8 where !(edit.exists && edit.isHittable) { app.swipeDown() }; shot("session-all")
        if edit.exists { edit.tap(); see("@@ line"); shot("session-diff") } else { XCTFail("no edit card with a diff count") }
        let b = box("message")
        b.tap(); b.typeText("/cle"); see("/clear").tap(); XCTAssertEqual(b.value as? String, "/clear "); shot("session-slash")
    }

    func testSessionDetailsUsageAndServer() {
        see("Fix flaky invoice").tap(); see("Root cause", 20)
        let ring = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Context '")).firstMatch
        XCTAssert(ring.waitForExistence(timeout: 15), "no context meter"); ring.tap(); see("Estimated cost"); app.swipeUp(); XCTAssert(scroll(to: "Files changed").exists); shot("session-details")
        app.buttons["Done"].firstMatch.tap(); app.terminate(); app.launch()
        app.buttons["Usage"].firstMatch.tap(); see("Estimated spend", 20); shot("usage"); app.buttons["Done"].firstMatch.tap()
        app.buttons["Server"].firstMatch.tap(); see("Resources"); shot("server")
    }
}
