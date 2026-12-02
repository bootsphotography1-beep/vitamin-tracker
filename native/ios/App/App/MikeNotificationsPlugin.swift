import Capacitor
import Foundation
import UserNotifications
import WidgetKit

@objc(MikeNotificationsPlugin)
public final class MikeNotificationsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeNotificationsPlugin"
    public let jsName = "MikeNotifications"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getNotificationAccessStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestNotificationAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncMealCheckInReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearMealReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendTestMealNotification", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncWidgetSnapshot", returnType: CAPPluginReturnPromise)
    ]

    static let categoryIdentifier = "MIKE_MEAL_CHECKIN"
    static let dailyCheckInThreadIdentifier = "mike.daily-checkin"
    static let logMealActionIdentifier = "LOG_MEAL"

    private static let reminderPrefix = "mike-meal-checkin-"
    private static let testPrefix = "mike-meal-checkin-test-"
    private static let widgetSuiteName = "group.com.bootsphotography.Mike"
    private static let widgetSnapshotKey = "mike.widget.snapshot.v1"

    // Serialize completed operations, including time spent awaiting the OS.
    private let mutationQueue = DispatchQueue(label: "com.bootsphotography.Mike.notifications")
    private var lastMutation: Task<Void, Never>?

    private func enqueue(_ operation: @escaping () async -> Void) {
        mutationQueue.async {
            let previous = self.lastMutation
            self.lastMutation = Task {
                await previous?.value
                await operation()
            }
        }
    }

    @objc public func getNotificationAccessStatus(_ call: CAPPluginCall) {
        Task {
            await Self.resolveStatus(call, center: UNUserNotificationCenter.current())
        }
    }

    @objc public func requestNotificationAccess(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
            let action = UNNotificationAction(
                identifier: Self.logMealActionIdentifier,
                title: "Log meal",
                options: [.foreground]
            )
            let category = UNNotificationCategory(
                identifier: Self.categoryIdentifier,
                actions: [action],
                intentIdentifiers: [],
                options: []
            )
            var categories = await center.notificationCategories().filter { $0.identifier != category.identifier }
            categories.insert(category)
            center.setNotificationCategories(categories)
            await Self.resolveStatus(call, center: center)
        }
    }

    @objc public func syncMealCheckInReminders(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            let pending = await center.pendingNotificationRequests().filter {
                $0.identifier.hasPrefix(Self.reminderPrefix) && !$0.identifier.hasPrefix(Self.testPrefix)
            }
            guard await Self.hasAccess(center) else {
                center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier))
                call.resolve(["scheduled": 0, "skipped": true])
                return
            }

            let now = Date()
            let items = (call.getArray("items") as? [[String: Any]]) ?? []
            var desired: [String: UNNotificationRequest] = [:]
            for item in items {
                // Daily check-ins carry `kind: "daily-checkin"` and no meal slot;
                // meal items keep requiring a valid slot.
                let isDailyCheckIn = item["kind"] as? String == "daily-checkin"
                let slot = isDailyCheckIn ? nil : Self.mealSlot(item["mealSlot"] as? String)
                guard let id = item["id"] as? String, !id.isEmpty,
                      isDailyCheckIn || slot != nil,
                      let fireAt = item["fireAt"] as? String,
                      let date = Self.parseISO(fireAt), date > now else { continue }

                var utcCalendar = Calendar(identifier: .gregorian)
                utcCalendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
                let components = utcCalendar.dateComponents(
                    [.timeZone, .year, .month, .day, .hour, .minute, .second],
                    from: date
                )
                let content = Self.content(
                    title: item["title"] as? String,
                    subtitle: item["subtitle"] as? String,
                    body: item["body"] as? String,
                    showsProgress: item["privacyMode"] as? String == "progress",
                    slot: slot,
                    dailyCheckIn: isDailyCheckIn
                )
                let identifier = Self.reminderPrefix + id
                let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
                desired[identifier] = UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)
            }

            let stale = pending.filter { current in
                guard let next = desired[current.identifier] else { return true }
                if Self.matches(current, next) {
                    desired.removeValue(forKey: current.identifier)
                    return false
                }
                return true
            }
            center.removePendingNotificationRequests(withIdentifiers: stale.map(\.identifier))

            var scheduled = pending.count - stale.count
            for request in desired.values {
                do {
                    try await center.add(request)
                    scheduled += 1
                } catch {
                    // A later sync can retry a request the OS could not add.
                }
            }
            call.resolve(["scheduled": scheduled, "skipped": false])
        }
    }

    @objc public func clearMealReminders(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            let ids = await center.pendingNotificationRequests()
                .map(\.identifier)
                .filter { $0.hasPrefix(Self.reminderPrefix) }
            center.removePendingNotificationRequests(withIdentifiers: ids)
            call.resolve()
        }
    }

    @objc public func sendTestMealNotification(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            guard await Self.hasAccess(center) else {
                call.resolve(["success": false])
                return
            }
            let content = Self.content(
                title: call.getString("title"),
                subtitle: call.getString("subtitle"),
                body: call.getString("body"),
                showsProgress: call.getString("privacyMode") == "progress",
                slot: Self.mealSlot(call.getString("mealSlot"))
            )
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false)
            let request = UNNotificationRequest(identifier: Self.testPrefix + UUID().uuidString, content: content, trigger: trigger)
            do {
                try await center.add(request)
                call.resolve(["success": true])
            } catch {
                call.resolve(["success": false])
            }
        }
    }

    @objc public func syncWidgetSnapshot(_ call: CAPPluginCall) {
        enqueue {
            guard let snapshot = call.getObject("snapshot"),
                  let privacyMode = snapshot["privacyMode"] as? String,
                  privacyMode == "private" || privacyMode == "progress",
                  JSONSerialization.isValidJSONObject(snapshot),
                  let data = try? JSONSerialization.data(withJSONObject: snapshot, options: [.sortedKeys]),
                  let json = String(data: data, encoding: .utf8) else {
                call.resolve()
                return
            }

            let shared = UserDefaults(suiteName: Self.widgetSuiteName)
            let standard = UserDefaults.standard
            let key = Self.widgetSnapshotKey
            guard shared?.string(forKey: key) != json || standard.string(forKey: key) != json else {
                call.resolve()
                return
            }
            shared?.set(json, forKey: key)
            standard.set(json, forKey: key)
            WidgetCenter.shared.reloadAllTimelines()
            if privacyMode == "private" {
                await Self.clearVisibleProgress()
            }
            call.resolve()
        }
    }

    private static func clearVisibleProgress() async {
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests().filter(Self.hasVisibleProgress)
        let delivered = await center.deliveredNotifications().map(\.request).filter(Self.hasVisibleProgress)
        center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier))
        center.removeDeliveredNotifications(withIdentifiers: delivered.map(\.identifier))
    }

    private static func hasVisibleProgress(_ request: UNNotificationRequest) -> Bool {
        request.identifier.hasPrefix(reminderPrefix) && request.content.userInfo["privacyMode"] as? String == "progress"
    }

    private static func resolveStatus(_ call: CAPPluginCall, center: UNUserNotificationCenter) async {
        let settings = await center.notificationSettings()
        let status: String
        switch settings.authorizationStatus {
        case .notDetermined: status = "not_determined"
        case .denied: status = "denied"
        case .authorized, .ephemeral: status = "authorized"
        case .provisional: status = "provisional"
        @unknown default: status = "not_determined"
        }
        let widgetKitAvailable: Bool
        if #available(iOS 16.0, *) {
            widgetKitAvailable = true
        } else {
            widgetKitAvailable = false
        }
        call.resolve(["supported": true, "status": status, "widgetKitAvailable": widgetKitAvailable])
    }

    private static func hasAccess(_ center: UNUserNotificationCenter) async -> Bool {
        let status = await center.notificationSettings().authorizationStatus
        return status == .authorized || status == .provisional || status == .ephemeral
    }

    private static func mealSlot(_ value: String?) -> String? {
        guard let value, ["breakfast", "lunch", "dinner"].contains(value) else { return nil }
        return value
    }

    private static func content(
        title: String?, subtitle: String?, body: String?, showsProgress: Bool, slot: String?, dailyCheckIn: Bool = false
    ) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = showsProgress ? title ?? "Mike" : "Mike"
        if dailyCheckIn {
            // Own thread so check-in reminders group apart from meal ideas.
            content.subtitle = showsProgress ? subtitle ?? "" : "Daily check-in"
            content.body = showsProgress ? body ?? "" : "Open Mike to check in for today."
            content.threadIdentifier = dailyCheckInThreadIdentifier
        } else {
            content.subtitle = showsProgress ? subtitle ?? "" : "Your meal idea is ready."
            content.body = showsProgress ? body ?? "" : "Open Mike to see it."
        }
        content.sound = .default
        content.categoryIdentifier = categoryIdentifier
        var userInfo: [String: Any] = ["privacyMode": showsProgress ? "progress" : "private"]
        if dailyCheckIn {
            userInfo["kind"] = "daily-checkin"
        } else if let slot {
            userInfo["meal"] = slot
            userInfo["deepLink"] = "mike://log?meal=\(slot)"
        }
        content.userInfo = userInfo
        return content
    }

    private static func matches(_ current: UNNotificationRequest, _ next: UNNotificationRequest) -> Bool {
        (current.trigger as? UNCalendarNotificationTrigger)?.dateComponents
            == (next.trigger as? UNCalendarNotificationTrigger)?.dateComponents
            && current.content.title == next.content.title
            && current.content.subtitle == next.content.subtitle
            && current.content.body == next.content.body
            && current.content.userInfo as NSDictionary == next.content.userInfo as NSDictionary
    }

    private static func parseISO(_ value: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: value) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: value)
    }
}
