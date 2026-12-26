import HealthKit
import SwiftUI
import WatchKit

@main
struct MikeWatchApp: App {
    @WKApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView(store: delegate.store, heartRate: delegate.heartRate)
        }
        .onChange(of: scenePhase) { phase in delegate.store.setActive(phase == .active) }
    }
}

@MainActor
final class AppDelegate: NSObject, WKApplicationDelegate {
    let store = WorkoutStore()
    let heartRate = HeartRateSession()

    func applicationDidFinishLaunching() {
        #if DEBUG
        if store.showDemo() { return }
        #endif
        PhoneLink.shared.heartRate = heartRate
        store.connect(to: .shared)
        PhoneLink.shared.activate()
    }

    /// iPhone opened Mike here for live heart rate.
    func handle(_ workoutConfiguration: HKWorkoutConfiguration) {
        heartRate.handle(workoutConfiguration)
    }
}
