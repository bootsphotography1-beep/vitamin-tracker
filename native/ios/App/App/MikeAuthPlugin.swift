import AuthenticationServices
import Capacitor
import Foundation
import UIKit

/// Mike — native authentication bridge, iOS.
///
/// Web contract: `src/lib/nativeAuth.ts`
///   - `signInWithApple({ nonce })`
///       -> `{ identityToken, authorizationCode, user, email?, givenName?, familyName? }`
///        | `{ canceled: true }`
///   - `startWebAuth({ url, callbackScheme })`
///       -> `{ callbackUrl }`
///        | `{ canceled: true }`
@objc(MikeAuthPlugin)
public final class MikeAuthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeAuthPlugin"
    public let jsName = "MikeAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signInWithApple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startWebAuth", returnType: CAPPluginReturnPromise),
    ]

    private var activeAppleAuth: AppleAuthCoordinator?
    private var activeWebAuth: WebAuthCoordinator?
    private var cancelActiveWebSession: (@Sendable () -> Void)?

    deinit {
        let cancel = cancelActiveWebSession
        if let cancel {
            DispatchQueue.main.async { cancel() }
        }
    }

    // MARK: - Plugin methods

    @objc func signInWithApple(_ call: CAPPluginCall) {
        let nonce = call.getString("nonce")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !nonce.isEmpty else {
            call.reject("A non-empty nonce is required.", "INVALID_ARGUMENT")
            return
        }

        Task { @MainActor [weak self] in
            guard let self else { return }
            guard self.activeAppleAuth == nil, self.activeWebAuth == nil else {
                call.reject("An authentication session is already in progress.", "IN_PROGRESS")
                return
            }
            guard let anchor = self.keyWindow() else {
                call.reject("No active window is available for sign-in.", "NO_WINDOW")
                return
            }

            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            request.nonce = nonce

            let controller = ASAuthorizationController(authorizationRequests: [request])
            let coordinator = AppleAuthCoordinator(anchor: anchor) { [weak self] result in
                self?.activeAppleAuth = nil
                switch result {
                case .success(let payload):
                    call.resolve(payload)
                case .failure(let failure):
                    call.reject(failure.message, failure.code, failure.underlying, failure.diagnostics)
                }
            }
            self.activeAppleAuth = coordinator
            coordinator.start(controller: controller)
        }
    }

    @objc func startWebAuth(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url"),
              let url = URL(string: urlString),
              url.scheme?.lowercased() == "https",
              let host = url.host,
              !host.isEmpty else {
            call.reject("A valid https URL is required.", "INVALID_URL")
            return
        }
        guard let callbackScheme = call.getString("callbackScheme"),
              callbackScheme == "mike" else {
            call.reject("Callback scheme must be mike.", "INVALID_SCHEME")
            return
        }

        Task { @MainActor [weak self] in
            guard let self else { return }
            guard self.activeAppleAuth == nil, self.activeWebAuth == nil else {
                call.reject("An authentication session is already in progress.", "IN_PROGRESS")
                return
            }
            guard let anchor = self.keyWindow() else {
                call.reject("No active window is available for sign-in.", "NO_WINDOW")
                return
            }

            let coordinator = WebAuthCoordinator(anchor: anchor) { [weak self] result in
                if let self {
                    self.activeWebAuth = nil
                    self.cancelActiveWebSession = nil
                }
                switch result {
                case .success(let payload):
                    call.resolve(payload)
                case .failure(let failure):
                    call.reject(failure.message, failure.code, failure.underlying, failure.diagnostics)
                }
            }
            self.activeWebAuth = coordinator
            self.cancelActiveWebSession = coordinator.start(url: url, callbackScheme: callbackScheme)
        }
    }

    // MARK: - Presentation anchor

    @MainActor
    private func keyWindow() -> UIWindow? {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
        if let key = windows.first(where: { $0.isKeyWindow }) {
            return key
        }
        if let bridgeWindow = bridge?.viewController?.view.window {
            return bridgeWindow
        }
        return windows.first
    }
}

// MARK: - Coordinator helpers

private struct AuthPluginFailure: Error, Sendable {
    let message: String
    let code: String
    let underlying: (any Error & Sendable)?
    /// The iOS error code of the failure (e.g. 1000 from ASAuthorizationError).
    let iosErrorCode: Int?
    /// Domain and code of the error iOS attached as NSUnderlyingErrorKey, when there is one.
    let underlyingDomain: String?
    let underlyingCode: Int?

    init(message: String, code: String, underlying: Error? = nil) {
        self.message = message
        self.code = code
        let nsError = underlying.map { $0 as NSError }
        self.underlying = nsError
        self.iosErrorCode = nsError?.code
        let inner = nsError?.userInfo[NSUnderlyingErrorKey] as? NSError
        self.underlyingDomain = inner?.domain
        self.underlyingCode = inner?.code
    }

    /// Reject `data` for the JS side: numbers and framework domain names only, never text or user data.
    var diagnostics: PluginCallResultData {
        var data: PluginCallResultData = [:]
        if let iosErrorCode { data["error_code"] = iosErrorCode }
        if let underlyingDomain { data["underlying_domain"] = underlyingDomain }
        if let underlyingCode { data["underlying_code"] = underlyingCode }
        return data
    }
}

private enum AppleAuthOutcome: Sendable {
    case canceled
    case authorized(
        identityToken: String,
        authorizationCode: String,
        user: String,
        email: String?,
        givenName: String?,
        familyName: String?
    )
    case failed(AuthPluginFailure)

    var payload: [String: Any] {
        switch self {
        case .canceled:
            return ["canceled": true]
        case .authorized(let identityToken, let authorizationCode, let user, let email, let givenName, let familyName):
            var dict: [String: Any] = [
                "identityToken": identityToken,
                "authorizationCode": authorizationCode,
                "user": user,
            ]
            if let email, !email.isEmpty {
                dict["email"] = email
            }
            if let givenName, !givenName.isEmpty {
                dict["givenName"] = givenName
            }
            if let familyName, !familyName.isEmpty {
                dict["familyName"] = familyName
            }
            return dict
        case .failed:
            return [:]
        }
    }
}

private enum WebAuthOutcome: Sendable {
    case canceled
    case callback(String)
    case failed(AuthPluginFailure)
}

@MainActor
private final class AppleAuthCoordinator: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private let anchor: UIWindow
    private var controller: ASAuthorizationController?
    private var completion: ((Result<[String: Any], AuthPluginFailure>) -> Void)?

    init(anchor: UIWindow, completion: @escaping (Result<[String: Any], AuthPluginFailure>) -> Void) {
        self.anchor = anchor
        self.completion = completion
    }

    func start(controller: ASAuthorizationController) {
        self.controller = controller
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        anchor
    }

    nonisolated func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        let outcome: AppleAuthOutcome
        if let credential = authorization.credential as? ASAuthorizationAppleIDCredential {
            if let tokenData = credential.identityToken,
               let identityToken = String(data: tokenData, encoding: .utf8),
               !identityToken.isEmpty {
                let authorizationCode = credential.authorizationCode
                    .flatMap { String(data: $0, encoding: .utf8) } ?? ""
                outcome = .authorized(
                    identityToken: identityToken,
                    authorizationCode: authorizationCode,
                    user: credential.user,
                    email: credential.email,
                    givenName: credential.fullName?.givenName,
                    familyName: credential.fullName?.familyName
                )
            } else {
                outcome = .failed(AuthPluginFailure(
                    message: "Apple sign-in didn't return an identity token.",
                    code: "APPLE_AUTH_FAILED"
                ))
            }
        } else {
            outcome = .failed(AuthPluginFailure(
                message: "Apple sign-in returned an unexpected credential.",
                code: "APPLE_AUTH_FAILED"
            ))
        }

        Task { @MainActor [weak self] in
            self?.deliver(outcome)
        }
    }

    nonisolated func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        let nsError = error as NSError
        let isAuthorizationError = nsError.domain == ASAuthorizationError.errorDomain
        let outcome: AppleAuthOutcome
        if isAuthorizationError && nsError.code == ASAuthorizationError.canceled.rawValue {
            outcome = .canceled
        } else if isAuthorizationError && nsError.code == ASAuthorizationError.unknown.rawValue {
            // 1000: iOS couldn't start Sign in with Apple, most often because no Apple
            // Account is signed in on the device (closing that system prompt lands here).
            outcome = .failed(AuthPluginFailure(
                message: "Sign in with Apple isn't available on this device.",
                code: "APPLE_ACCOUNT_UNAVAILABLE",
                underlying: nsError
            ))
        } else {
            outcome = .failed(AuthPluginFailure(
                message: "Sign in with Apple failed.",
                code: "APPLE_AUTH_FAILED",
                underlying: nsError
            ))
        }

        Task { @MainActor [weak self] in
            self?.deliver(outcome)
        }
    }

    private func deliver(_ outcome: AppleAuthOutcome) {
        guard let completion else { return }
        self.completion = nil
        self.controller = nil
        switch outcome {
        case .failed(let failure):
            completion(.failure(failure))
        case .canceled, .authorized:
            completion(.success(outcome.payload))
        }
    }
}

@MainActor
private final class WebAuthCoordinator: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let anchor: UIWindow
    private var session: ASWebAuthenticationSession?
    private var completion: ((Result<[String: Any], AuthPluginFailure>) -> Void)?

    init(anchor: UIWindow, completion: @escaping (Result<[String: Any], AuthPluginFailure>) -> Void) {
        self.anchor = anchor
        self.completion = completion
    }

    func start(url: URL, callbackScheme: String) -> (@Sendable () -> Void)? {
        let session = ASWebAuthenticationSession(
            url: url,
            callbackURLScheme: callbackScheme
        ) { [weak self] callbackURL, error in
            let outcome: WebAuthOutcome
            if let error {
                let nsError = error as NSError
                if nsError.domain == ASWebAuthenticationSessionErrorDomain,
                   nsError.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                    outcome = .canceled
                } else {
                    outcome = .failed(AuthPluginFailure(
                        message: "Web sign-in couldn't complete.",
                        code: "WEB_AUTH_FAILED",
                        underlying: nsError
                    ))
                }
            } else if let callbackURL {
                outcome = .callback(callbackURL.absoluteString)
            } else {
                outcome = .failed(AuthPluginFailure(
                    message: "Web sign-in returned no callback URL.",
                    code: "WEB_AUTH_NO_CALLBACK"
                ))
            }

            Task { @MainActor in
                self?.deliver(outcome)
            }
        }
        session.prefersEphemeralWebBrowserSession = false
        session.presentationContextProvider = self
        self.session = session

        guard session.start() else {
            deliver(.failed(AuthPluginFailure(
                message: "Couldn't open the sign-in sheet.",
                code: "WEB_AUTH_FAILED"
            )))
            return nil
        }

        return { [weak session] in
            DispatchQueue.main.async {
                session?.cancel()
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        anchor
    }

    private func deliver(_ outcome: WebAuthOutcome) {
        guard let completion else { return }
        self.completion = nil
        self.session = nil
        switch outcome {
        case .canceled:
            completion(.success(["canceled": true]))
        case .callback(let callbackUrl):
            completion(.success(["callbackUrl": callbackUrl]))
        case .failed(let failure):
            completion(.failure(failure))
        }
    }
}
