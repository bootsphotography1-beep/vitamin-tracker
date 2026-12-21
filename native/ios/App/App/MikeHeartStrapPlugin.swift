import CoreBluetooth
import Capacitor
import Foundation

/// Mike — Bluetooth heart rate strap bridge (CoreBluetooth), iOS.
///
/// Registered by hand in `MikeBridgeViewController.capacitorDidLoad()`; the web
/// contract lives in `src/lib/train/heartRateStream.ts`: methods scan, stopScan,
/// connect, disconnect, getStatus; events device, status, heartRate.
///
/// The central manager is created lazily on the first scan or connect, so the
/// Bluetooth prompt can only come from those calls, and live readings stay a
/// foreground feature. No bpm value, device name or id is ever logged.
@objc(MikeHeartStrapPlugin)
public final class MikeHeartStrapPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeHeartStrapPlugin"
    public let jsName = "MikeHeartStrap"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise)
    ]

    /// Bluetooth heart rate service and its measurement characteristic.
    private static let heartRateService = CBUUID(string: "180D")
    private static let heartRateMeasurement = CBUUID(string: "2A37")
    private static let connectTimeout: TimeInterval = 15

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

    /// Created lazily on the first scan or connect — never at load time.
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
    private var pendingConnectCall: CAPPluginCall?
    /// A remembered id queued while the manager state is still unknown.
    private var pendingConnectId: String?
    private var lastMessage: String?
    /// Set by scan, cleared by stopScan/disconnect; honoured on poweredOn.
    private var wantsScan = false

    // MARK: - Plugin methods
    // Capacitor invokes these on a background queue; every handler runs on the
    // main queue, where the manager and its delegates live, so plugin calls and
    // CoreBluetooth callbacks are serialized against each other.

    @objc func scan(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.handleScan(call) }
    }

    @objc func stopScan(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.handleStopScan(call) }
    }

    @objc func connect(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.handleConnect(call) }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.handleDisconnect(call) }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.statusPayload()) }
    }

    private func handleScan(_ call: CAPPluginCall) {
        if authorizationDenied() {
            setState(.denied, message: "Bluetooth access is denied for Mike.")
            call.resolve()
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
        call.resolve()
    }

    private func handleStopScan(_ call: CAPPluginCall) {
        wantsScan = false
        if central?.isScanning == true { central?.stopScan() }
        if state == .scanning {
            setState(.idle)
        }
        call.resolve()
    }

    private func handleConnect(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let uuid = UUID(uuidString: id) else {
            call.reject("A peripheral id is required.", "INVALID_ARGUMENT")
            return
        }
        if authorizationDenied() {
            setState(.denied, message: "Bluetooth access is denied for Mike.")
            call.reject("Bluetooth access is denied.", "DENIED")
            return
        }
        let manager = ensureCentral()
        switch manager.state {
        case .poweredOff, .unsupported, .resetting:
            setState(.unavailable, message: "Bluetooth is not available right now.")
            call.reject("Bluetooth is not available right now.", "UNAVAILABLE")
            return
        case .unauthorized:
            setState(.denied, message: "Bluetooth access is denied for Mike.")
            call.reject("Bluetooth access is denied.", "DENIED")
            return
        case .unknown:
            // Never retrieve or scan while the state is unknown; queue the
            // remembered id until the manager reports poweredOn.
            queueConnect(id: id, call: call)
            return
        default:
            break
        }
        startConnect(uuid: uuid, id: id, call: call)
    }

    private func handleDisconnect(_ call: CAPPluginCall) {
        wantsScan = false
        if central?.isScanning == true { central?.stopScan() }
        releasePeripheral()
        rejectPendingConnect("The strap was disconnected.", "DISCONNECTED")
        if state == .scanning {
            setState(.idle)
        } else {
            setState(.disconnected)
        }
        call.resolve()
    }

    private func releasePeripheral() {
        guard let peripheral = activePeripheral else { return }
        activePeripheral = nil
        peripheral.delegate = nil
        if central?.state == .poweredOn, peripheral.state != .disconnected {
            central?.cancelPeripheralConnection(peripheral)
        }
    }

    // MARK: - Connect flow

    /// Holds a remembered id until the manager is poweredOn.
    private func queueConnect(id: String, call: CAPPluginCall) {
        rejectPendingConnect("Replaced by a newer connect request.", "REPLACED")
        pendingConnectId = id
        pendingConnectCall = call
        setState(.connecting)
        armConnectTimeout(for: call)
    }

    private func startConnect(uuid: UUID, id: String, call: CAPPluginCall) {
        // Already connected to this strap: report connected and finish.
        if let active = activePeripheral, active.identifier == uuid, state == .connected {
            setState(.connected, peripheral: active)
            call.resolve()
            return
        }
        if let pending = pendingConnectCall, pending !== call {
            rejectPendingConnect("Replaced by a newer connect request.", "REPLACED")
        }
        pendingConnectCall = nil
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
            call.reject("The strap was not found. Scan first.", "NOT_FOUND")
            return
        }

        peripheral.delegate = self
        activePeripheral = peripheral
        pendingConnectId = nil
        pendingConnectCall = call
        armConnectTimeout(for: call)
        setState(.connecting, peripheral: peripheral)
        if peripheral.state == .connected {
            peripheral.discoverServices([Self.heartRateService])
        } else {
            manager.connect(peripheral, options: nil)
        }
    }

    /// A connect promise settles exactly once: on timeout, cancel, replacement,
    /// denial, power change, notify failure or disconnect.
    private func armConnectTimeout(for call: CAPPluginCall) {
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.connectTimeout) { [weak self] in
            guard let self, pendingConnectCall === call else { return }
            pendingConnectCall = nil
            pendingConnectId = nil
            releasePeripheral()
            setState(.error, message: "Connecting to the strap timed out.")
            call.reject("Connecting to the strap timed out.", "TIMEOUT")
        }
    }

    private func rejectPendingConnect(_ message: String, _ code: String, _ error: Error? = nil) {
        guard let call = pendingConnectCall else { return }
        pendingConnectCall = nil
        pendingConnectId = nil
        call.reject(message, code, error)
    }

    // MARK: - State and events

    private func ensureCentral() -> CBCentralManager {
        if let central { return central }
        let manager = CBCentralManager(delegate: self, queue: .main)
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
        notifyListeners("status", data: statusPayload())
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
        setState(.error, peripheral: peripheral, message: message)
        rejectPendingConnect(message, "SETUP_FAILED")
        releasePeripheral()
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

    deinit {
        let central = central
        let peripheral = activePeripheral
        DispatchQueue.main.async {
            central?.delegate = nil
            if central?.isScanning == true { central?.stopScan() }
            if let peripheral { central?.cancelPeripheralConnection(peripheral) }
        }
    }
}

// MARK: - CBCentralManagerDelegate

extension MikeHeartStrapPlugin: CBCentralManagerDelegate {
    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            if let id = pendingConnectId, let call = pendingConnectCall, let uuid = UUID(uuidString: id) {
                startConnect(uuid: uuid, id: id, call: call)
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
            releasePeripheral()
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

    public func centralManager(_ central: CBCentralManager,
                               didDiscover peripheral: CBPeripheral,
                               advertisementData: [String: Any],
                               rssi RSSI: NSNumber) {
        guard wantsScan, state == .scanning else { return }
        let id = peripheral.identifier.uuidString
        let previousName = discovered[id]?.name
        discovered[id] = peripheral
        peripheral.delegate = self
        // One device event per strap per scan, re-emitted if its name changed.
        if reported.insert(id).inserted || previousName != peripheral.name {
            notifyListeners("device", data: [
                "id": id,
                "name": peripheral.name ?? "Heart rate monitor"
            ])
        }
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard peripheral === activePeripheral, state == .connecting else { return }
        peripheral.delegate = self
        peripheral.discoverServices([MikeHeartStrapPlugin.heartRateService])
    }

    public func centralManager(_ central: CBCentralManager,
                               didFailToConnect peripheral: CBPeripheral,
                               error: Error?) {
        guard peripheral === activePeripheral else { return }
        releasePeripheral()
        setState(.error, message: "Could not connect to the strap.")
        rejectPendingConnect("Could not connect to the strap.", "CONNECT_FAILED", error)
    }

    public func centralManager(_ central: CBCentralManager,
                               didDisconnectPeripheral peripheral: CBPeripheral,
                               error: Error?) {
        guard peripheral === activePeripheral else { return }
        releasePeripheral()
        if let error {
            setState(.error, message: "The strap connection was lost.")
            rejectPendingConnect("The strap connection was lost.", "DISCONNECTED", error)
        } else {
            setState(.disconnected)
            rejectPendingConnect("The strap disconnected before setup finished.", "DISCONNECTED")
        }
    }
}

// MARK: - CBPeripheralDelegate

extension MikeHeartStrapPlugin: CBPeripheralDelegate {
    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard peripheral === activePeripheral else { return }
        guard error == nil else {
            failSetup(peripheral, message: "Could not read the strap's services.")
            return
        }
        guard let service = peripheral.services?.first(where: { $0.uuid == MikeHeartStrapPlugin.heartRateService }) else {
            failSetup(peripheral, message: "The strap does not expose the heart rate service.")
            return
        }
        peripheral.discoverCharacteristics([MikeHeartStrapPlugin.heartRateMeasurement], for: service)
    }

    public func peripheral(_ peripheral: CBPeripheral,
                           didDiscoverCharacteristicsFor service: CBService,
                           error: Error?) {
        guard peripheral === activePeripheral,
              error == nil,
              service.uuid == MikeHeartStrapPlugin.heartRateService,
              let characteristic = service.characteristics?.first(where: { $0.uuid == MikeHeartStrapPlugin.heartRateMeasurement })
        else {
            failSetup(peripheral, message: "The strap does not expose heart rate measurements.")
            return
        }
        peripheral.setNotifyValue(true, for: characteristic)
    }

    public func peripheral(_ peripheral: CBPeripheral,
                           didUpdateNotificationStateFor characteristic: CBCharacteristic,
                           error: Error?) {
        guard peripheral === activePeripheral,
              characteristic.uuid == MikeHeartStrapPlugin.heartRateMeasurement
        else { return }
        guard error == nil, characteristic.isNotifying else {
            failSetup(peripheral, message: "Could not subscribe to heart rate notifications.")
            return
        }
        setState(.connected, peripheral: peripheral)
        if let call = pendingConnectCall {
            pendingConnectCall = nil
            pendingConnectId = nil
            call.resolve()
        }
    }

    public func peripheral(_ peripheral: CBPeripheral,
                           didUpdateValueFor characteristic: CBCharacteristic,
                           error: Error?) {
        guard peripheral === activePeripheral,
              state == .connected,
              error == nil,
              characteristic.uuid == MikeHeartStrapPlugin.heartRateMeasurement,
              let data = characteristic.value,
              let bpm = MikeHeartStrapPlugin.parseHeartRateMeasurement(data)
        else { return }
        let t = (Date().timeIntervalSince1970 * 1000).rounded()
        notifyListeners("heartRate", data: ["t": t, "bpm": bpm])
    }
}
