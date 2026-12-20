import Capacitor
import Foundation
import os

/// Mike — native crash marker for the next launch.
///
/// An uncaught Objective-C exception (a native crash the web layer never sees)
/// is written to one small JSON file in Application Support just before the
/// process dies. On the next launch `src/lib/crashReporting.ts` reads it through
/// `MikeDiagnostics.consumePendingCrash()`, scrubs it like any other crash and
/// reports it as `fatal`. Only the exception name, its reason (scrubbed again
/// in JS) and the top stack symbols are kept: no user data, no health data.
///
/// Signals (SIGSEGV, SIGABRT…) are deliberately not trapped: very little is
/// async-signal-safe, and a half-written marker is worse than none.
enum MikeCrashMarker {
    private static var previousHandler: (@convention(c) (NSException) -> Void)?
    private static let maxSymbols = 12

    static var markerURL: URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return base.appendingPathComponent("mike-diagnostics", isDirectory: true)
            .appendingPathComponent("pending-crash.json", isDirectory: false)
    }

    static func install() {
        previousHandler = NSGetUncaughtExceptionHandler()
        NSSetUncaughtExceptionHandler { exception in
            MikeCrashMarker.write(exception)
            MikeCrashMarker.previousHandler?(exception)
        }
    }

    private static func write(_ exception: NSException) {
        guard let url = markerURL else { return }
        let info = Bundle.main.infoDictionary ?? [:]
        let record: [String: Any] = [
            "name": exception.name.rawValue,
            "reason": String((exception.reason ?? "").prefix(300)),
            "symbols": exception.callStackSymbols.prefix(maxSymbols).map { String($0.prefix(200)) },
            "at": Date().timeIntervalSince1970 * 1000,
            "appVersion": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
        ]
        guard JSONSerialization.isValidJSONObject(record),
              let data = try? JSONSerialization.data(withJSONObject: record) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: .atomic)
    }

    /// Read and delete the marker left by the previous run, if any.
    static func consume() -> [String: Any]? {
        guard let url = markerURL, let data = try? Data(contentsOf: url) else { return nil }
        try? FileManager.default.removeItem(at: url)
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}

/// Web contract: `window.Capacitor.Plugins.MikeDiagnostics` (see `src/lib/crashReporting.ts`).
///
///  - `consumePendingCrash()` -> `{ crash: { name, reason, symbols, at, appVersion, build } | null }`
///  - `getAppInfo()`          -> `{ version, build }` (the real bundle values, after any CI override)
///  - `logJsError({ name, message, fingerprint, severity, screen })` -> `{}`; writes the ALREADY
///     sanitized JS error to the unified device log (Console.app / Xcode / sysdiagnose), so a
///     TestFlight tester's logs show the same crash Supabase and PostHog received.
@objc(MikeDiagnosticsPlugin)
public final class MikeDiagnosticsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeDiagnosticsPlugin"
    public let jsName = "MikeDiagnostics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "consumePendingCrash", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAppInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logJsError", returnType: CAPPluginReturnPromise),
    ]

    private static let log = OSLog(subsystem: "com.bootsphotography.Mike", category: "js-error")

    @objc func consumePendingCrash(_ call: CAPPluginCall) {
        if let crash = MikeCrashMarker.consume() {
            call.resolve(["crash": crash])
        } else {
            call.resolve(["crash": NSNull()])
        }
    }

    @objc func getAppInfo(_ call: CAPPluginCall) {
        let info = Bundle.main.infoDictionary ?? [:]
        call.resolve([
            "version": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
        ])
    }

    @objc func logJsError(_ call: CAPPluginCall) {
        let name = String((call.getString("name") ?? "Error").prefix(80))
        let message = String((call.getString("message") ?? "").prefix(300))
        let fingerprint = String((call.getString("fingerprint") ?? "").prefix(40))
        let severity = String((call.getString("severity") ?? "error").prefix(10))
        let screen = String((call.getString("screen") ?? "").prefix(60))
        // The web layer scrubs these fields before calling (no PII, tokens or health values),
        // so they are logged as public to stay readable in a sysdiagnose.
        os_log(
            "%{public}@ [%{public}@] %{public}@: %{public}@ (screen %{public}@)",
            log: Self.log,
            type: severity == "fatal" ? .fault : .error,
            severity, fingerprint, name, message, screen
        )
        call.resolve([:])
    }
}
