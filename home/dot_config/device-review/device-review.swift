import Foundation
import Vision

struct App: Decodable {
    let name: String
    let bundle: String
    let sync: String?
}

struct Devices: Decodable {
    struct Device: Decodable {
        struct Hardware: Decodable {
            let deviceType: String
        }

        struct Connection: Decodable {
            let tunnelState: String?
        }

        struct Properties: Decodable {
            let name: String
        }

        let identifier: String
        let deviceProperties: Properties
        let hardwareProperties: Hardware
        let connectionProperties: Connection
    }

    struct Result: Decodable {
        let devices: [Device]
    }

    let result: Result
}

struct InstalledApps: Decodable {
    struct InstalledApp: Decodable {
        let bundleIdentifier: String
        let name: String
        let removable: Bool
    }

    struct Result: Decodable {
        let apps: [InstalledApp]
    }

    let result: Result
}

struct LockState: Decodable {
    struct Result: Decodable {
        let passcodeRequired: Bool
    }

    let result: Result
}

struct ReviewError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

@discardableResult
func deviceControl(_ arguments: [String]) throws -> Data {
    let process = Process()
    let output = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
    process.arguments = ["devicectl"] + arguments + ["--quiet", "--timeout", "15", "--json-output", "-"]
    process.standardOutput = output
    process.standardError = FileHandle.nullDevice
    try process.run()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        let action = arguments.prefix(while: { !$0.hasPrefix("--") }).joined(separator: " ")
        throw ReviewError(message: "Xcode’s \(action) failed (exit \(process.terminationStatus)).")
    }
    return data
}

var terminal = termios()

func restoreTerminal() {
    tcsetattr(STDIN_FILENO, TCSAFLUSH, &terminal)
}

func readSingleKeys() throws {
    guard tcgetattr(STDIN_FILENO, &terminal) == 0 else {
        throw ReviewError(message: "Review requires an interactive terminal.")
    }
    var raw = terminal
    raw.c_lflag &= ~tcflag_t(ICANON | ECHO)
    tcsetattr(STDIN_FILENO, TCSANOW, &raw)
    atexit { restoreTerminal() }
    signal(SIGINT) { _ in
        restoreTerminal()
        exit(130)
    }
}

func readKey(timeout milliseconds: Int32 = -1) -> Character? {
    var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
    guard poll(&input, 1, milliseconds) > 0 else { return nil }
    var byte: UInt8 = 0
    guard read(STDIN_FILENO, &byte, 1) == 1 else { exit(1) }
    return byte == 13 ? "\n" : Character(UnicodeScalar(byte)).lowercased().first
}

func status(_ text: String) {
    print("\r\u{1B}[K\(text)", terminator: "")
}

func choose(_ prompt: String, from keys: Set<Character>) -> Character {
    status(prompt)
    while true {
        if let key = readKey(), keys.contains(key) { return key }
    }
}

final class ScreenCheck: @unchecked Sendable {
    private let lock = NSLock()
    private var outcome: Result<String?, Error>?

    init(device: String) {
        DispatchQueue.global().async { [self] in
            var result: Result<String?, Error> = .success(nil)
            for delay in [2.0, 1.5] {
                Thread.sleep(forTimeInterval: delay)
                result = Result { try reviewScreen(on: device) }
                if case .success(nil) = result { break }
            }
            lock.withLock { outcome = result }
        }
    }

    var result: Result<String?, Error>? { lock.withLock { outcome } }
}

func normalised(_ text: String) -> String {
    text.replacingOccurrences(of: "’", with: "'")
        .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_AU"))
        .split(whereSeparator: \.isWhitespace)
        .joined(separator: " ")
}

func requireUnlocked(_ device: String) throws {
    let state = try deviceControl(["device", "info", "lockState", "--device", device])
    if try JSONDecoder().decode(LockState.self, from: state).result.passcodeRequired {
        throw ReviewError(message: "Unlock the device to continue.")
    }
}

func screenText(on device: String) throws -> [String] {
    try requireUnlocked(device)
    let files = FileManager.default
    let directory = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: directory) }

    let image = directory.appendingPathComponent("screen.png")
    try deviceControl(["device", "capture", "screenshot", "--device", device, "--destination", image.path])

    let request = VNRecognizeTextRequest()
    try VNImageRequestHandler(url: image).perform([request])
    return request.results?.compactMap { $0.topCandidates(1).first.map { normalised($0.string) } } ?? []
}

func waitUntilReady(_ name: String, hint: String, url: String, on device: String, isReady: ([String]) -> Bool) -> Character? {
    status("\(name) — opening…")
    var opened = false
    var readyChecks = 0
    while true {
        do {
            if !opened {
                try deviceControl(["device", "process", "openURL", "--device", device, url])
                Thread.sleep(forTimeInterval: 2)
            }
            opened = true
            readyChecks = isReady(try screenText(on: device)) ? readyChecks + 1 : 0
            if readyChecks == 2 {
                status("\(name) — ready\n")
                return nil
            }
            status("\(name) — \(readyChecks == 1 ? "confirming" : hint) · Return skip · Q quit")
        } catch {
            opened = false
            readyChecks = 0
            status("\(name) — waiting for the device to reconnect and unlock · Return skip · Q quit")
        }
        if let key = readKey(timeout: 3000), ["\n", " ", "q"].contains(key) {
            status("\(name) — \(key == "q" ? "quit" : "skipped")\n")
            return key
        }
    }
}

func reviewScreen(on device: String) throws -> String? {
    let screen = try screenText(on: device).joined(separator: " ")
    let prompts = [
        "what's new", "update required", "please update", "sign in to continue",
        "welcome to", "would like to", "would you like to", "allow access",
    ]
    if screen.isEmpty { return "No readable text" }
    if prompts.contains(where: { screen.contains($0) }) { return "Possible prompt" }
    return nil
}

func run() throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    let deviceTypes = ["iOS": "iPhone", "iPadOS": "iPad", "tvOS": "appleTV"]
    guard arguments.count == 3, let deviceType = deviceTypes[arguments[2]] else {
        throw ReviewError(message: "Usage: device-review.swift <apps.json> <pauses.json> <iOS|iPadOS|tvOS>")
    }
    let deviceName = deviceType == "appleTV" ? "Apple TV" : deviceType
    try readSingleKeys()
    let config = URL(fileURLWithPath: arguments[0])
    let pausesFile = URL(fileURLWithPath: arguments[1])
    let system = arguments[2]
    guard let apps = try JSONDecoder().decode([String: [App]].self, from: Data(contentsOf: config))[system] else {
        throw ReviewError(message: "No \(system) apps configured in \(config.path).")
    }
    var pauses = FileManager.default.fileExists(atPath: pausesFile.path)
        ? try JSONDecoder().decode([String: Set<String>].self, from: Data(contentsOf: pausesFile))
        : [:]
    func setPause(_ bundle: String, _ enabled: Bool) throws {
        if enabled { pauses[system, default: []].insert(bundle) } else { pauses[system]?.remove(bundle) }
        try FileManager.default.createDirectory(at: pausesFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(pauses).write(to: pausesFile, options: .atomic)
    }

    let devices = try JSONDecoder().decode(Devices.self, from: deviceControl(["list", "devices"]))
    let matches = devices.result.devices.filter {
        $0.hardwareProperties.deviceType == deviceType && $0.connectionProperties.tunnelState != "unavailable"
    }.sorted { $0.deviceProperties.name < $1.deviceProperties.name }
    guard !matches.isEmpty else {
        throw ReviewError(message: "No reachable \(deviceName) found.")
    }
    // Returns false when the review is quit part way through.
    func review(_ device: String, isLast: Bool) throws -> Bool {
        try requireUnlocked(device)

        // tvOS has no Software Update or App Store updates page to open.
        if system != "tvOS" {
            let systemKey = waitUntilReady(
                "Software Update", hint: "install any update shown; this waits through the restart",
                url: "settings-navigation://com.apple.Settings.General/SOFTWARE_UPDATE_LINK", on: device
            ) { $0.joined(separator: " ").contains("is up to date") }
            if systemKey == "q" { return false }
            let appsKey = waitUntilReady(
                "App Store", hint: "tap Update All; this waits for the updates to finish",
                url: "itms-apps://apps.apple.com/updates", on: device
            ) { $0.contains("app updates") && !$0.contains("update all") && !$0.contains("update") && !$0.joined(separator: " ").contains("upcoming automatic updates") }
            if appsKey == "q" { return false }
        }

        let installed = try JSONDecoder().decode(
            InstalledApps.self,
            from: deviceControl(["device", "info", "apps", "--device", device, "--include-all-apps"])
        ).result.apps
        let installedBundles = Set(installed.map(\.bundleIdentifier))
        let configuredBundles = Set(apps.map(\.bundle))
        let missing = apps.filter { !installedBundles.contains($0.bundle) }.map(\.name)
        let unlisted = installed.filter { $0.removable && !configuredBundles.contains($0.bundleIdentifier) }.map(\.name).sorted()
        if !missing.isEmpty { print("Not installed: \(missing.joined(separator: ", ")).") }
        if !unlisted.isEmpty { print("Not in the list: \(unlisted.joined(separator: ", ")).") }

        print("Keys: Return next · P previous · Space pause or continue · S save or clear a pause here · Q quit")
        let keys: Set<Character> = ["\n", " ", "p", "s", "q"]
        var failed: [String] = []
        let queue = apps.filter { installedBundles.contains($0.bundle) }
        var position = 0
        while position < queue.count {
            let app = queue[position]
            let wasPaused = pauses[system]?.contains(app.bundle) == true
            var key: Character?
            var reason: String?
            var outcome = "looks normal"
            tcflush(STDIN_FILENO, TCIFLUSH)
            do {
                status("\(app.name) — opening…")
                try deviceControl(["device", "process", "launch", "--device", device, app.bundle])
                if let sync = app.sync {
                    key = choose("\(app.name) — \(sync) · Return when done", from: ["\n", " ", "p", "q"])
                    outcome = "done"
                } else {
                    if !wasPaused {
                        let check = ScreenCheck(device: device)
                        let deadline = Date().addingTimeInterval(5)
                        while true {
                            let result = check.result
                            if case let .success(flag?)? = result { reason = flag; break }
                            if case let .failure(error)? = result { throw error }
                            let remaining = deadline.timeIntervalSinceNow
                            if remaining <= 0, result != nil { break }
                            outcome = result == nil ? "moved on before the check" : "looks normal"
                            let state = result == nil ? "checking screen" : "looks normal"
                            status(remaining > 0 ? "\(app.name) — \(state) · next in \(Int(remaining.rounded(.up)))" : "\(app.name) — checking screen…")
                            if let pressed = readKey(timeout: 100), keys.contains(pressed) { key = pressed; break }
                        }
                    }
                    if key == "s" { try setPause(app.bundle, true) }
                    if key == nil ? reason != nil || wasPaused : key == " " || key == "s" {
                        outcome = reason.map { "\($0), reviewed" } ?? "reviewed"
                        let saved = pauses[system]?.contains(app.bundle) == true
                        let prompt = "\(app.name) — \(reason ?? "paused")\(saved ? " · always pauses here" : "")"
                        key = choose("\(prompt) · Return or Space continue · S \(saved ? "stop pausing" : "always pause") · Q quit", from: keys)
                        if key == "s" { try setPause(app.bundle, !saved) }
                    }
                }
                status("\(app.name) — \(outcome)\(pauses[system]?.contains(app.bundle) == true ? " · always pauses here" : "")\n")
                failed.removeAll { $0 == app.name }
            } catch {
                if !failed.contains(app.name) { failed.append(app.name) }
                status("\(app.name) — not checked: \(error.localizedDescription)\n")
            }
            if key == "q" { return false }
            position = key == "p" ? max(position - 1, 0) : position + 1
        }

        if !failed.isEmpty { print("Not checked: \(failed.joined(separator: ", ")).") }
        let restart = choose("R restart the \(deviceName), closing every app · Q \(isLast ? "quit" : "next \(deviceName)")", from: ["r", "q"])
        print()
        guard restart == "r" else { return true }
        try deviceControl(["device", "reboot", "--device", device])
        print("Restart requested for the \(deviceName).")
        return true
    }

    for (index, match) in matches.enumerated() {
        if matches.count > 1 { print("\(match.deviceProperties.name)") }
        guard try review(match.identifier, isLast: index == matches.count - 1) else { return }
    }
}

setbuf(stdout, nil)

do {
    try run()
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
