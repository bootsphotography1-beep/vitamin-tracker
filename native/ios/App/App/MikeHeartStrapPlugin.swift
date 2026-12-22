import Capacitor
import Foundation
import UIKit

/// Mike — Bluetooth heart rate strap bridge (Capacitor plugin).
///
/// A thin bridge over `HeartStrapEngine`, which owns all CoreBluetooth code and
/// the workout set recorder. The engine is a singleton because iOS can relaunch
/// Mike in the background for Bluetooth with no web view and no plugin; this
/// bridge only exists while the web view does.
///
/// Registered by hand in `MikeBridgeViewController.capacitorDidLoad()`; the web
/// contract lives in `src/lib/train/heartRateStream.ts`: methods scan, stopScan,
/// connect, disconnect, getStatus, setWorkout, detectedSets, setKeepAwake;
/// events device, status, heartRate, contactLost, setsChanged.
///
/// No bpm value, device name or id is ever logged.
@objc(MikeHeartStrapPlugin)
public final class MikeHeartStrapPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeHeartStrapPlugin"
    public let jsName = "MikeHeartStrap"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setWorkout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "detectedSets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKeepAwake", returnType: CAPPluginReturnPromise)
    ]

    public override func load() {
        HeartStrapEngine.shared.onEvent = { [weak self] name, data in
            self?.notifyListeners(name, data: data)
        }
    }

    // MARK: - Plugin methods
    // Capacitor invokes these on a background queue; every handler hops to the
    // main queue, where the engine, the manager and its delegates live, so
    // plugin calls and CoreBluetooth callbacks are serialized against each other.

    @objc func scan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            HeartStrapEngine.shared.scan { code, message in
                Self.settle(call, code: code, message: message)
            }
        }
    }

    @objc func stopScan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            HeartStrapEngine.shared.stopScan { code, message in
                Self.settle(call, code: code, message: message)
            }
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id = call.getString("id") else {
                call.reject("A peripheral id is required.", "INVALID_ARGUMENT")
                return
            }
            HeartStrapEngine.shared.connect(id: id) { code, message in
                Self.settle(call, code: code, message: message)
            }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            HeartStrapEngine.shared.disconnect { code, message in
                Self.settle(call, code: code, message: message)
            }
        }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(HeartStrapEngine.shared.getStatus())
        }
    }

    @objc func setWorkout(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            // JSON null for workout means disarm; getObject returns nil for both
            // null and a missing key, which is the same instruction.
            let workout: NativeWorkout?
            if let object = call.getObject("workout") {
                guard let parsed = Self.parseWorkout(object) else {
                    call.reject("Malformed workout.", "INVALID_ARGUMENT")
                    return
                }
                workout = parsed
            } else {
                workout = nil
            }
            HeartStrapEngine.shared.setWorkout(workout) { code, message in
                Self.settle(call, code: code, message: message)
            }
        }
    }

    @objc func detectedSets(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let (sets, endedRest) = HeartStrapEngine.shared.detectedSets()
            call.resolve(["sets": sets, "endedRest": endedRest])
        }
    }

    @objc func setKeepAwake(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            HeartStrapEngine.shared.setKeepAwake(call.getBool("on") ?? false)
            call.resolve()
        }
    }

    // MARK: - Helpers

    /// Settles a plugin call from an engine completion: a nil code resolves,
    /// otherwise the call is rejected with the code and message.
    private static func settle(_ call: CAPPluginCall, code: String?, message: String?) {
        if let code {
            call.reject(message ?? "Unknown error.", code)
        } else {
            call.resolve()
        }
    }

    /// Validates and converts a JS workout object into a NativeWorkout.
    /// Returns nil for anything malformed.
    private static func parseWorkout(_ object: [String: Any]) -> NativeWorkout? {
        guard let draftId = object["draftId"] as? String, !draftId.isEmpty,
              let strapId = object["strapId"] as? String, UUID(uuidString: strapId) != nil,
              let start = object["start"] as? Double,
              let targets = object["targets"] as? [[String: Any]],
              let restEnd = object["restEnd"] as? Double,
              let restSound = object["restSound"] as? Bool,
              let merged = object["merged"] as? [String]
        else { return nil }
        var parsedTargets: [NativeWorkout.Target] = []
        for target in targets {
            guard let rowId = target["rowId"] as? String, !rowId.isEmpty,
                  let rest = target["rest"] as? Double
            else { return nil }
            parsedTargets.append(NativeWorkout.Target(rowId: rowId, rest: rest))
        }
        return NativeWorkout(
            draftId: draftId,
            strapId: strapId,
            start: start,
            targets: parsedTargets,
            restEnd: restEnd,
            restSound: restSound,
            merged: merged
        )
    }

    deinit {
        // The engine is a singleton and owns the connection; an armed workout
        // may still need it after the web view is gone, so deinit must not tear
        // the connection down. onEvent holds this plugin weakly and a newer
        // plugin may already have replaced it. Only reset the idle timer.
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = false
        }
    }
}
