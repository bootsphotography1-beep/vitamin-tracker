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
        // Previews and manual completion have no scheduled deadline.
        if let endAt = call.getDouble("endAt"), MikeRestAlert.systemOwnsBell(endAt: endAt) {
            call.resolve()
            return
        }
        MikeRestChime.play(tone: call.getString("tone"), volume: call.getDouble("volume") ?? 1,
                           endAt: call.getDouble("endAt")) { played in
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

/// The sound at the end of a rest. It mixes with music and
/// podcasts, lowers them for the length of the ding and never pauses them. The person turned
/// it on (Train settings, Rest timer sound), so it is heard with the silent
/// switch on. MikeRestRinger keeps Mike awake to play it off screen; if that fails,
/// the notification plays the same file.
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

    private static var pending: DispatchWorkItem?
    /// The deadline that will ring, epoch milliseconds; 0 without one.
    private(set) static var pendingEnd: Double = 0
    private static var playedEnd: Double?

    /// Main queue only. A skip or adjustment replaces the old deadline. Clearing
    /// the UI at zero must not race the already-due bell out of existence.
    static func schedule(endAt: Double, now: Double, sound: Bool, tone: String?, volume: Double) {
        if endAt == 0 && pendingEnd > 0 && pendingEnd <= now { return }
        pending?.cancel()
        pending = nil
        pendingEnd = 0
        defer { MikeRestRinger.restChanged() }
        guard sound, volume > 0, endAt > now, endAt - now <= 3_600_000 else { return }
        let item = DispatchWorkItem {
            pendingEnd = 0
            pending = nil
            // A failed start leaves this deadline available to the bridge, or off
            // screen to the notification.
            play(tone: tone, volume: volume, endAt: endAt) { played in
                if !played { MikeRestAlert.ringInstead(endAt: endAt) }
                MikeRestRinger.letGo()
            }
        }
        pendingEnd = endAt
        pending = item
        queue.asyncAfter(deadline: .now() + (endAt - now) / 1000, execute: item)
    }

    static func play(tone: String?, volume: Double, endAt: Double?, completion: @escaping (Bool) -> Void) {
        queue.async {
            // The native deadline and JS zero crossing race on the same serial
            // queue. Only a successful start consumes this deadline.
            if let endAt, playedEnd == endAt || MikeRestAlert.systemOwnsBell(endAt: endAt)
                || Date().timeIntervalSince1970 * 1000 - endAt > 1500 {
                completion(true)
                return
            }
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
                do {
                    do {
                        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers, .duckOthers])
                    } catch {
                        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
                    }
                    try session.setActive(true)
                } catch {
                    if player == nil { releaseSession() }
                    completion(false)
                    return
                }
            }
            // Choosing between sounds: the new one replaces the one still ringing.
            player?.stop()
            next.volume = Float(min(max(volume, 0), 1))
            player = next
            guard next.prepareToPlay(), next.play() else {
                player = nil
                if !MikeSpeechPlugin.isListening { releaseSession() }
                completion(false)
                return
            }
            if let endAt { playedEnd = endAt }
            completion(true)
            queue.asyncAfter(deadline: .now() + next.duration + 0.1) {
                // A second chime took over: it hands the session back.
                guard player === next else { return }
                player = nil
                // Also covers dictation that ended while the chime was playing.
                guard !MikeSpeechPlugin.isListening else { return }
                // A preview can end after the person left Mike with a rest running.
                if MikeRestRinger.isHolding { MikeRestRinger.mixOnly() } else { releaseSession() }
            }
        }
    }
}

// MARK: - Rest end off screen

/// Keeps Mike awake while a rest runs off screen, so MikeRestChime can ring it.
///
/// iOS mutes a notification's sound with the silent switch, and time-sensitive
/// alerts do not change that. From the moment Mike leaves the screen until the
/// rest ends, a silent loop plays under other audio (the `audio` background
/// mode) without lowering it. A second before the end the notification loses its
/// sound, so nothing rings twice. If iOS stopped the loop meanwhile (a phone
/// call), the notification keeps its sound and rings instead.
///
/// Main thread only.
enum MikeRestRinger {
    private static var silence: AVAudioPlayer?
    private static var quiet: DispatchWorkItem?

    static var isHolding: Bool { silence != nil }

    static func mixOnly() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
    }

    /// A rest started, moved or ended, possibly while Mike is off screen (heart strap, Watch).
    static func restChanged() {
        guard MikeRestChime.pendingEnd > 0 else { return letGo() }
        if isHolding || inBackground { hold() }
    }

    /// Called as Mike leaves the screen, while it may still start audio.
    static func hold() {
        let end = MikeRestChime.pendingEnd
        let left = end / 1000 - Date().timeIntervalSince1970
        // Dictation owns the session while it listens.
        guard end > 0, left > 0, !MikeSpeechPlugin.isListening else { return }
        if silence == nil {
            guard let loop = try? AVAudioPlayer(data: silentSecond) else { return }
            if !MikeRestChime.isPlaying { mixOnly() }
            loop.numberOfLoops = -1
            guard (try? AVAudioSession.sharedInstance().setActive(true)) != nil, loop.play() else {
                if !MikeRestChime.isPlaying { MikeRestChime.releaseSession() }
                return
            }
            silence = loop
        }
        quiet?.cancel()
        let item = DispatchWorkItem {
            guard silence?.isPlaying == true, inBackground else { return }
            MikeRestAlert.mute(endAt: end)
        }
        quiet = item
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, left - 1), execute: item)
    }

    static func letGo() {
        quiet?.cancel()
        quiet = nil
        guard let loop = silence else { return }
        silence = nil
        loop.stop()
        // The chime hands the session back itself when it is the one playing.
        guard !MikeRestChime.isPlaying, !MikeSpeechPlugin.isListening else { return }
        MikeRestChime.releaseSession()
    }

    private static var inBackground: Bool {
        MainActor.assumeIsolated { UIApplication.shared.applicationState == .background }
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
