import UIKit
import Capacitor
import SuperwallKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if let rawKey = Bundle.main.object(forInfoDictionaryKey: "SuperwallAPIKey") as? String {
            let apiKey = rawKey.trimmingCharacters(in: .whitespacesAndNewlines)
            if !apiKey.isEmpty {
                Superwall.configure(apiKey: apiKey)
                restoreSuperwallIdentity()
            }
        }
        return true
    }

    /// Keep Superwall's identity consistent with PostHog across reinstalls and
    /// first launch, using only the already-declared `UserID` / `DeviceID` UUIDs:
    ///  1. If Keychain holds a signed-in Supabase account UUID (survives reinstall),
    ///     restore it immediately before any placement runs so Superwall does not
    ///     mint a duplicate anonymous user on reinstall.
    ///  2. On a brand-new anonymous install (no Keychain install ID yet), adopt
    ///     Superwall's anonymous UUID so PostHog and Superwall share the same
    ///     opaque anonymous ID until sign-in aliases both to the account UUID.
    private func restoreSuperwallIdentity() {
        guard Superwall.isInitialized else { return }
        if let savedUserId = MikeAnalyticsInstallId.readIdentifiedUserId() {
            if !Superwall.shared.isLoggedIn || Superwall.shared.userId != savedUserId {
                Superwall.shared.identify(
                    userId: savedUserId,
                    options: IdentityOptions(restorePaywallAssignments: true)
                )
            }
            return
        }
        if MikeAnalyticsInstallId.read() == nil, !Superwall.shared.isLoggedIn {
            let raw = Superwall.shared.userId.replacingOccurrences(of: "$SuperwallAlias:", with: "")
            if UUID(uuidString: raw) != nil {
                MikeAnalyticsInstallId.write(raw)
            }
        }
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        // AC12: UIKit intersects this mask with the view controller's, so both read
        // the one shared lock. iPhone is portrait unless the Sleep landscape island
        // locked it; iPad stays un-narrowed (`.all`).
        return MikeOrientationLock.currentMask
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
