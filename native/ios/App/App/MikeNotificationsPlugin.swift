import Capacitor
import Foundation
import UIKit
import UserNotifications
import WidgetKit

@objc(MikeNotificationsPlugin)
public final class MikeNotificationsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeNotificationsPlugin"
    public let jsName = "MikeNotifications"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "sendFoundingNotice", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRestEnd", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getNotificationAccessStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestNotificationAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncMealCheckInReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearMealReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendTestMealNotification", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncWidgetSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncTodayWidgetSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncWaterWidget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncTrainingWidget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncNutrientNudges", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearNutrientNudges", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncWaterReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearWaterReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSettings", returnType: CAPPluginReturnPromise)
    ]

    // One local request, replaced on every check. No lift information in the payload.
    @objc func setRestEnd(_ call: CAPPluginCall) {
        let endAt = call.getDouble("endAt") ?? 0
        let sound = call.getBool("sound") ?? true
        MikeRestAlert.saveTone(call.getString("tone"))
        MikeRestAlert.saveVolume(call.getDouble("volume") ?? 1)
        if let title = call.getString("title"), let template = call.getString("template") {
            MikeRestAlert.saveCopy(title: title, template: template)
        }
        MikeRestAlert.set(endAt: endAt, sound: sound, body: call.getString("body")) {
            call.resolve()
        }
    }

    static let categoryIdentifier = "MIKE_MEAL_CHECKIN"
    static let logMealActionIdentifier = "LOG_MEAL"

    /// Nutrient nudges (docs/notifications/nutrient-push-proposal.md). One pending request at a time,
    /// its own category, id prefix and thread, no sound, no badge, never time sensitive. The payload
    /// carries the copy and an opaque note id only; the named nutrients stay in the web view's storage.
    static let nutrientCategoryIdentifier = "MIKE_NUTRIENT"
    static let nutrientPrefix = "mike-nutrient-"
    static let nutrientThreadIdentifier = "mike-nutrients"
    /// Private copy. Must match PRIVATE_NUDGE_* in src/lib/nutrientNudges.ts.
    static let nutrientPrivateTitle = "Mike"
    static let nutrientPrivateBody = "You have a gentle nutrient note. Open Mike when you're ready."

    /// Randomized water reminders (src/lib/waterReminders.ts). Their own category,
    /// id prefix and thread, no sound, no badge, never time sensitive. The payload
    /// carries the copy, the fire time and an opaque id only.
    static let waterCategoryIdentifier = "MIKE_WATER"
    static let waterPrefix = "mike-water-"
    static let waterThreadIdentifier = "mike-water"

    private static let reminderPrefix = "mike-meal-checkin-"
    private static let testPrefix = "mike-meal-checkin-test-"
    private static let testDelay: TimeInterval = 5
    private static let widgetSuiteName = "group.com.bootsphotography.Mike"
    private static let widgetSnapshotKey = "mike.widget.snapshot.v1"

    // Serialize completed operations, including time spent awaiting the OS.
    private let mutationQueue = DispatchQueue(label: "com.bootsphotography.Mike.notifications")
    private let widgetQueue = DispatchQueue(label: "com.bootsphotography.Mike.widgets")
    private var didReloadTodayWidgetThisSession = false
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

    /// Only for a first launch that went into the background before the sheet was shown.
    /// The foreground notification delegate also suppresses this if delivery races a resume.
    @objc public func sendFoundingNotice(_ call: CAPPluginCall) {
        Task { @MainActor in
            let center = UNUserNotificationCenter.current()
            guard await Self.hasAccess(center), UIApplication.shared.applicationState == .background else {
                call.resolve(["sent": false])
                return
            }
            let content = UNMutableNotificationContent()
            content.title = "Congrats, founding member"
            content.body = "You now have Mike Pro for life. Thank you for being here early."
            do {
                try await center.add(UNNotificationRequest(identifier: "mike-founding-notice", content: content, trigger: nil))
                call.resolve(["sent": true])
            } catch {
                call.resolve(["sent": false])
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
            await Self.registerCategories(center)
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

            // The permission sheet is shown once, but "Log meal" has to exist on every later launch too.
            await Self.registerCategories(center)

            let now = Date()
            let items = (call.getArray("items") as? [[String: Any]]) ?? []
            var desired: [String: UNNotificationRequest] = [:]
            for item in items {
                // A meal reminder needs a valid meal slot. The weekly check-in ("weekly")
                // has none and opens the app's default view. The opt-in daily reminder
                // (kind "daily") may carry a slot for its deep link, or none (a snack-time
                // reminder). Anything else (such as the retired daily check-in) is skipped
                // here, and any copy still pending from an older build is removed as stale below.
                let slot = Self.mealSlot(item["mealSlot"] as? String)
                let daily = item["kind"] as? String == "daily"
                guard slot != nil || item["kind"] as? String == "weekly" || daily,
                      let id = item["id"] as? String, !id.isEmpty,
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
                    weekly: item["kind"] as? String == "weekly",
                    daily: daily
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
                .filter { $0.hasPrefix(Self.reminderPrefix) && !$0.hasPrefix(Self.testPrefix) }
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
                slot: Self.mealSlot(call.getString("mealSlot")),
                weekly: false
            )
            await Self.registerCategories(center)
            // Long enough to lock the iPhone and see it on the Lock Screen.
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: Self.testDelay, repeats: false)
            let request = UNNotificationRequest(identifier: Self.testPrefix + UUID().uuidString, content: content, trigger: trigger)
            do {
                try await center.add(request)
                call.resolve(["success": true])
            } catch {
                call.resolve(["success": false])
            }
        }
    }

    /// Replace the single pending nutrient nudge. `items` holds zero or one request
    /// `{ id, fireAt, title, body }`; anything already pending under the nudge prefix is removed first.
    @objc public func syncNutrientNudges(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            let pending = await center.pendingNotificationRequests()
                .map(\.identifier)
                .filter { $0.hasPrefix(Self.nutrientPrefix) }
            guard await Self.hasAccess(center) else {
                center.removePendingNotificationRequests(withIdentifiers: pending)
                call.resolve(["scheduled": 0, "skipped": true])
                return
            }

            let items = (call.getArray("items") as? [[String: Any]]) ?? []
            guard let item = items.first,
                  let id = item["id"] as? String, Self.isOpaqueNoteID(id),
                  let fireAt = item["fireAt"] as? String,
                  let date = Self.parseISO(fireAt), date > Date() else {
                center.removePendingNotificationRequests(withIdentifiers: pending)
                call.resolve(["scheduled": 0, "skipped": false])
                return
            }

            let identifier = Self.nutrientPrefix + id
            var utcCalendar = Calendar(identifier: .gregorian)
            utcCalendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
            let components = utcCalendar.dateComponents(
                [.timeZone, .year, .month, .day, .hour, .minute, .second],
                from: date
            )
            let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            let content = Self.nutrientContent(
                id: id, title: item["title"] as? String, body: item["body"] as? String
            )
            let request = UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)

            await Self.registerCategories(center)

            // Single pending request: everything else under the prefix goes, the new one is added.
            center.removePendingNotificationRequests(withIdentifiers: pending)
            do {
                try await center.add(request)
                call.resolve(["scheduled": 1, "skipped": false])
            } catch {
                call.resolve(["scheduled": 0, "skipped": false])
            }
        }
    }

    @objc public func clearNutrientNudges(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            let ids = await center.pendingNotificationRequests()
                .map(\.identifier)
                .filter { $0.hasPrefix(Self.nutrientPrefix) }
            center.removePendingNotificationRequests(withIdentifiers: ids)
            call.resolve()
        }
    }

    /// Replace the pending randomized water reminders. `items` holds zero or more
    /// requests `{ id, fireAt, title, body }`; anything already pending under the
    /// water prefix is removed first, then the desired set is added. Respects the
    /// iOS 64-pending cap by never exceeding what the caller budgeted.
    @objc public func syncWaterReminders(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            let allPending = await center.pendingNotificationRequests()
            let pending = allPending.filter { $0.identifier.hasPrefix(Self.waterPrefix) }
            guard await Self.hasAccess(center) else {
                center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier))
                call.resolve(["scheduled": 0, "skipped": true])
                return
            }

            await Self.registerCategories(center)
            // The planner sends earliest first. Account for requests outside its estimate too.
            let available = max(0, 64 - (allPending.count - pending.count))
            let items = (call.getArray("items") as? [[String: Any]]) ?? []
            let now = Date()
            var desired: [String: UNNotificationRequest] = [:]
            for item in items.prefix(available) {
                guard let id = item["id"] as? String, !id.isEmpty,
                      let fireAt = item["fireAt"] as? String,
                      let date = Self.parseISO(fireAt), date > now else { continue }

                var utcCalendar = Calendar(identifier: .gregorian)
                utcCalendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
                let components = utcCalendar.dateComponents(
                    [.timeZone, .year, .month, .day, .hour, .minute, .second],
                    from: date
                )
                let content = Self.waterContent(
                    title: item["title"] as? String,
                    body: item["body"] as? String
                )
                let identifier = Self.waterPrefix + id
                let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
                desired[identifier] = UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)
            }

            // Diff against what is already pending: keep matches, remove stale, add new.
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

    @objc public func clearWaterReminders(_ call: CAPPluginCall) {
        enqueue {
            let center = UNUserNotificationCenter.current()
            let ids = await center.pendingNotificationRequests()
                .map(\.identifier)
                .filter { $0.hasPrefix(Self.waterPrefix) }
            center.removePendingNotificationRequests(withIdentifiers: ids)
            call.resolve()
        }
    }

    /// The denied-state recovery: opens Mike's notification settings in iOS Settings.
    @objc public func openNotificationSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let link: String
            if #available(iOS 16.0, *) {
                link = UIApplication.openNotificationSettingsURLString
            } else {
                link = UIApplication.openSettingsURLString
            }
            guard let url = URL(string: link), UIApplication.shared.canOpenURL(url) else {
                call.resolve(["opened": false])
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                call.resolve(["opened": opened])
            }
        }
    }

    private static var nutrientCategory: UNNotificationCategory {
        UNNotificationCategory(identifier: nutrientCategoryIdentifier, actions: [], intentIdentifiers: [], options: [])
    }

    private static var waterCategory: UNNotificationCategory {
        UNNotificationCategory(identifier: waterCategoryIdentifier, actions: [], intentIdentifiers: [], options: [])
    }

    private static func registerCategories(_ center: UNUserNotificationCenter) async {
        let action = UNNotificationAction(identifier: logMealActionIdentifier, title: "Log meal", options: [.foreground])
        let meal = UNNotificationCategory(
            identifier: categoryIdentifier, actions: [action], intentIdentifiers: [], options: []
        )
        let mine: Set<UNNotificationCategory> = [meal, nutrientCategory, waterCategory]
        let ids = Set(mine.map(\.identifier))
        let others = await center.notificationCategories().filter { !ids.contains($0.identifier) }
        center.setNotificationCategories(others.union(mine))
    }

    static func isOpaqueNoteID(_ value: String) -> Bool {
        value.range(of: "^n[0-9a-f]{16}$", options: .regularExpression) != nil
    }

    private static func nutrientContent(id: String, title: String?, body: String?) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        let hasCopy = !(title ?? "").isEmpty && !(body ?? "").isEmpty
        // Private-copy fallback: anything missing reads as the private note, never as an empty banner.
        content.title = hasCopy ? title! : nutrientPrivateTitle
        content.body = hasCopy ? body! : nutrientPrivateBody
        content.sound = nil
        content.badge = nil
        content.threadIdentifier = nutrientThreadIdentifier
        content.categoryIdentifier = nutrientCategoryIdentifier
        if #available(iOS 15.0, *) {
            content.interruptionLevel = .active
        }
        content.userInfo = ["deepLink": "mike://gaps?note=\(id)"]
        return content
    }

    /// Water reminder content: gentle, no sound, no badge, opens the app's Today view.
    private static func waterContent(title: String?, body: String?) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        let hasCopy = !(title ?? "").isEmpty && !(body ?? "").isEmpty
        content.title = hasCopy ? title! : "Mike"
        content.body = hasCopy ? body! : "Time for a glass of water."
        content.sound = nil
        content.badge = nil
        content.threadIdentifier = waterThreadIdentifier
        content.categoryIdentifier = waterCategoryIdentifier
        if #available(iOS 15.0, *) {
            content.interruptionLevel = .passive
        }
        content.userInfo = ["deepLink": "mike://today"]
        return content
    }

    @objc public func syncWidgetSnapshot(_ call: CAPPluginCall) {
        guard let snapshot = call.getObject("snapshot"),
              let privacyMode = snapshot["privacyMode"] as? String,
              privacyMode == "private" || privacyMode == "progress",
              JSONSerialization.isValidJSONObject(snapshot),
              let data = try? JSONSerialization.data(withJSONObject: snapshot, options: [.sortedKeys]),
              let json = String(data: data, encoding: .utf8) else {
            call.resolve()
            return
        }

        widgetQueue.async {
            let shared = UserDefaults(suiteName: Self.widgetSuiteName)
            let standard = UserDefaults.standard
            let key = Self.widgetSnapshotKey
            let changed = shared?.string(forKey: key) != json || standard.string(forKey: key) != json
            if changed {
                shared?.set(json, forKey: key)
                standard.set(json, forKey: key)
            }
            if changed && privacyMode == "private" {
                self.enqueue {
                    await Self.clearVisibleProgress()
                }
            }
            call.resolve()
        }
    }

    @objc public func syncTodayWidgetSnapshot(_ call: CAPPluginCall) {
        guard #available(iOS 17.0, *),
              let input = call.getObject("snapshot"),
              JSONSerialization.isValidJSONObject(input),
              let json = try? JSONSerialization.data(withJSONObject: input),
              let snapshot = try? JSONDecoder().decode(TodayWidgetSnapshot.self, from: json),
              (0...5).contains(snapshot.cutoffHour) else {
            call.resolve()
            return
        }

        widgetQueue.async {
            guard let shared = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup) else {
                call.resolve()
                return
            }

            // Only the decoded snapshot fields cross into the App Group.
            let encoder = JSONEncoder()
            encoder.outputFormatting = .sortedKeys
            if let data = try? encoder.encode(snapshot) {
                let changed = data != shared.data(forKey: TodayWidgetSnapshot.defaultsKey)
                if changed {
                    shared.set(data, forKey: TodayWidgetSnapshot.defaultsKey)
                }
                if changed || !self.didReloadTodayWidgetThisSession {
                    self.didReloadTodayWidgetThisSession = true
                    WidgetGallery.food.forEach { WidgetCenter.shared.reloadTimelines(ofKind: $0.kind) }
                }
            }
            call.resolve()
        }
    }

    /// Saves the week the Training widgets show. The web view sends it only when something in it changed (useTrainingWidget.ts).
    @objc public func syncTrainingWidget(_ call: CAPPluginCall) {
        guard let input = call.getObject("snapshot"),
              JSONSerialization.isValidJSONObject(input),
              let json = try? JSONSerialization.data(withJSONObject: input),
              let snapshot = try? JSONDecoder().decode(TrainingWidgetSnapshot.self, from: json),
              snapshot.isValid else {
            call.resolve()
            return
        }

        widgetQueue.async {
            // Only the decoded snapshot fields cross into the App Group.
            if let shared = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup), let data = try? JSONEncoder().encode(snapshot) {
                shared.set(data, forKey: TrainingWidgetSnapshot.defaultsKey)
                WidgetGallery.training.forEach { WidgetCenter.shared.reloadTimelines(ofKind: $0.kind) }
            }
            call.resolve()
        }
    }

    /// Saves what the Water widget shows, drops the taps the app has already logged (`taken`) and returns the
    /// ones still waiting. A tap leaves the queue only once the app says it has it, so none is ever lost.
    @objc public func syncWaterWidget(_ call: CAPPluginCall) {
        guard let input = call.getObject("state"),
              JSONSerialization.isValidJSONObject(input),
              let json = try? JSONSerialization.data(withJSONObject: input),
              let state = try? JSONDecoder().decode(WaterWidgetState.self, from: json),
              state.isValid,
              let data = try? JSONEncoder().encode(state) else {
            call.resolve(["taps": [Any]()])
            return
        }
        let taken = Set((call.getArray("taken") ?? []).compactMap { $0 as? String })

        widgetQueue.async {
            guard let shared = UserDefaults(suiteName: TodayWidgetSnapshot.appGroup) else {
                call.resolve(["taps": [Any]()])
                return
            }
            var taps = WaterWidgetState.taps()
            if taps.contains(where: { taken.contains($0.id) }) {
                taps.removeAll { taken.contains($0.id) }
                WaterWidgetState.save(taps: taps)
            }
            shared.set(data, forKey: WaterWidgetState.defaultsKey)
            WidgetCenter.shared.reloadTimelines(ofKind: WaterWidgetState.kind)
            call.resolve(["taps": taps.map { tap -> [String: Any] in
                ["id": tap.id, "date": tap.date, "ml": tap.ml, "at": tap.at]
            }])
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
        call.resolve(["supported": true, "status": status, "widgetKitAvailable": widgetKitAvailable,
                      "soundEnabled": settings.soundSetting == .enabled])
    }

    private static func hasAccess(_ center: UNUserNotificationCenter) async -> Bool {
        let status = await center.notificationSettings().authorizationStatus
        return status == .authorized || status == .provisional || status == .ephemeral
    }

    private static func mealSlot(_ value: String?) -> String? {
        guard let value, ["breakfast", "lunch", "dinner", "snacks"].contains(value) else { return nil }
        return value
    }

    /// Private (lock-screen) copy. Must match PRIVATE_PAYLOAD_* in src/lib/notificationPayload.ts
    /// and WEEKLY_PRIVATE_COPY in src/lib/glp1Copy.ts.
    private static func content(
        title: String?, subtitle: String?, body: String?, showsProgress: Bool, slot: String?, weekly: Bool, daily: Bool = false
    ) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = showsProgress ? title ?? "Mike" : "Mike"
        // Private mode never shows the streak or the meal on the lock screen.
        let privateSubtitle = daily ? "" : (weekly ? "Your weekly check-in is ready." : "Time to log a meal.")
        content.subtitle = showsProgress ? subtitle ?? "" : privateSubtitle
        content.body = showsProgress ? body ?? "" : (daily ? "Time for today’s check-in." : "Open Mike when you're ready.")
        content.sound = .default
        content.categoryIdentifier = categoryIdentifier
        var userInfo: [String: Any] = ["privacyMode": showsProgress ? "progress" : "private"]
        if let slot {
            userInfo["meal"] = slot
            userInfo["deepLink"] = "mike://log?meal=\(slot)"
        } else if daily {
            userInfo["deepLink"] = "mike://log"
        }
        if daily { userInfo["kind"] = "daily" }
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

/// The single "mike-rest" notification, replaced on every check. Shared by the
/// plugin bridge and the Bluetooth engine so both replace the same request.
/// Serialised: the last call wins, in call order. No lift information in the
/// payload.
enum MikeRestAlert {
    static let identifier = "mike-rest"
    private static let queue = DispatchQueue(label: "com.bootsphotography.Mike.rest-alert")
    private static let pendingEndKey = "mike.restAlert.pendingEnd"
    // A deadline crossed off screen belongs to iOS, even if WebKit resumes
    // inside the foreground bell's 1.5 second grace period.
    private static var foregroundSince: Double = 0
    // The deadline the chime rings off screen, and its alert as it was with the sound.
    private static var muted: (endAt: Double, content: UNNotificationContent?)?

    static func setForeground(_ visible: Bool) {
        queue.sync { foregroundSince = visible ? Date().timeIntervalSince1970 * 1000 : .infinity }
    }

    static func systemOwnsBell(endAt: Double) -> Bool {
        queue.sync { endAt < foregroundSince && endAt != muted?.endAt }
    }

    private static var lastTask: Task<Void, Never>?
    private static let titleKey = "mike.restAlert.title"
    private static let templateKey = "mike.restAlert.template"
    private static let toneKey = "mike.restAlert.tone"

    private static let volumeKey = "mike.restAlert.volume"

    static func saveVolume(_ volume: Double) {
        UserDefaults.standard.set(volume, forKey: volumeKey)
    }

    /// The sound chosen in Train settings, kept like the copy below.
    static func saveTone(_ tone: String?) {
        UserDefaults.standard.set(tone, forKey: toneKey)
    }

    /// The app's own translated copy, kept for a rest the Bluetooth engine starts
    /// while the web view sleeps. `template` has "{time}" where the length goes.
    static func saveCopy(title: String, template: String) {
        UserDefaults.standard.set(title, forKey: titleKey)
        UserDefaults.standard.set(template, forKey: templateKey)
    }

    /// "1:30 of rest done. Time for your next set."
    private static func body(seconds: Int) -> String {
        let template = UserDefaults.standard.string(forKey: templateKey) ?? "{time} of rest done. Time for your next set."
        let time = String(format: "%d:%02d", seconds / 60, seconds % 60)
        return template.replacingOccurrences(of: "{time}", with: time)
    }

    /// Replaces the pending rest alert. `endAt` is epoch milliseconds, matching
    /// the JS bridge; 0 clears the alert. Without a `body` the rest starts now, so
    /// its length is the time left. Wrapped in a background task so a
    /// Bluetooth wake finishes within the ~10 s iOS allows.
    static func set(endAt: Double, sound: Bool, body: String? = nil, completion: (() -> Void)? = nil) {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { set(endAt: endAt, sound: sound, body: body, completion: completion) }
            return
        }
        let requestedAt = Date().timeIntervalSince1970 * 1000
        // Foreground playback is independent of notification permission and WebKit timers.
        let defaults = UserDefaults.standard
        MikeRestChime.schedule(endAt: endAt, now: requestedAt, sound: sound,
                               tone: defaults.string(forKey: toneKey),
                               volume: defaults.object(forKey: volumeKey) as? Double ?? 1)
        let taskID = MainActor.assumeIsolated { UIApplication.shared.beginBackgroundTask(expirationHandler: nil) }
        queue.async {
            let previous = lastTask
            lastTask = Task {
                await previous?.value
                await apply(endAt: endAt, sound: sound, body: body, requestedAt: requestedAt)
                if taskID != .invalid {
                    await MainActor.run { UIApplication.shared.endBackgroundTask(taskID) }
                }
                completion?()
            }
        }
    }

    /// Takes the sound off the pending alert, because the chime itself is about to
    /// play. The app takes the bell first: if iOS is slow to answer, two rings are
    /// better than none. Without a request (alerts not allowed) the chime is the
    /// only bell.
    static func mute(endAt: Double) {
        queue.async {
            let previous = lastTask
            lastTask = Task {
                await previous?.value
                let center = UNUserNotificationCenter.current()
                let request = await center.pendingNotificationRequests().first { $0.identifier == identifier }
                if let request, request.content.userInfo["endAt"] as? Double != endAt { return }
                let left = endAt / 1000 - Date().timeIntervalSince1970
                guard left > 0.1 else { return }
                queue.sync { muted = (endAt, request?.content) }
                guard let content = request?.content.mutableCopy() as? UNMutableNotificationContent else { return }
                content.sound = nil
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: left, repeats: false)
                do {
                    try await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
                } catch {
                    // The request still has its sound: the bell goes back to iOS.
                    queue.sync { muted = nil }
                }
            }
        }
    }

    /// The chime could not start after its alert was muted (a phone call, for
    /// example). The same alert goes out again, now, with its sound.
    static func ringInstead(endAt: Double) {
        queue.async {
            guard let muted, muted.endAt == endAt, let content = muted.content else { return }
            Self.muted = nil
            let previous = lastTask
            lastTask = Task {
                await previous?.value
                try? await UNUserNotificationCenter.current()
                    .add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil))
            }
        }
    }

    private static func apply(endAt: Double, sound: Bool, body: String?, requestedAt: Double) async {
        let center = UNUserNotificationCenter.current()
        let defaults = UserDefaults.standard
        let pendingEnd = defaults.double(forKey: pendingEndKey)
        if endAt <= requestedAt {
            // Expiry updates the UI at zero, sometimes before iOS delivers the
            // notification. Only an early skip/finish cancels a future request.
            if pendingEnd == 0 || pendingEnd > requestedAt {
                center.removePendingNotificationRequests(withIdentifiers: [identifier])
                defaults.removeObject(forKey: pendingEndKey)
            }
            return
        }
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
                || settings.authorizationStatus == .ephemeral else { return }
        let interval = endAt / 1000 - Date().timeIntervalSince1970
        guard interval <= 3600 else { return }
        let content = UNMutableNotificationContent()
        content.title = defaults.string(forKey: titleKey) ?? "Rest is up"
        content.body = body ?? Self.body(seconds: Int(interval.rounded(.up)))
        content.userInfo = ["endAt": endAt]
        if sound {
            let file = MikeRestChime.fileName(for: UserDefaults.standard.string(forKey: toneKey))
            content.sound = UNNotificationSound(named: UNNotificationSoundName(file))
            content.interruptionLevel = .timeSensitive
        }
        // A nonrepeating trigger accepts subsecond intervals. Reuse the identifier
        // to replace atomically, without a remove/add gap during +/-15 adjustments.
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(0.01, interval), repeats: false)
        do {
            try await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
            defaults.set(endAt, forKey: pendingEndKey)
        } catch {
            NSLog("Mike rest notification scheduling failed: %@", error.localizedDescription)
        }
    }
}
