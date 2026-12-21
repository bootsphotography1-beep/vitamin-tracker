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
    private static let reconnectDelay: TimeInterval = 2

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
    /// Ids already reported during the current scan, so a repeated scan
    /// rediscovers cached devices without repeating events within one scan.
    private var reported: Set<String> = []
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
        wantsScan = false
        if central?.isScanning == true { central?.stopScan() }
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
        wantsScan = false
        jsConnectLease = false
        wantedId = nil
        if central?.isScanning == true { central?.stopScan() }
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
        wantsScan = false
        let manager = ensureCentral()
        if manager.isScanning { manager.stopScan() }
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

    private func beginScan() {
        guard wantsScan, let central, central.state == .poweredOn else { return }
        // Restart the scan so peripherals cached from earlier scans re-advertise.
        if central.isScanning { central.stopScan() }
        reported.removeAll()
        central.scanForPeripherals(withServices: [Self.heartRateService], options: nil)
        if [.idle, .disconnected, .error, .unavailable].contains(state) {
            setState(.scanning)
        }
    }

    private func setState(_ newState: StrapState, peripheral: CBPeripheral? = nil, message: String? = nil) {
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

    /// Tries a wanted strap again after a pause, not in a tight loop.
    private func retry(_ id: String) {
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.reconnectDelay) { [weak self] in
            guard let self, self.wantedId == id, self.state == .connecting,
                  let central = self.central, central.state == .poweredOn else { return }
            self.reconnect(to: id, central: central)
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
        guard let bpm = Self.parseHeartRateMeasurement(data) else { return }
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
        case .restEnded:
            onEvent?("setsChanged", [:])
            MikeRestAlert.set(endAt: 0, sound: recorder.workout?.restSound ?? true)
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

    /// Standard 2A37 parse: flags bit 0 selects a uint8 vs uint16 (little
    /// endian) bpm value right after the flags byte. Returns nil for clipped
    /// packets and for a zero reading.
    static func parseHeartRateMeasurement(_ data: Data) -> Int? {
        guard data.count >= 2 else { return nil }
        let flags = data[data.startIndex]
        // Contact is lost only when support (bit 2) is set and detection (bit 1) is clear.
        guard flags & 0x06 != 0x04 else { return nil }
        let body = data.dropFirst()
        let bpm: Int
        if flags & 0x01 != 0 {
            guard body.count >= 2 else { return nil }
            bpm = Int(body[body.startIndex]) | (Int(body[body.startIndex + 1]) << 8)
        } else {
            bpm = Int(body[body.startIndex])
        }
        return bpm > 0 ? bpm : nil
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
            } else {
                // Clear a stale failure and resume scanning if it was wanted.
                if state == .error || state == .unavailable || state == .denied {
                    setState(.idle)
                }
                beginScan()
            }
        case .unauthorized:
            wantsScan = false
            releasePeripheral()
            rejectPendingConnect("Bluetooth access is denied.", "DENIED")
            setState(.denied, message: "Bluetooth access is denied for Mike.")
        case .poweredOff, .unsupported, .resetting:
            // Bluetooth off or resetting: status unavailable but keep wantedId
            // so poweredOn can reconnect through retrievePeripherals.
            releasePeripheral()
            discovered.removeAll()
            restoredPeripherals.removeAll()
            gate.reset()
            recorder.connectionLost()
            rejectPendingConnect("Bluetooth is not available right now.", "UNAVAILABLE")
            // The initial scan can still be waiting for the first power state.
            if wantsScan || [.scanning, .connecting, .connected].contains(state) {
                wantsScan = false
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
        let peripheral: CBPeripheral
        if let already = central.retrieveConnectedPeripherals(withServices: [Self.heartRateService])
            .first(where: { $0.identifier == uuid }) {
            peripheral = already
        } else if let retrieved = central.retrievePeripherals(withIdentifiers: [uuid]).first {
            peripheral = retrieved
            discovered[strapId] = retrieved
        } else {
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
        guard wantsScan, state == .scanning else { return }
        let id = peripheral.identifier.uuidString
        let previousName = discovered[id]?.name
        discovered[id] = peripheral
        peripheral.delegate = self
        // One device event per strap per scan, re-emitted if its name changed.
        if reported.insert(id).inserted || previousName != peripheral.name {
            onEvent?("device", [
                "id": id,
                "name": peripheral.name ?? "Heart rate monitor"
            ])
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
        guard error == nil, characteristic.isNotifying else {
            failSetup(peripheral, message: "Could not subscribe to heart rate notifications.")
            return
        }
        setState(.connected, peripheral: peripheral)
        // A connection that reached "connected" is wanted for auto-reconnect.
        wantedId = peripheral.identifier.uuidString
        settlePendingConnect()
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
