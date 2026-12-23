import AVFoundation
import Capacitor
import Foundation
import Speech

/// Mike — on-device / Apple Speech recognition bridge for voice food logging.
///
/// Web contract: `src/lib/nativeSpeech.ts`
///   - `availability({ locale? })` -> `{ available, onDeviceSupported, speechStatus, micStatus }`
///   - `requestPermission()` -> `{ granted, speechStatus, micStatus }`
///   - `startListening({ locale?, preferOnDevice? })` -> `{ started, onDevice }`
///   - `stopListening()` -> `{ text }`
///   - `cancelListening()` -> `{ cancelled: true }`
///   - Event `"transcript"` -> `{ text, isFinal }`
///   - Event `"speechError"` -> `{ code, message }`
@objc(MikeSpeechPlugin)
public final class MikeSpeechPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeSpeechPlugin"
    public let jsName = "MikeSpeech"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startListening", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopListening", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelListening", returnType: CAPPluginReturnPromise),
    ]

    /// True while dictation holds the audio session; the rest chime leaves the session alone then.
    static private(set) var isListening = false
    private let audioEngine = AVAudioEngine()
    private var isTapInstalled = false
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var latestTranscript: String = ""
    private var pendingStopCall: CAPPluginCall?
    private var stopFallbackWork: DispatchWorkItem?
    private var isCancelled = false
    private var sessionGeneration = 0

    deinit {
        teardownAudio(cancelTask: true, deactivateSession: true)
    }

    // MARK: - Plugin methods

    @objc func availability(_ call: CAPPluginCall) {
        let localeId = call.getString("locale")?.trimmingCharacters(in: .whitespacesAndNewlines)
        let locale = (localeId?.isEmpty == false) ? Locale(identifier: localeId!) : Locale.current
        let recognizer = SFSpeechRecognizer(locale: locale)
        call.resolve([
            "available": recognizer?.isAvailable ?? false,
            "onDeviceSupported": recognizer?.supportsOnDeviceRecognition ?? false,
            "speechStatus": speechStatusString(SFSpeechRecognizer.authorizationStatus()),
            "micStatus": micStatusString(),
        ])
    }

    @objc func requestPermission(_ call: CAPPluginCall) {
        SFSpeechRecognizer.requestAuthorization { speechStatus in
            AVAudioSession.sharedInstance().requestRecordPermission { micGranted in
                DispatchQueue.main.async {
                    let granted = speechStatus == .authorized && micGranted
                    call.resolve([
                        "granted": granted,
                        "speechStatus": self.speechStatusString(speechStatus),
                        "micStatus": micGranted ? "granted" : "denied",
                    ])
                }
            }
        }
    }

    @objc func startListening(_ call: CAPPluginCall) {
        let localeId = call.getString("locale")?.trimmingCharacters(in: .whitespacesAndNewlines)
        let locale = (localeId?.isEmpty == false) ? Locale(identifier: localeId!) : Locale.current
        let preferOnDevice = call.getBool("preferOnDevice") ?? true

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }

            guard SFSpeechRecognizer.authorizationStatus() == .authorized else {
                call.reject("Speech recognition permission has not been granted.", "PERMISSION_DENIED")
                return
            }
            guard AVAudioSession.sharedInstance().recordPermission == .granted else {
                call.reject("Microphone permission has not been granted.", "PERMISSION_DENIED")
                return
            }
            guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
                call.reject("Speech recognition is not available right now.", "UNAVAILABLE")
                return
            }

            if call.getBool("requireOnDevice") == true && !recognizer.supportsOnDeviceRecognition {
                call.reject("On-device dictation unavailable.", "UNAVAILABLE")
                return
            }

            // Clean up any previous listening session before starting a fresh one.
            self.teardownAudio(cancelTask: true, deactivateSession: false)
            self.resolvePendingStopCall()
            self.latestTranscript = ""
            self.isCancelled = false

            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(
                    .playAndRecord,
                    mode: .measurement,
                    options: [.duckOthers, .defaultToSpeaker, .allowBluetoothHFP]
                )
                try session.setActive(true, options: .notifyOthersOnDeactivation)
                Self.isListening = true
            } catch {
                MikeRestChime.releaseSession()
                call.reject("Could not open the microphone audio session.", "AUDIO_SESSION_FAILED")
                return
            }

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            if preferOnDevice && recognizer.supportsOnDeviceRecognition {
                request.requiresOnDeviceRecognition = true
            }
            if #available(iOS 16.0, *) {
                request.addsPunctuation = true
            }

            let inputNode = self.audioEngine.inputNode
            let recordingFormat = inputNode.outputFormat(forBus: 0)
            guard recordingFormat.sampleRate > 0, recordingFormat.channelCount > 0 else {
                self.teardownAudio(cancelTask: true, deactivateSession: true)
                call.reject("No active microphone input format is available.", "AUDIO_UNAVAILABLE")
                return
            }

            inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { buffer, _ in
                request.append(buffer)
            }
            self.isTapInstalled = true

            self.audioEngine.prepare()
            do {
                try self.audioEngine.start()
            } catch {
                self.teardownAudio(cancelTask: true, deactivateSession: true)
                call.reject("Could not start audio capture.", "AUDIO_START_FAILED")
                return
            }

            self.recognitionRequest = request
            let generation = self.sessionGeneration
            self.recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self else { return }
                    guard self.sessionGeneration == generation else { return }
                    if let result {
                        let transcript = result.bestTranscription.formattedString
                        if !transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            self.latestTranscript = transcript
                        }
                        if !self.isCancelled {
                            self.notifyListeners("transcript", data: [
                                "text": transcript,
                                "isFinal": result.isFinal,
                            ])
                        }
                        if result.isFinal {
                            self.finishActiveRecognition(deactivateSession: true)
                        }
                        return
                    }

                    if let error {
                        if !self.isCancelled && self.pendingStopCall == nil {
                            self.notifyListeners("speechError", data: [
                                "code": "RECOGNITION_FAILED",
                                "message": error.localizedDescription,
                            ])
                        }
                        self.finishActiveRecognition(deactivateSession: true)
                    }
                }
            }

            call.resolve([
                "started": true,
                "onDevice": request.requiresOnDeviceRecognition,
            ])
        }
    }

    @objc func stopListening(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.stopAudioCaptureOnly()

            if self.recognitionTask == nil {
                let text = self.latestTranscript.trimmingCharacters(in: .whitespacesAndNewlines)
                self.teardownAudio(cancelTask: false, deactivateSession: true)
                self.resolvePendingStopCall()
                call.resolve(["text": text])
                return
            }

            self.stopFallbackWork?.cancel()
            self.resolvePendingStopCall()
            self.pendingStopCall = call
            let generation = self.sessionGeneration
            let work = DispatchWorkItem { [weak self] in
                guard let self else { return }
                guard self.sessionGeneration == generation else { return }
                self.finishActiveRecognition(deactivateSession: true)
            }
            self.stopFallbackWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
        }
    }

    @objc func cancelListening(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.isCancelled = true
            self.teardownAudio(cancelTask: true, deactivateSession: true)
            self.resolvePendingStopCall()
            self.latestTranscript = ""
            call.resolve(["cancelled": true])
        }
    }

    // MARK: - Helpers

    private func stopAudioCaptureOnly() {
        if audioEngine.isRunning {
            audioEngine.stop()
        }
        removeTapIfNeeded()
        recognitionRequest?.endAudio()
    }

    private func finishActiveRecognition(deactivateSession: Bool) {
        teardownAudio(cancelTask: false, deactivateSession: deactivateSession)
        resolvePendingStopCall()
    }

    private func resolvePendingStopCall() {
        guard let stopCall = pendingStopCall else { return }
        pendingStopCall = nil
        let text = latestTranscript.trimmingCharacters(in: .whitespacesAndNewlines)
        stopCall.resolve(["text": isCancelled ? "" : text])
    }

    private func removeTapIfNeeded() {
        guard isTapInstalled else { return }
        isTapInstalled = false
        audioEngine.inputNode.removeTap(onBus: 0)
    }

    private func teardownAudio(cancelTask: Bool, deactivateSession: Bool) {
        Self.isListening = false
        sessionGeneration += 1
        stopFallbackWork?.cancel()
        stopFallbackWork = nil

        if audioEngine.isRunning {
            audioEngine.stop()
        }
        removeTapIfNeeded()
        recognitionRequest?.endAudio()
        if cancelTask {
            recognitionTask?.cancel()
        } else {
            recognitionTask?.finish()
        }
        recognitionRequest = nil
        recognitionTask = nil

        // Leaving .playAndRecord behind would interrupt music at the next sound.
        // A chime that is still ringing releases the session itself.
        if deactivateSession && !MikeRestChime.isPlaying {
            MikeRestChime.releaseSession()
        }
    }

    private func speechStatusString(_ status: SFSpeechRecognizerAuthorizationStatus) -> String {
        switch status {
        case .authorized:
            return "authorized"
        case .denied:
            return "denied"
        case .restricted:
            return "restricted"
        case .notDetermined:
            return "notDetermined"
        @unknown default:
            return "notDetermined"
        }
    }

    private func micStatusString() -> String {
        switch AVAudioSession.sharedInstance().recordPermission {
        case .granted:
            return "granted"
        case .denied:
            return "denied"
        case .undetermined:
            return "undetermined"
        @unknown default:
            return "undetermined"
        }
    }
}
