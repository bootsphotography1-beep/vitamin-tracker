import CoreBluetooth
import Foundation
import UIKit

/// Mike — Bluetooth heart rate strap engine (CoreBluetooth), iOS.
///
/// Owns the central manager, the connection lifecycle and the workout set
/// recorder. A singleton because iOS can relaunch Mike in the background for
/// Bluetooth with no web view and no plugin: the engine must keep logging sets
/// while the phone is locked. All state lives on the main queue, where the
/// manager and its delegates run, so plugin calls and CoreBluetooth callbacks
/// are serialized against each other.
///
/// The central manager is created lazily on the first scan, connect or
/// resumeAtLaunch, so the Bluetooth prompt can only come from those calls.
/// No bpm value, device name or id is ever logged.
final class HeartStrapEngine: NSObject {
    static let shared = HeartStrapEngine()

    /// Events for the plugin bridge: device, status, heartRate, setsChanged.
    /// Nil when no web view exists (background launch); the recorder still runs.
    var onEvent: ((String, [String: Any]) -> Void)?

    /// Result of an engine operation. A nil code means success; otherwise the
    /// code and message are the plugin bridge's rejection.
    typealias Completion = (_ code: String?, _ message: String?) -> Void

    /// Bluetooth heart rate service and its measurement characteristic.
    private static let heartRateService = CBUUID(string: "180D")
    private static let heartRateMeasurement = CBUUID(string: "2A37")
    private static let connectTimeout: TimeInterval = 15
    private static let restoreIdentifier = "com.bootsphotography.Mike.heart-strap"
    /// Scan cadence: the radio is restarted this often while scanning, so a
    /// band that advertised before its name was known (or whose broadcast is
    /// toggled on mid-scan) is re-seen, without the battery cost of
    /// CBCentralManagerScanOptionAllowDuplicatesKey.
    private static let scanRestartInterval: TimeInterval = 5
    /// After this long, in the foreground only, the scan alternates between
    /// (checked at each restart, so the first unfiltered pass starts at ~5 s,
    /// before the sheet's "Don't see yours?" help at 8 s)
    /// filtered and unfiltered, and accepts only heart-rate or known-brand
    /// advertisements (see WearableScanMatcher). It does so even when something
    /// was found: a nearby WHOOP must not hide a Fitbit Air.
    private static let unfilteredScanAfter: TimeInterval = 4
    /// Native scan cap: if JS died the scan must not run forever.
    private static let scanCap: TimeInterval = 60
    /// How long a reconnect fallback scan runs before retrieval is tried again.
    private static let autoScanDuration: TimeInterval = 8
    /// While iOS shows its pairing prompt, the first notify subscription can
    /// fail with an authentication error; retry this many times before failing.
    /// Together they stay inside connectTimeout but leave time to tap Pair.
    private static let maxNotifyAuthRetries = 5
    private static let notifyAuthRetryDelay: TimeInterval = 2
    /// A connected strap silent for this long is subscribed to again.
    private static let silenceInterval: TimeInterval = 20
    private static let maxResubscribes = 3

    enum StrapState: String {
        case idle
        case scanning
        case connecting
        case connected
        case disconnected
        case denied
        case unavailable
        case error
    }

    // MARK: - Connection state (main queue only)

    /// Created lazily on the first scan, connect or resumeAtLaunch — never at
    /// init — so the Bluetooth prompt can only come from those calls.
    private var central: CBCentralManager?
    private var state: StrapState = .idle
    /// Peripherals seen this session, keyed by identifier string.
    private var discovered: [String: CBPeripheral] = [:]
    /// What was last emitted per id during the current scan, so a scan
    /// restart re-emits only when the name improves and never spams JS.
    private var emitted: [String: (name: String?, nameOnly: Bool)] = [:]
    /// The peripheral of the current (or last) connect attempt.
    private var activePeripheral: CBPeripheral?
    /// The connect promise waiting for setup to finish.
    private var pendingConnectCompletion: Completion?
    /// Monotonic token identifying the current connect attempt, so a stale
    /// timeout cannot settle a newer attempt.
    private var connectToken = 0
    /// A remembered id queued while the manager state is still unknown.
    private var pendingConnectId: String?
    private var lastMessage: String?
    /// Set by scan, cleared by stopScan/disconnect; honoured on poweredOn.
    private var wantsScan = false
    /// A short scan for a wanted strap that could not be retrieved (reconnect
    /// fallback). Independent of wantsScan so it never drives the sheet state.
    private var autoScan = false
    private var autoScanToken = 0
    /// Monotonic token for the current scan session; the restart and cap timers
    /// check it, so a stopped scan cannot restart itself.
    private var scanToken = 0
    private var scanStartedAt: TimeInterval = 0
    /// True while the radio runs the unfiltered fallback scan.
    private var unfilteredScanActive = false
    private var scanRestartWork: DispatchWorkItem?
    private var scanCapWork: DispatchWorkItem?
    /// Backoff for retrying a wanted strap after a failed connect/setup.
    private var retryBackoff = RetryBackoff()
    /// Backoff for the reconnect fallback scan when nothing could be retrieved.
    private var reconnectScanBackoff = RetryBackoff()
    /// Notify subscriptions retried while iOS shows its pairing prompt.
    private var notifyAuthRetries = 0
    /// When the last heart rate packet (or the subscription) arrived, in
    /// seconds, and the attempts to revive a connection that went silent.
    private var lastPacketAt: TimeInterval = 0
    private var silenceToken = 0
    private var resubscribeAttempts = 0
    /// True between switching notifications off and on again for a resubscribe.
    private var resubscribing = false

    // MARK: - Auto-reconnect and workout state

    /// The strap to stay connected to. Set once a connection reaches
    /// "connected", or when a workout arms its strap; cleared only by
    /// disconnect, a different connect, or setWorkout(nil) without a JS lease.
    private var wantedId: String?
    /// True while JS holds a connect lease (connect() without a matching
    /// disconnect()). setWorkout(nil) keeps wantedId when a JS lease is active.
    private var jsConnectLease = false
    /// Peripherals iOS restored at launch, adopted in poweredOn. Every
    /// CBPeripheral becomes invalid after a power cycle or reset, so restored
    /// peripherals must be retrieved again rather than reused across one.
    private var restoredPeripherals: [CBPeripheral] = []

    // MARK: - Recorder and reading gate

    /// The workout set recorder. Persisted as Data under "mike.workoutSets.v1"
    /// in UserDefaults.standard — readable while the phone is locked after the
    /// first unlock, which is exactly when background Bluetooth runs.
    private lazy var recorder: WorkoutSetRecorder = {
        let key = "mike.workoutSets.v1"
        return WorkoutSetRecorder(
            load: { UserDefaults.standard.data(forKey: key) },
            save: { UserDefaults.standard.set($0, forKey: key) }
        )
    }()

    /// Discards the backlog iOS delivers in one burst after a suspension;
    /// a 2A37 packet has no timestamp of its own. Reset on disconnect so a
    /// fresh connection starts clean.
    private var gate = HeartRateReadingGate()

    private override init() {
        super.init()
        // Scanning stops in the background (battery) and resumes on foreground
        // if it is still wanted. The connection itself is untouched.
        NotificationCenter.default.addObserver(self, selector: #selector(handleDidEnterBackground),
                                               name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(handleWillEnterForeground),
                                               name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @objc private func handleDidEnterBackground() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.scanToken += 1
            self.stopScanningRadio()
        }
    }

    @objc private func handleWillEnterForeground() {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.wantsScan, let central = self.central, central.state == .poweredOn else { return }
            self.beginScan()
        }
    }

    // MARK: - Launch

    /// Called from AppDelegate.didFinishLaunching. When the recorder restored
    /// an armed workout and Bluetooth is allowed always, create the manager
    /// right away so iOS can restore the connection. Never prompts: at
    /// .allowedAlways the permission was already granted. Skips a stale
    /// workout so a forgotten session does not drain the battery.
    func resumeAtLaunch() {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let workout = recorder.workout else { return }
        guard !recorder.isStale(now: nowMs()) else { return }
        guard CBManager.authorization == .allowedAlways else { return }
        wantedId = workout.strapId
        _ = ensureCentral()
        // centralManager(_:willRestoreState:) and centralManagerDidUpdateState
        // finish the connection from here.
    }

    // MARK: - Workout bridge

    /// Replaces the armed workout. A nil workout disarms and clears everything
    /// persisted. Connection handling stays with connect/disconnect, but a nil
    /// workout clears wantedId unless JS holds a connect lease.
    func setWorkout(_ workout: NativeWorkout?, completion: @escaping Completion) {
        dispatchPrecondition(condition: .onQueue(.main))
        recorder.setWorkout(workout, now: nowMs())
        if let workout {
            wantedId = workout.strapId
            // A different strap: drop the old connection so the new one can
            // be established.
            if let active = activePeripheral, active.identifier.uuidString != workout.strapId {
                releasePeripheral()
            }
            // Coming back to a workout whose strap was let go (see checkStale)
            // connects again. Never prompts.
            if activePeripheral == nil, CBManager.authorization == .allowedAlways {
                let manager = ensureCentral()
                if manager.state == .poweredOn { reconnect(to: workout.strapId, central: manager) }
            }
        } else if !jsConnectLease, wantedId != nil {
            // Connected by a background launch only, and nothing needs it now.
            disconnectFully()
        }
        // JS owns the rest alert while it runs: it schedules after every change.
        completion(nil, nil)
    }

    /// The unacknowledged detected sets, oldest first, and the restEnd a new
    /// effort ended early (0 when none).
    func detectedSets() -> (sets: [[String: Any]], endedRest: Double) {
        dispatchPrecondition(condition: .onQueue(.main))
        let sets = recorder.sets.map { set -> [String: Any] in
            ["id": set.id, "draftId": set.draftId, "rowId": set.rowId, "at": set.at]
        }
        return (sets, recorder.endedRest)
    }

    func setKeepAwake(_ on: Bool) {
        dispatchPrecondition(condition: .onQueue(.main))
        MainActor.assumeIsolated { UIApplication.shared.isIdleTimerDisabled = on }
    }

    // MARK: - Plugin methods
    // The plugin hops to the main queue before calling these, so they run
    // serialized against the CoreBluetooth delegates.

    func scan(completion: @escaping Completion) {
        dispatchPrecondition(condition: .onQueue(.main))
        if authorizationDenied() {
            setState(.denied, message: "Bluetooth access is denied for Mike.")
            completion(nil, nil)
            return
        }
        wantsScan = true
        let manager = ensureCentral()
        switch manager.state {
        case .poweredOn:
            beginScan()
        case .poweredOff, .unsupported, .resetting:
            wantsScan = false
            setState(.unavailable, message: "Bluetooth is not available right now.")
        default:
            // Unknown or unauthorized: centralManagerDidUpdateState decides.
            break
        }
        completion(nil, nil)
    }

    func stopScan(completion: @escaping Completion) {
        dispatchPrecondition(condition: .onQueue(.main))
        haltScanSession()
        if state == .scanning {
            setState(.idle)
        }
        completion(nil, nil)
    }

    func connect(id: String, completion: @escaping Completion) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let uuid = UUID(uuidString: id) else {
            completion("INVALID_ARGUMENT", "A peripheral id is required.")
            return
        }
        if authorizationDenied() {
            setState(.denied, message: "Bluetooth access is denied for Mike.")
            completion("DENIED", "Bluetooth access is denied.")
            return
        }
        jsConnectLease = true
        // Another strap: only its own success or an armed workout makes it wanted.
        if wantedId != id { wantedId = recorder.workout?.strapId == id ? id : nil }
        let manager = ensureCentral()
        switch manager.state {
        case .poweredOff, .unsupported, .resetting:
            setState(.unavailable, message: "Bluetooth is not available right now.")
            completion("UNAVAILABLE", "Bluetooth is not available right now.")
            return
        case .unauthorized:
            setState(.denied, message: "Bluetooth access is denied for Mike.")
            completion("DENIED", "Bluetooth access is denied.")
            return
        case .unknown:
            // Never retrieve or scan while the state is unknown; queue the
            // remembered id until the manager reports poweredOn.
            queueConnect(id: id, completion: completion)
            return
        default:
            break
        }
        startConnect(uuid: uuid, id: id, completion: completion)
    }

    func disconnect(completion: @escaping Completion) {
        dispatchPrecondition(condition: .onQueue(.main))
        haltScanSession()
        jsConnectLease = false
        wantedId = nil
        releasePeripheral()
        rejectPendingConnect("The strap was disconnected.", "DISCONNECTED")
        if state == .scanning {
            setState(.idle)
        } else {
            setState(.disconnected)
        }
        completion(nil, nil)
    }

    func getStatus() -> [String: Any] {
        dispatchPrecondition(condition: .onQueue(.main))
        return statusPayload()
    }

    // MARK: - Connect flow

    /// Holds a remembered id until the manager is poweredOn.
    private func queueConnect(id: String, completion: @escaping Completion) {
        rejectPendingConnect("Replaced by a newer connect request.", "REPLACED")
        pendingConnectId = id
        pendingConnectCompletion = completion
        connectToken += 1
        setState(.connecting)
        armConnectTimeout(token: connectToken, id: id)
    }

    private func startConnect(uuid: UUID, id: String, completion: @escaping Completion) {
        // Already connected to this strap: report connected and finish.
        if let active = activePeripheral, active.identifier == uuid, state == .connected {
            setState(.connected, peripheral: active)
            completion(nil, nil)
            return
        }
        if pendingConnectCompletion != nil {
            rejectPendingConnect("Replaced by a newer connect request.", "REPLACED")
        }
        pendingConnectCompletion = nil
        pendingConnectId = nil
        haltScanSession()
        notifyAuthRetries = 0
        let manager = ensureCentral()
        if activePeripheral?.identifier != uuid { releasePeripheral() }
        // A remembered id comes back from the system without a scan; connected
        // peripherals are checked first.
        let peripheral: CBPeripheral
        if let already = manager.retrieveConnectedPeripherals(withServices: [Self.heartRateService])
            .first(where: { $0.identifier == uuid }) {
            peripheral = already
        } else if let found = discovered[id] {
            peripheral = found
        } else if let retrieved = manager.retrievePeripherals(withIdentifiers: [uuid]).first {
            discovered[id] = retrieved
            peripheral = retrieved
        } else {
            setState(.unavailable, message: "That strap was not found. Scan again.")
            completion("NOT_FOUND", "The strap was not found. Scan first.")
            return
        }

        peripheral.delegate = self
        activePeripheral = peripheral
        pendingConnectId = nil
        pendingConnectCompletion = completion
        connectToken += 1
        // First-time pairing keeps the 15 s timeout with error status and
        // rejection. A reconnect or the armed workout's strap has no timeout:
        // the pending connect stays alive in the background.
        armConnectTimeout(token: connectToken, id: id)
        setState(.connecting, peripheral: peripheral)
        if peripheral.state == .connected {
            peripheral.discoverServices([Self.heartRateService])
        } else {
            manager.connect(peripheral, options: nil)
        }
    }

    /// A connect promise settles exactly once: on timeout, cancel, replacement,
    /// denial, power change, notify failure or disconnect. First-time pairing
    /// gives up on timeout; a reconnect keeps the pending connect alive.
    private func armConnectTimeout(token: Int, id: String) {
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.connectTimeout) { [weak self] in
            // No waiting promise means the attempt already ended, usually in success.
            guard let self, self.connectToken == token,
                  let completion = self.pendingConnectCompletion else { return }
            // Asked now, not when armed: a workout can start during the attempt.
            if self.wantedId != id {
                self.pendingConnectCompletion = nil
                self.pendingConnectId = nil
                self.releasePeripheral()
                self.setState(.error, message: "Connecting to the strap timed out.")
                completion("TIMEOUT", "Connecting to the strap timed out.")
            } else {
                // The promise settles but the pending connect stays: iOS keeps
                // it alive in the background with no timeout of its own.
                self.pendingConnectCompletion = nil
                completion("TIMEOUT", "Connecting to the strap timed out.")
                // Status stays "connecting".
            }
        }
    }

    private func rejectPendingConnect(_ message: String, _ code: String) {
        guard let completion = pendingConnectCompletion else { return }
        pendingConnectCompletion = nil
        pendingConnectId = nil
        completion(code, message)
    }

    // MARK: - State and events

    /// Created with the restore identifier so iOS can relaunch Mike for
    /// Bluetooth and hand the peripheral back. Lazily on first use so the
    /// permission prompt only comes from scan, connect or resumeAtLaunch.
    private func ensureCentral() -> CBCentralManager {
        if let central { return central }
        let manager = CBCentralManager(
            delegate: self,
            queue: .main,
            options: [CBCentralManagerOptionRestoreIdentifierKey: Self.restoreIdentifier]
        )
        central = manager
        return manager
    }

    private func authorizationDenied() -> Bool {
        CBManager.authorization == .denied || CBManager.authorization == .restricted
    }

    /// True while any scan is wanted: the sheet's scan or a reconnect fallback.
    private var scanningRequested: Bool { wantsScan || autoScan }

    /// Starts a fresh scan session: radio, restart cadence and the native cap.
    /// A fresh scan re-reports every device; restarts within one session do not.
    private func beginScan() {
        guard scanningRequested, let central, central.state == .poweredOn else { return }
        scanToken += 1
        let token = scanToken
        scanStartedAt = Date().timeIntervalSince1970
        unfilteredScanActive = false
        emitted.removeAll()
        startScanRadio(central: central, unfiltered: false)
        reportConnectedPeripherals(central: central)
        if [.idle, .disconnected, .error, .unavailable].contains(state) {
            setState(.scanning)
        }
        armScanCap(token: token)
        armScanRestart(token: token)
    }

    /// (Re)starts the radio. Restarting on a cadence instead of using
    /// CBCentralManagerScanOptionAllowDuplicatesKey lets a band that advertised
    /// before its name was known be re-seen, at a modest cost to the battery.
    private func startScanRadio(central: CBCentralManager, unfiltered: Bool) {
        if central.isScanning { central.stopScan() }
        unfilteredScanActive = unfiltered
        central.scanForPeripherals(withServices: unfiltered ? nil : [Self.heartRateService], options: nil)
    }

    /// Stops the radio and cancels the scan timers.
    private func stopScanningRadio() {
        scanRestartWork?.cancel()
        scanRestartWork = nil
        scanCapWork?.cancel()
        scanCapWork = nil
        if central?.isScanning == true { central?.stopScan() }
    }

    /// Ends the scan session: both scan flags, the session token and the radio.
    private func haltScanSession() {
        wantsScan = false
        autoScan = false
        scanToken += 1
        stopScanningRadio()
    }

    /// Restarts the radio on a cadence while scanning and re-reports the
    /// system-connected peripherals. After ~5 s, in the foreground only,
    /// alternates with an unfiltered scan so a band that keeps 180D out of its
    /// primary advertisement can still be seen.
    private func armScanRestart(token: Int) {
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.scanToken == token, self.scanningRequested,
                  let central = self.central, central.state == .poweredOn else { return }
            let foreground = MainActor.assumeIsolated { UIApplication.shared.applicationState != .background }
            let filteredHadItsTurn = Date().timeIntervalSince1970 - self.scanStartedAt >= Self.unfilteredScanAfter
            let unfiltered = foreground && filteredHadItsTurn && !self.unfilteredScanActive
            self.startScanRadio(central: central, unfiltered: unfiltered)
            self.reportConnectedPeripherals(central: central)
            self.armScanRestart(token: token)
        }
        scanRestartWork?.cancel()
        scanRestartWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.scanRestartInterval, execute: work)
    }

    /// Native cap: if JS died the scan must not run forever.
    private func armScanCap(token: Int) {
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.scanToken == token else { return }
            self.haltScanSession()
            if self.state == .scanning {
                self.setState(.idle)
            }
        }
        scanCapWork?.cancel()
        scanCapWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.scanCap, execute: work)
    }

    /// A band already connected to this iPhone (by the WHOOP app, Google
    /// Health or another HR app) usually stops advertising, so scanning alone
    /// never shows it. Report the system-connected heart rate peripherals too.
    private func reportConnectedPeripherals(central: CBCentralManager) {
        for peripheral in central.retrieveConnectedPeripherals(withServices: [Self.heartRateService]) {
            reportDiscovered(peripheral, advertisementData: nil)
        }
    }

    /// Reports one discovered peripheral to JS: once per scan session, and
    /// again when its name improves (peripheral.name wins over the
    /// advertisement's local name, which is the fallback while the name is
    /// still unknown). During an unfiltered fallback scan, only heart rate
    /// advertisements, documented brand names and scales are accepted.
    private func reportDiscovered(_ peripheral: CBPeripheral, advertisementData: [String: Any]?) {
        let id = peripheral.identifier.uuidString
        let advertisedName = advertisementData?[CBAdvertisementDataLocalNameKey] as? String
        let effectiveName = peripheral.name ?? advertisedName
        var nameOnly = false
        var unsupported: String?
        if unfilteredScanActive, let advertisementData {
            let uuids = Self.advertisedServiceUUIDs(in: advertisementData)
            var verdict = WearableScanMatcher.match(serviceUUIDs: uuids, name: effectiveName)
            // iOS caches a renamed band's own name; its broadcast may still
            // carry the brand, so try both before dropping it.
            if verdict == .none, let advertisedName {
                verdict = WearableScanMatcher.match(serviceUUIDs: uuids, name: advertisedName)
            }
            switch verdict {
            case .heartRate: break
            case .brandNameOnly: nameOnly = true
            case .unsupportedScale: unsupported = "scale"
            case .none: return
            }
        }
        let previous = emitted[id]
        // Once seen with the heart rate service, a later packet without it
        // (scan responses differ) must not mark the strap as unverified.
        if previous?.nameOnly == false { nameOnly = false }
        discovered[id] = peripheral
        // Re-emit on first sight and when the name improves or the nameOnly
        // flag changes; never on a downgrade, so a restart cannot spam JS.
        let improved = effectiveName != nil && previous?.name != effectiveName
        guard previous == nil || improved || previous?.nameOnly != nameOnly else { return }
        let reportedName = effectiveName ?? previous?.name
        emitted[id] = (reportedName, nameOnly)
        var payload: [String: Any] = ["id": id, "name": reportedName ?? "Heart rate monitor"]
        if nameOnly { payload["nameOnly"] = true }
        if let unsupported { payload["unsupported"] = unsupported }
        onEvent?("device", payload)
    }

    /// The service UUIDs an advertisement carries, across the primary, overflow
    /// and solicited lists, as strings for the Foundation-only matcher.
    private static func advertisedServiceUUIDs(in advertisementData: [String: Any]) -> [String] {
        var uuids: [String] = []
        for key in [CBAdvertisementDataServiceUUIDsKey,
                    CBAdvertisementDataOverflowServiceUUIDsKey,
                    CBAdvertisementDataSolicitedServiceUUIDsKey] {
            if let list = advertisementData[key] as? [CBUUID] {
                uuids.append(contentsOf: list.map { $0.uuidString })
            }
        }
        return uuids
    }

    private func setState(_ newState: StrapState, peripheral: CBPeripheral? = nil, message: String? = nil) {
        if newState == .connected {
            if state != .connected {
                lastPacketAt = Date().timeIntervalSince1970
                resubscribeAttempts = 0
                resubscribing = false
                armSilenceCheck()
            }
        } else {
            resubscribing = false
        }
        state = newState
        if let peripheral { activePeripheral = peripheral }
        lastMessage = message
        onEvent?("status", statusPayload())
    }

    /// The status payload, with the state recomputed from the manager so it
    /// cannot disagree with the hardware (denied / powered off).
    private func statusPayload() -> [String: Any] {
        var effective = state
        if authorizationDenied() {
            effective = .denied
        } else if let central,
                  [.poweredOff, .unsupported, .resetting].contains(central.state),
                  [.scanning, .connecting, .connected].contains(effective) {
            effective = .unavailable
        }
        var payload: [String: Any] = ["state": effective.rawValue]
        if let peripheral = activePeripheral {
            payload["id"] = peripheral.identifier.uuidString
            if let name = peripheral.name { payload["name"] = name }
        } else if let pendingConnectId {
            payload["id"] = pendingConnectId
        }
        if let lastMessage { payload["message"] = lastMessage }
        return payload
    }

    /// A connect/setup failure: error status plus a rejected promise when a
    /// connect is still waiting.
    private func failSetup(_ peripheral: CBPeripheral, message: String) {
        guard peripheral === activePeripheral else { return }
        let id = peripheral.identifier.uuidString
        let wanted = wantedId == id
        setState(wanted ? .connecting : .error, peripheral: peripheral, message: message)
        rejectPendingConnect(message, "SETUP_FAILED")
        releasePeripheral()
        if wanted { retry(id) }
    }

    /// Tries a wanted strap again after a backoff delay (2 s growing to 60 s),
    /// not in a tight loop. The backoff resets when a connection succeeds.
    private func retry(_ id: String) {
        let delay = retryBackoff.next()
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.wantedId == id, self.state == .connecting,
                  let central = self.central, central.state == .poweredOn else { return }
            self.reconnect(to: id, central: central)
        }
    }

    /// Short scan for a wanted strap that could not be retrieved, e.g. a band
    /// connected to another app that does not advertise. Runs while the strap
    /// is still wanted, with backoff (2 s growing to 60 s), and connects as
    /// soon as the wanted id appears.
    private func scheduleReconnectScan(for id: String) {
        guard wantedId == id, activePeripheral == nil else { return }
        let delay = reconnectScanBackoff.next()
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.wantedId == id, self.activePeripheral == nil,
                  let central = self.central, central.state == .poweredOn else { return }
            // Never scan from the background: check again later instead.
            let background = MainActor.assumeIsolated { UIApplication.shared.applicationState == .background }
            if background {
                self.scheduleReconnectScan(for: id)
                return
            }
            self.autoScanToken += 1
            let token = self.autoScanToken
            self.autoScan = true
            // The sheet's own scan already runs the radio; just listen in.
            if !self.wantsScan { self.beginScan() }
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.autoScanDuration) { [weak self] in
                guard let self, self.autoScanToken == token else { return }
                self.autoScan = false
                if !self.wantsScan {
                    self.scanToken += 1
                    self.stopScanningRadio()
                }
                if self.wantedId == id, self.activePeripheral == nil, self.state == .connecting {
                    self.reconnect(to: id, central: central)
                }
            }
        }
    }

    private func releasePeripheral() {
        guard let peripheral = activePeripheral else { return }
        activePeripheral = nil
        peripheral.delegate = nil
        if central?.state == .poweredOn, peripheral.state != .disconnected {
            central?.cancelPeripheralConnection(peripheral)
        }
    }

    /// Full disconnect for a forgotten workout: clear wantedId so no
    /// auto-reconnect fires, then release the peripheral.
    private func disconnectFully() {
        wantedId = nil
        jsConnectLease = false
        releasePeripheral()
        gate.reset()
        recorder.connectionLost()
        setState(.disconnected)
    }

    private func nowMs() -> Double {
        (Date().timeIntervalSince1970 * 1000).rounded()
    }

    // MARK: - Heart rate packets

    /// Handles one 2A37 packet. The reading gate must accept the timestamp
    /// before anything else: iOS delivers a backlog in one burst after a
    /// suspension, and a 2A37 packet has no timestamp of its own.
    private func handleHeartRatePacket(_ data: Data, from peripheral: CBPeripheral) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral, state == .connected else { return }
        lastPacketAt = Date().timeIntervalSince1970
        resubscribeAttempts = 0
        guard let bpm = HeartRateMeasurement.bpm([UInt8](data)) else { return }
        let now = nowMs()
        guard gate.accept(at: now) else { return }
        onEvent?("heartRate", ["t": now, "bpm": bpm])
        guard let change = recorder.ingest(t: now, bpm: Double(bpm)) else {
            checkStale(now: now)
            return
        }
        switch change {
        case .set(_, let restEnd):
            onEvent?("setsChanged", [:])
            MikeRestAlert.set(endAt: restEnd, sound: recorder.workout?.restSound ?? true)
            if #available(iOS 17.0, *) { MikeWorkoutActivity.setRest(endAt: restEnd) }
        case .restEnded:
            onEvent?("setsChanged", [:])
            MikeRestAlert.set(endAt: 0, sound: recorder.workout?.restSound ?? true)
            if #available(iOS 17.0, *) { MikeWorkoutActivity.setRest(endAt: 0) }
        }
        checkStale(now: now)
    }

    /// A forgotten workout must not drain the battery: when the recorder is
    /// stale and the app is in the background, disconnect fully.
    private func checkStale(now: Double) {
        guard recorder.isStale(now: now) else { return }
        guard MainActor.assumeIsolated({ UIApplication.shared.applicationState == .background }) else { return }
        disconnectFully()
    }

    // MARK: - Silent connection

    /// Watches a connected strap that sends nothing. The subscription can be
    /// lost while the link stays up, so subscribe again a few times. Never
    /// disconnect here: a Fitbit can stop broadcasting once an app lets go.
    private func armSilenceCheck() {
        silenceToken += 1
        let token = silenceToken
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.silenceInterval) { [weak self] in
            guard let self, self.silenceToken == token, self.state == .connected,
                  let peripheral = self.activePeripheral else { return }
            let silent = Date().timeIntervalSince1970 - self.lastPacketAt >= Self.silenceInterval
            // Keep watching after the last attempt: readings can come back and
            // stop again, and each packet restores the attempts.
            if silent, self.resubscribeAttempts < Self.maxResubscribes {
                self.resubscribeAttempts += 1
                if let characteristic = self.measurement(of: peripheral) {
                    self.resubscribing = true
                    peripheral.setNotifyValue(false, for: characteristic)
                }
            }
            self.armSilenceCheck()
        }
    }

    private func measurement(of peripheral: CBPeripheral) -> CBCharacteristic? {
        peripheral.services?.first(where: { $0.uuid == Self.heartRateService })?
            .characteristics?.first(where: { $0.uuid == Self.heartRateMeasurement })
    }
}

// MARK: - CBCentralManagerDelegate

extension HeartStrapEngine: CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        dispatchPrecondition(condition: .onQueue(.main))
        switch central.state {
        case .poweredOn:
            // Finish a state restore: adopt the armed strap's peripheral and
            // cancel any others iOS handed back.
            if !restoredPeripherals.isEmpty {
                finishRestore(central: central)
            }
            if let id = pendingConnectId, let completion = pendingConnectCompletion,
               let uuid = UUID(uuidString: id) {
                startConnect(uuid: uuid, id: id, completion: completion)
            } else if let wantedId, activePeripheral == nil {
                // Auto-reconnect after a power cycle: every CBPeripheral becomes
                // invalid across a reset, so retrieve the strap again.
                reconnect(to: wantedId, central: central)
                // A scan can still be wanted while the reconnect runs; it must
                // not be skipped just because the state is .connecting.
                beginScan()
            } else {
                // Clear a stale failure and resume scanning if it was wanted.
                if state == .error || state == .unavailable || state == .denied {
                    setState(.idle)
                }
                beginScan()
            }
        case .unauthorized:
            haltScanSession()
            releasePeripheral()
            rejectPendingConnect("Bluetooth access is denied.", "DENIED")
            setState(.denied, message: "Bluetooth access is denied for Mike.")
        case .poweredOff, .unsupported, .resetting:
            // Bluetooth off or resetting: status unavailable but keep wantedId
            // so poweredOn can reconnect through retrievePeripherals.
            releasePeripheral()
            discovered.removeAll()
            emitted.removeAll()
            restoredPeripherals.removeAll()
            let wasScanning = scanningRequested
            haltScanSession()
            gate.reset()
            recorder.connectionLost()
            rejectPendingConnect("Bluetooth is not available right now.", "UNAVAILABLE")
            // The initial scan can still be waiting for the first power state.
            if wasScanning || [.scanning, .connecting, .connected].contains(state) {
                setState(.unavailable, message: "Bluetooth is not available right now.")
            }
        default:
            break
        }
    }

    /// Called when iOS relaunches Mike for Bluetooth, BEFORE poweredOn. Adopt
    /// the restored peripheral whose id is the armed strapId; touch no manager
    /// methods here — the manager is not ready yet.
    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let peripherals = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral]
        else { return }
        restoredPeripherals = peripherals
        guard let workout = recorder.workout,
              let uuid = UUID(uuidString: workout.strapId),
              let match = peripherals.first(where: { $0.identifier == uuid })
        else { return }
        match.delegate = self
        activePeripheral = match
        wantedId = workout.strapId
    }

    /// Finishes a state restore at poweredOn. willRestoreState already adopted
    /// the armed strap's peripheral (delegate, activePeripheral, wantedId);
    /// here we cancel every other restored peripheral and finish the
    /// connection: connected and already notifying -> connected; connected ->
    /// discoverServices (or characteristics when services are known); otherwise
    /// connect.
    private func finishRestore(central: CBCentralManager) {
        let restored = restoredPeripherals
        restoredPeripherals.removeAll()
        // Cancel the restored peripherals that were not adopted.
        for peripheral in restored where peripheral !== activePeripheral {
            central.cancelPeripheralConnection(peripheral)
        }
        guard let match = activePeripheral else { return }
        setState(.connecting, peripheral: match)
        if match.state == .connected {
            if isNotifying(match) {
                setState(.connected, peripheral: match)
                retryBackoff.reset()
                reconnectScanBackoff.reset()
                settlePendingConnect()
            } else if let service = match.services?.first(where: { $0.uuid == Self.heartRateService }) {
                match.discoverCharacteristics([Self.heartRateMeasurement], for: service)
            } else {
                match.discoverServices([Self.heartRateService])
            }
        } else {
            central.connect(match, options: nil)
        }
    }

    /// Reconnects to the armed workout's strap after a power cycle. Every
    /// CBPeripheral becomes invalid across a reset, so retrieve it again.
    private func reconnect(to strapId: String, central: CBCentralManager) {
        guard let uuid = UUID(uuidString: strapId) else { return }
        notifyAuthRetries = 0
        let peripheral: CBPeripheral
        if let already = central.retrieveConnectedPeripherals(withServices: [Self.heartRateService])
            .first(where: { $0.identifier == uuid }) {
            peripheral = already
        } else if let retrieved = central.retrievePeripherals(withIdentifiers: [uuid]).first {
            peripheral = retrieved
            discovered[strapId] = retrieved
        } else if let found = discovered[strapId] {
            // Seen during an earlier scan this session.
            peripheral = found
        } else {
            // Nothing to retrieve: fall back to a short scan for this id while
            // it is still wanted, with backoff so it is not a tight loop. The
            // state must say so: every retry checks for .connecting.
            if state != .connecting { setState(.connecting, message: "Reconnecting to the strap…") }
            scheduleReconnectScan(for: strapId)
            return
        }
        peripheral.delegate = self
        activePeripheral = peripheral
        setState(.connecting, peripheral: peripheral)
        if peripheral.state == .connected {
            peripheral.discoverServices([Self.heartRateService])
        } else {
            central.connect(peripheral, options: nil)
        }
    }

    private func isNotifying(_ peripheral: CBPeripheral) -> Bool {
        guard let service = peripheral.services?.first(where: { $0.uuid == Self.heartRateService }),
              let characteristic = service.characteristics?.first(where: { $0.uuid == Self.heartRateMeasurement })
        else { return false }
        return characteristic.isNotifying
    }

    private func settlePendingConnect() {
        guard let completion = pendingConnectCompletion else { return }
        pendingConnectCompletion = nil
        pendingConnectId = nil
        completion(nil, nil)
    }

    func centralManager(_ central: CBCentralManager,
                        didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any],
                        rssi RSSI: NSNumber) {
        dispatchPrecondition(condition: .onQueue(.main))
        // Gate on the scan being wanted, not on the connection state: while a
        // wanted strap is reconnecting (.connecting) the radio may still be
        // scanning, and those discoveries must not be dropped.
        guard scanningRequested else { return }
        reportDiscovered(peripheral, advertisementData: advertisementData)
        // A reconnect fallback scan that finds its wanted strap connects at once.
        let id = peripheral.identifier.uuidString
        if autoScan, id == wantedId, activePeripheral == nil {
            autoScanToken += 1
            autoScan = false
            if !wantsScan { stopScanningRadio() }
            reconnect(to: id, central: central)
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral, state == .connecting else { return }
        peripheral.delegate = self
        peripheral.discoverServices([Self.heartRateService])
    }

    func centralManager(_ central: CBCentralManager,
                        didFailToConnect peripheral: CBPeripheral,
                        error: Error?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral else { return }
        if let wantedId, wantedId == peripheral.identifier.uuidString {
            // Auto-reconnect: the strap is still wanted. Retry after 2 s, not
            // in a tight loop. iOS keeps a pending connect alive in the
            // background with no timeout.
            let id = peripheral.identifier.uuidString
            recorder.connectionLost()
            setState(.connecting, peripheral: peripheral, message: "Reconnecting to the strap…")
            rejectPendingConnect("Could not connect to the strap.", "CONNECT_FAILED")
            retry(id)
        } else {
            releasePeripheral()
            setState(.error, message: "Could not connect to the strap.")
            rejectPendingConnect("Could not connect to the strap.", "CONNECT_FAILED")
        }
    }

    func centralManager(_ central: CBCentralManager,
                        didDisconnectPeripheral peripheral: CBPeripheral,
                        error: Error?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral else { return }
        gate.reset()
        if let wantedId, wantedId == peripheral.identifier.uuidString {
            // Auto-reconnect: the strap is still wanted (armed workout or a
            // connection that reached "connected"). iOS keeps a pending connect
            // alive in the background with no timeout.
            recorder.connectionLost()
            activePeripheral = peripheral
            peripheral.delegate = self
            setState(.connecting, peripheral: peripheral, message: "Reconnecting to the strap…")
            rejectPendingConnect("The strap connection was lost.", "DISCONNECTED")
            central.connect(peripheral, options: nil)
        } else {
            releasePeripheral()
            if error != nil {
                setState(.error, message: "The strap connection was lost.")
                rejectPendingConnect("The strap connection was lost.", "DISCONNECTED")
            } else {
                setState(.disconnected)
                rejectPendingConnect("The strap disconnected before setup finished.", "DISCONNECTED")
            }
        }
    }
}

// MARK: - CBPeripheralDelegate

extension HeartStrapEngine: CBPeripheralDelegate {
    /// The strap published its services again, e.g. heart rate sharing was
    /// turned off and on in Google Health. The old characteristic is dead even
    /// though the link is up, so discover and subscribe again.
    func peripheral(_ peripheral: CBPeripheral, didModifyServices invalidatedServices: [CBService]) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral, state == .connected || state == .connecting,
              invalidatedServices.contains(where: { $0.uuid == Self.heartRateService })
        else { return }
        gate.reset()
        recorder.connectionLost()
        notifyAuthRetries = 0
        setState(.connecting, peripheral: peripheral, message: "Reconnecting to the strap…")
        peripheral.discoverServices([Self.heartRateService])
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral else { return }
        guard error == nil else {
            failSetup(peripheral, message: "Could not read the strap's services.")
            return
        }
        guard let service = peripheral.services?.first(where: { $0.uuid == Self.heartRateService }) else {
            failSetup(peripheral, message: "The strap does not expose the heart rate service.")
            return
        }
        peripheral.discoverCharacteristics([Self.heartRateMeasurement], for: service)
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didDiscoverCharacteristicsFor service: CBService,
                    error: Error?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral,
              error == nil,
              service.uuid == Self.heartRateService,
              let characteristic = service.characteristics?.first(where: { $0.uuid == Self.heartRateMeasurement })
        else {
            failSetup(peripheral, message: "The strap does not expose heart rate measurements.")
            return
        }
        peripheral.setNotifyValue(true, for: characteristic)
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateNotificationStateFor characteristic: CBCharacteristic,
                    error: Error?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral,
              characteristic.uuid == Self.heartRateMeasurement
        else { return }
        if resubscribing {
            // Notifications are off (or the switch failed): turn them on again.
            resubscribing = false
            peripheral.setNotifyValue(true, for: characteristic)
            return
        }
        guard error == nil, characteristic.isNotifying else {
            // Some firmware needs bonding: right after connect, iOS shows its
            // pairing prompt and the first subscription fails with an
            // authentication/encryption error. Retry a couple of times instead
            // of failing the connect at once.
            if let error, Self.isPairingError(error), notifyAuthRetries < Self.maxNotifyAuthRetries {
                notifyAuthRetries += 1
                DispatchQueue.main.asyncAfter(deadline: .now() + Self.notifyAuthRetryDelay) { [weak self] in
                    guard let self, peripheral === self.activePeripheral, self.state == .connecting else { return }
                    peripheral.setNotifyValue(true, for: characteristic)
                }
                return
            }
            failSetup(peripheral, message: "Could not subscribe to heart rate notifications.")
            return
        }
        setState(.connected, peripheral: peripheral)
        // A connection that reached "connected" is wanted for auto-reconnect.
        wantedId = peripheral.identifier.uuidString
        retryBackoff.reset()
        reconnectScanBackoff.reset()
        settlePendingConnect()
    }

    /// True for the authentication/encryption errors iOS reports while its
    /// pairing prompt (bonding) is showing for a freshly connected strap.
    private static func isPairingError(_ error: Error) -> Bool {
        guard let att = error as? CBATTError else { return false }
        return att.code == .insufficientAuthentication || att.code == .insufficientEncryption
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateValueFor characteristic: CBCharacteristic,
                    error: Error?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard peripheral === activePeripheral,
              state == .connected,
              error == nil,
              characteristic.uuid == Self.heartRateMeasurement,
              let data = characteristic.value
        else { return }
        handleHeartRatePacket(data, from: peripheral)
    }
}
