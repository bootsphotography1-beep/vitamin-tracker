import ActivityKit
import AVFoundation
import Capacitor
import Foundation
import UIKit

/// Bridge for the running workout: the Live Activity and the chime at the end
/// of a rest. JS counterpart: `src/lib/nativeWorkout.ts`.
@objc(MikeWorkoutPlugin)
public final class MikeWorkoutPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeWorkoutPlugin"
    public let jsName = "MikeWorkout"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "syncActivity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playRestChime", returnType: CAPPluginReturnPromise)
    ]

    /// `workout` starts or updates the Live Activity; null ends it.
    @objc func syncActivity(_ call: CAPPluginCall) {
        guard #available(iOS 17.0, *) else {
            call.resolve()
            return
        }
        guard let object = call.getObject("workout") else {
            MikeWorkoutActivity.sync(nil) { call.resolve() }
            return
        }
        guard let snapshot = MikeWorkoutActivity.Snapshot(object) else {
            call.reject("The workout is malformed.", "INVALID_WORKOUT")
            return
        }
        MikeWorkoutActivity.sync(snapshot) { call.resolve() }
    }

    @objc func playRestChime(_ call: CAPPluginCall) {
        // Back in Mike a moment after the end: the same rest has already rung.
        guard !MikeRestRinger.justRang else {
            call.resolve()
            return
        }
        MikeRestChime.play(tone: call.getString("tone"), volume: call.getDouble("volume") ?? 1) { played in
            if played {
                call.resolve()
            } else {
                call.reject("Could not play the rest chime.", "CHIME_FAILED")
            }
        }
    }
}

// MARK: - Live Activity

/// The single workout Live Activity. Shared by the plugin bridge and the
/// Bluetooth engine, which can log a set while the web view sleeps behind the
/// lock screen. Serialised: calls apply in order, the last one wins.
@available(iOS 17.0, *)
enum MikeWorkoutActivity {
    struct Snapshot {
        let attributes: MikeWorkoutAttributes
        let state: MikeWorkoutAttributes.ContentState

        /// Times arrive as epoch milliseconds; 0 means no rest is running.
        init?(_ object: [String: Any]) {
            guard let draftId = object["draftId"] as? String, !draftId.isEmpty,
                  let name = object["name"] as? String,
                  let startedAt = object["startedAt"] as? Double,
                  let title = object["title"] as? String,
                  let detail = object["detail"] as? String,
                  let restLabel = object["restLabel"] as? String,
                  let doneLabel = object["doneLabel"] as? String,
                  let elapsedLabel = object["elapsedLabel"] as? String,
                  let restStart = object["restStart"] as? Double,
                  let restEnd = object["restEnd"] as? Double
            else { return nil }
            attributes = MikeWorkoutAttributes(
                draftId: draftId,
                name: name,
                startedAt: Date(timeIntervalSince1970: startedAt / 1000)
            )
            state = MikeWorkoutAttributes.ContentState(
                title: title,
                detail: detail,
                restLabel: restLabel,
                doneLabel: doneLabel,
                elapsedLabel: elapsedLabel,
                restStart: restEnd > 0 ? Date(timeIntervalSince1970: restStart / 1000) : nil,
                restEnd: restEnd > 0 ? Date(timeIntervalSince1970: restEnd / 1000) : nil
            )
        }
    }

    /// The workout whose activity was already started. If that activity is gone,
    /// the person swiped it away (or iOS retired it), so it stays away.
    private static let startedKey = "mike.workoutActivity.draft"
    /// iOS ends a Live Activity after eight hours; an older draft was forgotten.
    private static let longestWorkout: TimeInterval = 8 * 60 * 60
    /// Touched on the main thread only.
    private static var lastTask: Task<Void, Never>?

    static func sync(_ snapshot: Snapshot?, completion: (() -> Void)? = nil) {
        enqueue(completion) { await apply(snapshot) }
    }

    /// A rest the Bluetooth engine started (or ended, with 0) on its own. It does
    /// not know which set comes next, so the text falls back to the workout name
    /// until the web view wakes and sends the full picture.
    static func setRest(endAt: Double) {
        enqueue(nil) {
            guard let activity = running().first else { return }
            var state = activity.content.state
            if endAt > 0 {
                state.title = activity.attributes.name
                state.detail = ""
                state.restStart = Date()
                state.restEnd = Date(timeIntervalSince1970: endAt / 1000)
            } else {
                state.restStart = nil
                state.restEnd = nil
            }
            await activity.update(content(state))
        }
    }

    /// Wrapped in a background task so an update still lands when the app is
    /// leaving the foreground or was woken by Bluetooth.
    private static func enqueue(_ completion: (() -> Void)?, _ work: @escaping () async -> Void) {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { enqueue(completion, work) }
            return
        }
        let taskID = MainActor.assumeIsolated { UIApplication.shared.beginBackgroundTask(expirationHandler: nil) }
        let previous = lastTask
        lastTask = Task {
            await previous?.value
            await work()
            if taskID != .invalid {
                await MainActor.run { UIApplication.shared.endBackgroundTask(taskID) }
            }
            completion?()
        }
    }

    private static func running() -> [Activity<MikeWorkoutAttributes>] {
        Activity<MikeWorkoutAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
    }

    /// Going stale at the end of the rest is what redraws the activity as "Rest
    /// is up" while the app is suspended.
    private static func content(
        _ state: MikeWorkoutAttributes.ContentState
    ) -> ActivityContent<MikeWorkoutAttributes.ContentState> {
        ActivityContent(state: state, staleDate: state.rest?.upperBound)
    }

    private static func apply(_ snapshot: Snapshot?) async {
        let defaults = UserDefaults.standard
        let draftId = snapshot?.attributes.draftId
        for activity in running() where activity.attributes.draftId != draftId {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        guard let snapshot else {
            defaults.removeObject(forKey: startedKey)
            return
        }
        if let current = running().first {
            await current.update(content(snapshot.state))
            return
        }
        // Only a foreground app may start one.
        let foreground = await MainActor.run { UIApplication.shared.applicationState != .background }
        guard foreground,
              defaults.string(forKey: startedKey) != draftId,
              ActivityAuthorizationInfo().areActivitiesEnabled,
              Date().timeIntervalSince(snapshot.attributes.startedAt) < longestWorkout
        else { return }
        do {
            _ = try Activity.request(
                attributes: snapshot.attributes,
                content: content(snapshot.state),
                pushType: nil
            )
            defaults.set(draftId, forKey: startedKey)
        } catch {
            // Too many activities, or switched off meanwhile. The next change tries again.
        }
    }
}

// MARK: - Chime

/// The sound at the end of a rest while Mike is open. It mixes with music and
/// podcasts, lowers them for the length of the ding and never pauses them. The person turned
/// it on (Train settings, Rest timer sound), so it is heard with the silent
/// switch on. MikeRestRinger plays it when Mike is in the background.
enum MikeRestChime {
    /// The ids in src/lib/train/restTones.ts besides the classic bell. Each is
    /// Sounds/rest-<id>.wav, in this target's Copy Bundle Resources.
    private static let tones: Set<String> = [
        "soft-chime", "double-tap", "crisp-ping", "warm-gong", "bright-marimba",
        "airy-ding", "digital-beep", "glass-tone", "deep-pulse",
    ]

    /// The bundled file for a sound, or the classic bell when none was chosen.
    static func fileName(for tone: String?) -> String {
        guard let tone, tones.contains(tone) else { return "rest-chime.wav" }
        return "rest-\(tone).wav"
    }

    // Speech configures the same session on main. Serialize the ownership
    // checks and category changes with dictation start and teardown.
    private static let queue = DispatchQueue.main
    private static var player: AVAudioPlayer?

    static var isPlaying: Bool { player != nil }

    /// Back to the app's resting session: inactive, so other audio returns to
    /// full volume, and ambient, so nothing Mike does next interrupts it.
    static func releaseSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        try? session.setCategory(.ambient)
    }

    static func play(tone: String?, volume: Double, completion: @escaping (Bool) -> Void) {
        queue.async {
            guard let url = Bundle.main.url(forResource: fileName(for: tone), withExtension: nil),
                  let next = try? AVAudioPlayer(contentsOf: url)
            else {
                completion(false)
                return
            }
            let session = AVAudioSession.sharedInstance()
            // Dictation owns the session while it listens; changing it would cut
            // the recording off, so the chime plays inside it.
            if !MikeSpeechPlugin.isListening {
                try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers, .duckOthers])
                try? session.setActive(true)
            }
            // Choosing between sounds: the new one replaces the one still ringing.
            player?.stop()
            next.volume = Float(min(max(volume, 0), 1))
            player = next
            completion(next.play())
            queue.asyncAfter(deadline: .now() + next.duration + 0.1) {
                // A second chime took over: it hands the session back.
                guard player === next else { return }
                player = nil
                // Also covers dictation that ended while the chime was playing.
                guard !MikeSpeechPlugin.isListening else { return }
                // A preview can end after the person left Mike with a rest running.
                if MikeRestRinger.isHolding {
                    MikeRestRinger.mixOnly()
                } else {
                    releaseSession()
                }
            }
        }
    }
}

// MARK: - Rest end in the background

/// Rings the end of a rest while the person is in another app.
///
/// The notification alone is not enough: iOS mutes its sound with the silent
/// switch, in a Focus and when notification sounds are off, and it knows nothing
/// of the volume slider. So from the moment Mike leaves the screen until the rest
/// ends, a silent loop keeps the app awake (the `audio` background mode), mixed
/// under other audio without lowering it. Then the chime plays exactly as it does
/// in the app. A second earlier the pending notification loses its own sound, so
/// nothing rings twice; if iOS stopped the loop meanwhile (a phone call), it
/// keeps its sound and rings instead.
///
/// Everything here runs on the main thread.
enum MikeRestRinger {
    /// Epoch milliseconds, 0 without a rest that should ring.
    private static var endAt: Double = 0
    private static var silence: AVAudioPlayer?
    private static var steps: [DispatchWorkItem] = []
    private static var rangAt = Date.distantPast

    static var isHolding: Bool { silence != nil }
    static var justRang: Bool { abs(rangAt.timeIntervalSinceNow) < 2 }

    static func start() {
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in hold() }
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in letGo() }
    }

    /// The rest that is running now, or 0.
    static func setRest(endAt next: Double) {
        let now = Date().timeIntervalSince1970 * 1000
        // The web view clears a finished rest on its own clock: its ring stands.
        if next == 0 && endAt > 0 && endAt <= now { return }
        guard next != endAt else { return }
        endAt = next
        guard next > now else {
            letGo()
            return
        }
        // Started by the heart strap, with Mike already in the background.
        let active = MainActor.assumeIsolated { UIApplication.shared.applicationState == .active }
        if !active { hold() }
    }

    static func mixOnly() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
    }

    private static func hold() {
        let left = endAt / 1000 - Date().timeIntervalSince1970
        // Dictation owns the session while it listens.
        guard left > 0, left <= 3600, MikeRestAlert.volume > 0, !MikeSpeechPlugin.isListening else { return }
        if silence == nil {
            guard let loop = try? AVAudioPlayer(data: silentSecond) else { return }
            if !MikeRestChime.isPlaying { mixOnly() }
            do {
                try AVAudioSession.sharedInstance().setActive(true)
            } catch {
                MikeRestChime.releaseSession()
                return
            }
            loop.numberOfLoops = -1
            guard loop.play() else {
                MikeRestChime.releaseSession()
                return
            }
            silence = loop
        }
        steps.forEach { $0.cancel() }
        let end = endAt
        let quiet = DispatchWorkItem {
            guard silence?.isPlaying == true, inBackground else { return }
            MikeRestAlert.mute(endAt: end)
        }
        let ring = DispatchWorkItem { ringNow() }
        steps = [quiet, ring]
        DispatchQueue.main.asyncAfter(wallDeadline: .now() + max(0, left - 1), execute: quiet)
        DispatchQueue.main.asyncAfter(wallDeadline: .now() + left, execute: ring)
    }

    private static var inBackground: Bool {
        MainActor.assumeIsolated { UIApplication.shared.applicationState == .background }
    }

    private static func ringNow() {
        // Still on screen (Control Center, the app switcher): the web view rings.
        guard silence?.isPlaying == true, inBackground else {
            letGo()
            return
        }
        rangAt = Date()
        MikeRestChime.play(tone: MikeRestAlert.tone, volume: MikeRestAlert.volume) { _ in letGo() }
    }

    /// The chime hands the session back itself when it is the one playing.
    private static func letGo() {
        steps.forEach { $0.cancel() }
        steps = []
        guard let loop = silence else { return }
        silence = nil
        loop.stop()
        guard !MikeRestChime.isPlaying, !MikeSpeechPlugin.isListening else { return }
        MikeRestChime.releaseSession()
    }

    /// One second of silence as a WAV file: 8 kHz, 16-bit, mono.
    private static let silentSecond: Data = {
        let bytes: UInt32 = 16_000
        var wav = Data()
        func text(_ value: String) { wav.append(contentsOf: Array(value.utf8)) }
        func long(_ value: UInt32) { withUnsafeBytes(of: value.littleEndian) { wav.append(contentsOf: $0) } }
        func short(_ value: UInt16) { withUnsafeBytes(of: value.littleEndian) { wav.append(contentsOf: $0) } }
        text("RIFF"); long(36 + bytes); text("WAVEfmt "); long(16)
        short(1); short(1); long(8_000); long(16_000); short(2); short(16)
        text("data"); long(bytes)
        wav.append(Data(count: Int(bytes)))
        return wav
    }()
}
