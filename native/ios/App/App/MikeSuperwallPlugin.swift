import Capacitor
import Foundation
import struct StoreKit.Transaction
import SuperwallKit

/// Mike — native iOS bridge for SuperwallKit (`window.Capacitor.Plugins.MikeSuperwall`).
///
/// Purchase handling uses Superwall's default StoreKit path (no PurchaseController).
@objc(MikeSuperwallPlugin)
public final class MikeSuperwallPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeSuperwallPlugin"
    public let jsName = "MikeSuperwall"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "coachOffer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "identify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSubscriptionStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setUserAttributes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restorePurchases", returnType: CAPPluginReturnPromise),
    ]

    private static let allowedPlacementParamKeys: Set<String> = [
        "feature",
        "daily_limit",
    ]

    private static let allowedUserAttributeKeys: Set<String> = [
        "foundingMember",
        "signedIn",
        "diet",
        "onboardingFinished",
    ]

    private var delegateBridge: SuperwallDelegateBridge?

    override public func load() {
        super.load()
        guard Superwall.isInitialized else { return }
        let bridge = SuperwallDelegateBridge(plugin: self)
        self.delegateBridge = bridge
        Superwall.shared.delegate = bridge
    }

    // Read verified StoreKit history locally, including expired introductory periods.
    // No receipt, product identifier or transaction leaves this bridge.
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

    // MARK: - Identity

    @objc func identify(_ call: CAPPluginCall) {
        let userId = call.getString("userId")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !userId.isEmpty, UUID(uuidString: userId) != nil else {
            call.reject("A valid UUID userId is required.", "INVALID_ARGUMENT")
            return
        }
        guard Superwall.isInitialized else {
            call.reject("Superwall is not configured.", "NOT_CONFIGURED")
            return
        }
        MikeAnalyticsInstallId.writeIdentifiedUserId(userId)
        if !Superwall.shared.isLoggedIn || Superwall.shared.userId != userId {
            Superwall.shared.identify(userId: userId)
        }
        call.resolve([:])
    }

    @objc func reset(_ call: CAPPluginCall) {
        guard Superwall.isInitialized else {
            call.reject("Superwall is not configured.", "NOT_CONFIGURED")
            return
        }
        MikeAnalyticsInstallId.clearIdentifiedUserId()
        Superwall.shared.reset()
        call.resolve([:])
    }

    // MARK: - Placements

    @objc func register(_ call: CAPPluginCall) {
        let placement = call.getString("placement")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !placement.isEmpty else {
            call.reject("A non-empty placement is required.", "INVALID_ARGUMENT")
            return
        }
        guard Superwall.isInitialized else {
            call.reject("Superwall is not configured.", "NOT_CONFIGURED")
            return
        }

        let params = Self.sanitizePlacementParams(call.getObject("params"))

        Task { @MainActor in
            let resolver = RegisterCallResolver(call: call)
            let handler = PaywallPresentationHandler()
            var skipReason: String?
            var paywallResultName: String?

            handler.onPresent { _ in }

            handler.onSkip { reason in
                // In SuperwallKit 4.19.2 PublicPresentation.swift, `.skipped`
                // invokes the `feature:` closure synchronously right after `onSkip`.
                skipReason = Self.skipReasonString(reason)
            }

            handler.onDismiss { paywallInfo, paywallResult in
                switch paywallResult {
                case .purchased:
                    paywallResultName = "purchased"
                case .restored:
                    paywallResultName = "restored"
                case .declined:
                    paywallResultName = "declined"
                    let closeReason = paywallInfo.closeReason
                    let gating = paywallInfo.featureGatingBehavior
                    if closeReason == .forNextPaywall {
                        return
                    }
                    if closeReason == .webViewFailedToLoad && gating == .gated {
                        // PublicPresentation emits `onError` immediately after `onDismiss`.
                        return
                    }
                    if gating == .gated {
                        resolver.resolveOnce(["result": "paywall_declined"])
                    }
                }
            }

            handler.onError { error in
                resolver.resolveOnce([
                    "result": "error",
                    "message": error.localizedDescription,
                ])
            }

            Superwall.shared.register(placement: placement, params: params, handler: handler) {
                var payload: [String: Any] = ["result": "unlocked"]
                if let skipReason {
                    payload["skipReason"] = skipReason
                }
                if let paywallResultName {
                    payload["paywallResult"] = paywallResultName
                }
                resolver.resolveOnce(payload)
            }
        }
    }

    // MARK: - Subscription & Restore

    @objc func getSubscriptionStatus(_ call: CAPPluginCall) {
        guard Superwall.isInitialized else {
            call.resolve([
                "active": false,
                "entitlements": [String](),
            ])
            return
        }
        call.resolve(Self.subscriptionPayload(for: Superwall.shared.subscriptionStatus))
    }

    @objc func restorePurchases(_ call: CAPPluginCall) {
        guard Superwall.isInitialized else {
            call.reject("Superwall is not configured.", "NOT_CONFIGURED")
            return
        }

        Task {
            let result = await Superwall.shared.restorePurchases()
            var payload = Self.subscriptionPayload(for: Superwall.shared.subscriptionStatus)
            switch result {
            case .restored:
                payload["status"] = "restored"
            case .failed(let error):
                payload["status"] = "failed"
                if let error {
                    payload["message"] = error.localizedDescription
                }
            }
            call.resolve(payload)
        }
    }

    // MARK: - User Attributes

    @objc func setUserAttributes(_ call: CAPPluginCall) {
        guard Superwall.isInitialized else {
            call.reject("Superwall is not configured.", "NOT_CONFIGURED")
            return
        }

        let sourceObject: JSObject
        if let explicit = call.getObject("attributes") {
            sourceObject = explicit
        } else {
            sourceObject = call.jsObjectRepresentation
        }

        var sanitized: [String: Any?] = [:]
        for (key, value) in sourceObject {
            guard Self.allowedUserAttributeKeys.contains(key) else { continue }
            if let primitive = Self.primitiveValue(value) {
                sanitized[key] = primitive
            }
        }

        if !sanitized.isEmpty {
            Superwall.shared.setUserAttributes(sanitized)
        }
        call.resolve([:])
    }

    // MARK: - Delegate Helpers

    fileprivate func emitSubscriptionStatus(_ status: SubscriptionStatus) {
        notifyListeners("subscriptionStatusChange", data: Self.subscriptionPayload(for: status))
    }

    fileprivate func emitWhitelistedEvent(withInfo eventInfo: SuperwallEventInfo) {
        let mapped: (name: String, params: [String: Any])?
        switch eventInfo.event {
        case .paywallOpen(let paywallInfo):
            mapped = ("paywall_open", Self.safeMetadata(paywallInfo: paywallInfo, product: nil))
        case .paywallClose(let paywallInfo):
            mapped = ("paywall_close", Self.safeMetadata(paywallInfo: paywallInfo, product: nil))
        case .transactionStart(let product, let paywallInfo):
            mapped = ("transaction_start", Self.safeMetadata(paywallInfo: paywallInfo, product: product))
        case .transactionComplete(_, let product, _, let paywallInfo):
            mapped = ("transaction_complete", Self.safeMetadata(paywallInfo: paywallInfo, product: product))
        case .transactionAbandon(let product, let paywallInfo):
            mapped = ("transaction_abandon", Self.safeMetadata(paywallInfo: paywallInfo, product: product))
        case .subscriptionStart(let product, let paywallInfo):
            mapped = ("subscription_start", Self.safeMetadata(paywallInfo: paywallInfo, product: product))
        case .freeTrialStart(let product, let paywallInfo):
            mapped = ("free_trial_start", Self.safeMetadata(paywallInfo: paywallInfo, product: product))
        case .restoreComplete:
            mapped = ("restore_complete", [:])
        default:
            mapped = nil
        }

        guard let mapped else { return }
        notifyListeners("superwallEvent", data: [
            "name": mapped.name,
            "params": mapped.params,
        ])
    }

    // MARK: - Payload Sanitization

    static func subscriptionPayload(for status: SubscriptionStatus) -> [String: Any] {
        switch status {
        case .active(let entitlements):
            let activeIds = entitlements.filter(\.isActive).map(\.id).sorted()
            return [
                "active": status.isActive,
                "entitlements": activeIds,
            ]
        case .inactive, .unknown:
            return [
                "active": false,
                "entitlements": [String](),
            ]
        }
    }

    private static func safeMetadata(paywallInfo: PaywallInfo, product: StoreProduct?) -> [String: Any] {
        var params: [String: Any] = [:]
        if !paywallInfo.name.isEmpty {
            params["paywall_name"] = paywallInfo.name
        }
        if !paywallInfo.identifier.isEmpty {
            params["paywall_id"] = paywallInfo.identifier
        }
        if let experiment = paywallInfo.experiment {
            params["experiment_id"] = experiment.id
            params["variant_id"] = experiment.variant.id
        }
        if paywallInfo.closeReason != .none {
            params["close_reason"] = paywallInfo.closeReason.description
        }
        if let product {
            params["product_id"] = product.productIdentifier
        }
        return params
    }

    private static func skipReasonString(_ reason: PaywallSkippedReason) -> String {
        switch reason {
        case .holdout:
            return "holdout"
        case .noAudienceMatch:
            return "no_audience_match"
        case .placementNotFound:
            return "placement_not_found"
        }
    }

    private static func sanitizePlacementParams(_ raw: JSObject?) -> [String: Any]? {
        guard let raw, !raw.isEmpty else { return nil }
        var cleaned: [String: Any] = [:]
        for (key, value) in raw {
            guard allowedPlacementParamKeys.contains(key), let primitive = primitiveValue(value) else { continue }
            cleaned[key] = primitive
        }
        return cleaned.isEmpty ? nil : cleaned
    }

    private static func primitiveValue(_ value: JSValue) -> Any? {
        switch value {
        case let str as String:
            return str
        case let bool as Bool:
            return bool
        case let num as NSNumber:
            return num
        default:
            return nil
        }
    }
}

@MainActor
private final class RegisterCallResolver {
    private let call: CAPPluginCall
    private var resolved = false

    init(call: CAPPluginCall) {
        self.call = call
    }

    func resolveOnce(_ payload: [String: Any]) {
        guard !resolved else { return }
        resolved = true
        call.resolve(payload)
    }
}

private final class SuperwallDelegateBridge: NSObject, SuperwallDelegate {
    private weak var plugin: MikeSuperwallPlugin?

    init(plugin: MikeSuperwallPlugin) {
        self.plugin = plugin
    }

    @MainActor
    func subscriptionStatusDidChange(from oldValue: SubscriptionStatus, to newValue: SubscriptionStatus) {
        plugin?.emitSubscriptionStatus(newValue)
    }

    @MainActor
    func handleSuperwallEvent(withInfo eventInfo: SuperwallEventInfo) {
        plugin?.emitWhitelistedEvent(withInfo: eventInfo)
    }
}
