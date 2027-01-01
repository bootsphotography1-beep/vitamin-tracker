import Capacitor
import Foundation
import RevenueCat
import RevenueCatUI
import StoreKit
import SwiftUI
import UIKit
import UserNotifications

/// Mike — RevenueCat setup, shared by `AppDelegate` and `MikeRevenueCatPlugin`.
///
/// The public iOS SDK key is NEVER committed: `Info.plist` carries
/// `RevenueCatAPIKey = $(REVENUECAT_IOS_API_KEY)`, which Xcode Cloud fills in
/// from the `REVENUECAT_IOS_API_KEY` workflow variable (see
/// `ci_scripts/ci_post_clone.sh` and `.env.example`). The web layer can also
/// hand in `VITE_REVENUECAT_IOS_API_KEY` through `configure` when the plist is
/// empty (local builds). Without a key every call answers "not configured" and
/// the app keeps working: Premium then comes from Supabase only.
///
/// Privacy: pseudonymous identity and coarse adoption attributes only. No names, email or health data.
enum MikeRevenueCat {
    /// The entitlement that unlocks Mike Premium (RevenueCat dashboard: `mike_pro`).
    static let entitlementId = "mike_pro"
    /// The offering Mike's own paywall sells (RevenueCat dashboard: `default`).
    static let defaultOfferingId = "default"

    static func plistAPIKey() -> String? {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "RevenueCatAPIKey") as? String else { return nil }
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return isPlausibleKey(key) ? key : nil
    }

    /// A public RevenueCat SDK key (`appl_…`, or `test_…` for the Test Store).
    /// Rejects an unexpanded `$(REVENUECAT_IOS_API_KEY)` placeholder.
    static func isPlausibleKey(_ key: String) -> Bool {
        guard key.count >= 10, key.count <= 200, !key.contains("$(") else { return false }
        return key.hasPrefix("appl_") || key.hasPrefix("test_")
    }

    /// Configure once. Uses the signed-in account UUID saved in the Keychain so
    /// a relaunch never mints a throwaway anonymous RevenueCat user.
    @discardableResult
    static func configureIfNeeded(apiKey: String? = nil) -> Bool {
        if Purchases.isConfigured { return true }
        guard let key = apiKey.flatMap({ isPlausibleKey($0) ? $0 : nil }) ?? plistAPIKey() else { return false }
        Purchases.logLevel = .warn
        let builder = Configuration.Builder(withAPIKey: key)
        if let savedUserId = MikeAnalyticsInstallId.readIdentifiedUserId() {
            Purchases.configure(with: builder.with(appUserID: savedUserId).build())
        } else {
            Purchases.configure(with: builder.build())
        }
        return Purchases.isConfigured
    }

    // The default cache policy can answer without contacting RevenueCat.
    // Refresh last-seen on launch and resume, retaining offline purchases.
    static func currentCustomer() async throws -> CustomerInfo {
        do {
            return try await Purchases.shared.customerInfo(fetchPolicy: .fetchCurrent)
        } catch {
            return try await Purchases.shared.customerInfo(fetchPolicy: .fromCacheOnly)
        }
    }

    /// The only customer facts the web layer needs: is `mike_pro` active, which
    /// entitlements are active, and when the active one ends. No receipts.
    static func customerPayload(_ info: CustomerInfo?) -> [String: Any] {
        guard let info else {
            return ["active": false, "entitlements": [String](), "configured": Purchases.isConfigured]
        }
        let activeIds = info.entitlements.active.keys.sorted()
        var payload: [String: Any] = [
            "configured": true,
            "active": info.entitlements[entitlementId]?.isActive == true,
            "entitlements": activeIds,
            "managementAvailable": info.managementURL != nil,
        ]
        if let entitlement = info.entitlements[entitlementId] {
            payload["billingIssue"] = entitlement.billingIssueDetectedAt != nil
            payload["expired"] = !entitlement.isActive && (entitlement.expirationDate ?? .distantFuture) <= Date()
        }
        if let entitlement = info.entitlements[entitlementId], entitlement.isActive {
            if let expires = entitlement.expirationDate {
                payload["expiresAt"] = expires.timeIntervalSince1970 * 1000
            }
            payload["willRenew"] = entitlement.willRenew
            payload["periodType"] = periodTypeName(entitlement.periodType)
            payload["productId"] = entitlement.productIdentifier
        }
        return payload
    }

    static func periodTypeName(_ type: PeriodType) -> String {
        switch type {
        case .intro: return "intro"
        case .trial: return "trial"
        default: return "normal"
        }
    }

    static func packageTypeName(_ type: PackageType) -> String {
        switch type {
        case .monthly: return "monthly"
        case .annual: return "annual"
        case .lifetime: return "lifetime"
        case .weekly: return "weekly"
        case .sixMonth: return "six_month"
        case .threeMonth: return "three_month"
        case .twoMonth: return "two_month"
        default: return "custom"
        }
    }

    static func packagePayload(_ package: Package) -> [String: Any] {
        let product = package.storeProduct
        var payload: [String: Any] = [
            "identifier": package.identifier,
            "packageType": packageTypeName(package.packageType),
            "productId": product.productIdentifier,
            "title": product.localizedTitle,
            "priceString": product.localizedPriceString,
            "price": NSDecimalNumber(decimal: product.price).doubleValue,
        ]
        if let currency = product.currencyCode {
            payload["currencyCode"] = currency
        }
        if let intro = product.introductoryDiscount {
            payload["introPriceString"] = intro.localizedPriceString
            payload["introPeriodDays"] = days(in: intro.subscriptionPeriod)
            payload["introIsFreeTrial"] = intro.paymentMode == .freeTrial
        }
        return payload
    }

    private static func days(in period: RevenueCat.SubscriptionPeriod) -> Int {
        switch period.unit {
        case .day: return period.value
        case .week: return period.value * 7
        case .month: return period.value * 30
        case .year: return period.value * 365
        @unknown default: return period.value
        }
    }

    /// Coarse purchase error category (never the localized message text).
    static func errorCode(_ error: Error) -> String {
        let nsError = error as NSError
        guard let code = ErrorCode(rawValue: nsError.code) else { return "unknown" }
        switch code {
        case .purchaseCancelledError: return "cancelled"
        case .paymentPendingError: return "pending"
        case .networkError, .offlineConnectionError: return "network"
        case .storeProblemError: return "store_problem"
        case .purchaseNotAllowedError: return "not_allowed"
        case .purchaseInvalidError: return "invalid_purchase"
        case .productNotAvailableForPurchaseError: return "product_unavailable"
        case .productAlreadyPurchasedError: return "already_purchased"
        case .receiptAlreadyInUseError: return "receipt_in_use"
        case .configurationError, .invalidCredentialsError: return "configuration"
        case .operationAlreadyInProgressForProductError: return "in_progress"
        default: return "unknown"
        }
    }
}

/// Web contract: `window.Capacitor.Plugins.MikeRevenueCat` (see `src/lib/revenueCat.ts`).
///
///  - `configure({ apiKey? })`   -> `{ configured }`
///  - `logIn({ appUserId })`     -> customer payload (UUID only)
///  - `logOut()`                 -> customer payload (no-op when anonymous)
///  - `getCustomerInfo()`        -> customer payload
///  - `getOfferings()`           -> `{ offeringId, packages: [...] }` for `default`
///  - `purchasePackage({ packageId, offeringId? })` -> `{ status, customer, errorCode? }`
///  - `restorePurchases()`       -> `{ status, customer }`
///  - `presentCustomerCenter()`  -> `{ presented }`
///  - `coachOffer()`             -> verified StoreKit introductory periods (on device only)
///  - event `customerInfoUpdate` -> customer payload
@objc(MikeRevenueCatPlugin)
public final class MikeRevenueCatPlugin: CAPPlugin, CAPBridgedPlugin, PurchasesDelegate {
    public let identifier = "MikeRevenueCatPlugin"
    public let jsName = "MikeRevenueCat"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logOut", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAttributes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCustomerInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getOfferings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchasePackage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restorePurchases", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentCustomerCenter", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "coachOffer", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        super.load()
        attachDelegateIfConfigured()
    }

    private func attachDelegateIfConfigured() {
        guard Purchases.isConfigured else { return }
        Purchases.shared.delegate = self
    }

    // MARK: - PurchasesDelegate

    public func purchases(_ purchases: Purchases, receivedUpdated customerInfo: CustomerInfo) {
        notifyListeners("customerInfoUpdate", data: MikeRevenueCat.customerPayload(customerInfo))
    }

    // MARK: - Setup & identity

    @objc func configure(_ call: CAPPluginCall) {
        let configured = MikeRevenueCat.configureIfNeeded(apiKey: call.getString("apiKey"))
        attachDelegateIfConfigured()
        call.resolve(["configured": configured])
    }

    @objc func logIn(_ call: CAPPluginCall) {
        let userId = call.getString("appUserId")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard UUID(uuidString: userId) != nil else {
            call.reject("A valid UUID appUserId is required.", "INVALID_ARGUMENT")
            return
        }
        guard Purchases.isConfigured else {
            call.reject("RevenueCat is not configured.", "NOT_CONFIGURED")
            return
        }
        MikeAnalyticsInstallId.writeIdentifiedUserId(userId)
        Task {
            do {
                let info: CustomerInfo
                if Purchases.shared.appUserID == userId {
                    info = try await MikeRevenueCat.currentCustomer()
                } else {
                    info = try await Purchases.shared.logIn(userId).customerInfo
                }
                call.resolve(MikeRevenueCat.customerPayload(info))
            } catch {
                call.reject("RevenueCat logIn failed.", MikeRevenueCat.errorCode(error))
            }
        }
    }

    private static let allowedAttributes: Set<String> = ["$posthogUserId", "platform", "app_version", "watch_adopted", "onboarding_month"]

    @objc func setAttributes(_ call: CAPPluginCall) {
        let raw = call.getObject("attributes") ?? [:]
        let optOut = call.getBool("optOut") ?? false
        let anonymous = call.getBool("anonymous") ?? false
        guard Purchases.isConfigured, let id = raw["$posthogUserId"] as? String,
              UUID(uuidString: id.hasPrefix("$device:") ? String(id.dropFirst(8)) : id) != nil else {
            call.reject("Invalid subscriber.", "INVALID_ARGUMENT")
            return
        }
        var attributes: [String: String] = ["$posthogUserId": id]
        for (key, value) in raw where Self.allowedAttributes.contains(key) {
            guard let text = value as? String else { continue }
            switch key {
            case "platform" where text == "ios": attributes[key] = text
            case "watch_adopted" where ["true", "false"].contains(text): attributes[key] = text
            case "app_version" where text.range(of: #"^\d{1,4}(\.\d{1,4}){1,3}$"#, options: .regularExpression) != nil: attributes[key] = text
            case "onboarding_month" where text.range(of: #"^20\d\d-(0[1-9]|1[012])$"#, options: .regularExpression) != nil: attributes[key] = text
            default: continue
            }
        }
        let safe = attributes
        Task { @MainActor in
            let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            let purchases = Purchases.shared
            guard anonymous ? purchases.isAnonymous : purchases.appUserID == id else {
                call.reject("Subscriber changed.", "INVALID_ARGUMENT")
                return
            }
            if optOut {
                purchases.attribution.setAttributes(["$posthogUserId": "", "analytics_allowed": "false"])
                call.resolve()
                return
            }
            var values = safe
            values["analytics_allowed"] = "true"
            values["notifications_allowed"] = String(status == .authorized || status == .provisional || status == .ephemeral)
            purchases.attribution.setAttributes(values)
            call.resolve(["set": Array(values.keys)])
        }
    }

    @objc func logOut(_ call: CAPPluginCall) {
        MikeAnalyticsInstallId.clearIdentifiedUserId()
        guard Purchases.isConfigured else {
            call.resolve(MikeRevenueCat.customerPayload(nil))
            return
        }
        // RevenueCat throws when logging out an anonymous user: nothing to do then.
        guard !Purchases.shared.isAnonymous else {
            call.resolve(["configured": true, "active": false, "entitlements": [String]()])
            return
        }
        Task {
            do {
                let info = try await Purchases.shared.logOut()
                call.resolve(MikeRevenueCat.customerPayload(info))
            } catch {
                call.reject("RevenueCat logOut failed.", MikeRevenueCat.errorCode(error))
            }
        }
    }

    // MARK: - Entitlements & offerings

    @objc func getCustomerInfo(_ call: CAPPluginCall) {
        guard Purchases.isConfigured else {
            call.resolve(MikeRevenueCat.customerPayload(nil))
            return
        }
        Task {
            do {
                call.resolve(MikeRevenueCat.customerPayload(try await MikeRevenueCat.currentCustomer()))
            } catch {
                call.reject("RevenueCat customer info unavailable.", MikeRevenueCat.errorCode(error))
            }
        }
    }

    @objc func getOfferings(_ call: CAPPluginCall) {
        guard Purchases.isConfigured else {
            call.reject("RevenueCat is not configured.", "NOT_CONFIGURED")
            return
        }
        let wanted = call.getString("offeringId") ?? MikeRevenueCat.defaultOfferingId
        Task {
            do {
                let offerings = try await Purchases.shared.offerings()
                guard let offering = offerings.offering(identifier: wanted) ?? offerings.current else {
                    call.resolve(["offeringId": NSNull(), "packages": [[String: Any]]()])
                    return
                }
                call.resolve([
                    "offeringId": offering.identifier,
                    "packages": offering.availablePackages.map(MikeRevenueCat.packagePayload),
                ])
            } catch {
                call.reject("RevenueCat offerings unavailable.", MikeRevenueCat.errorCode(error))
            }
        }
    }

    // MARK: - Purchases

    @objc func purchasePackage(_ call: CAPPluginCall) {
        let packageId = call.getString("packageId")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !packageId.isEmpty else {
            call.reject("A packageId is required.", "INVALID_ARGUMENT")
            return
        }
        guard Purchases.isConfigured else {
            call.reject("RevenueCat is not configured.", "NOT_CONFIGURED")
            return
        }
        let wanted = call.getString("offeringId") ?? MikeRevenueCat.defaultOfferingId
        Task {
            do {
                let offerings = try await Purchases.shared.offerings()
                guard let offering = offerings.offering(identifier: wanted) ?? offerings.current,
                      let package = offering.availablePackages.first(where: { $0.identifier == packageId }) else {
                    call.resolve(["status": "failed", "errorCode": "product_unavailable"])
                    return
                }
                let result = try await Purchases.shared.purchase(package: package)
                call.resolve([
                    "status": result.userCancelled ? "cancelled" : "purchased",
                    "customer": MikeRevenueCat.customerPayload(result.customerInfo),
                ])
            } catch {
                let code = MikeRevenueCat.errorCode(error)
                let status = code == "cancelled" ? "cancelled" : code == "pending" ? "pending" : "failed"
                call.resolve(["status": status, "errorCode": code])
            }
        }
    }

    @objc func restorePurchases(_ call: CAPPluginCall) {
        guard Purchases.isConfigured else {
            call.reject("RevenueCat is not configured.", "NOT_CONFIGURED")
            return
        }
        Task {
            do {
                let info = try await Purchases.shared.restorePurchases()
                call.resolve(["status": "restored", "customer": MikeRevenueCat.customerPayload(info)])
            } catch {
                call.resolve(["status": "failed", "errorCode": MikeRevenueCat.errorCode(error)])
            }
        }
    }

    // MARK: - Customer Center

    @objc func presentCustomerCenter(_ call: CAPPluginCall) {
        guard Purchases.isConfigured else {
            call.resolve(["presented": false, "reason": "not_configured"])
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.bridge?.viewController else {
                call.resolve(["presented": false, "reason": "no_view_controller"])
                return
            }
            // RevenueCatUI Customer Center (iOS 15+, the app minimum): manage or
            // cancel the subscription, request a refund, restore. Its own close
            // button dismisses it; the web layer refreshes on the next update event.
            let host = UIHostingController(rootView: CustomerCenterView())
            host.modalPresentationStyle = .pageSheet
            presenter.present(host, animated: true) {
                call.resolve(["presented": true])
            }
        }
    }

    // MARK: - Coach introductory offer history

    /// Verified StoreKit history read on the device, including expired
    /// introductory periods. No receipt, product id or transaction leaves here.
    @objc func coachOffer(_ call: CAPPluginCall) {
        Task {
            var periods: [[String: Double]] = []
            var usedIntro = false
            for await result in StoreKit.Transaction.all {
                guard case .verified(let tx) = result, tx.productType == .autoRenewable,
                      tx.offerType == .introductory, let end = tx.expirationDate else { continue }
                usedIntro = true
                periods.append(["start": tx.purchaseDate.timeIntervalSince1970 * 1000,
                                "end": min(end, tx.revocationDate ?? end).timeIntervalSince1970 * 1000])
            }
            call.resolve(["usedIntro": usedIntro, "periods": periods])
        }
    }
}
