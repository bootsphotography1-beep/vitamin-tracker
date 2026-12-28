import Capacitor
import Foundation

/// Bridge for the running workout on Apple Watch. JS counterpart: `src/lib/nativeWatch.ts`. The
/// connection itself is `WatchLink`, which outlives the web view.
@objc(MikeWatchPlugin)
public final class MikeWatchPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeWatchPlugin"
    public let jsName = "MikeWatch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "syncState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pendingActions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "acknowledgeActions", returnType: CAPPluginReturnPromise)
    ]

    public override func load() {
        DispatchQueue.main.async { [weak self] in
            WatchLink.shared.onActions = { [weak self] in self?.notifyListeners("actionsChanged", data: [:]) }
        }
    }

    @objc func syncState(_ call: CAPPluginCall) {
        guard let state = call.getString("state"), WatchWorkoutState(json: state) != nil else {
            call.reject("The workout is malformed.", "INVALID_WORKOUT")
            return
        }
        DispatchQueue.main.async {
            WatchLink.shared.publish(state)
            call.resolve()
        }
    }

    @objc func pendingActions(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let json = Data(WatchAction.encode(WatchLink.shared.pendingActions).utf8)
            let actions = (try? JSONSerialization.jsonObject(with: json)) as? [[String: Any]]
            call.resolve(["actions": actions ?? [], "connected": WatchLink.shared.hasWatchApp])
        }
    }

    @objc func acknowledgeActions(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", String.self) ?? []
        DispatchQueue.main.async {
            WatchLink.shared.acknowledge(ids)
            call.resolve()
        }
    }
}
