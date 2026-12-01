import Foundation
import Vision

struct App: Codable {
    let name: String
    let bundle: String
    let normalText: [String]?
    var pause: Bool?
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

        let identifier: String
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

@discardableResult
func waitForReturn(_ message: String) -> String {
    print(message)
    guard let line = readLine() else {
        FileHandle.standardError.write(Data("Review requires an interactive terminal.\n".utf8))
        exit(1)
    }
    return line
}

func keyPressed(within seconds: Int32) -> Bool {
    var original = termios()
    tcgetattr(STDIN_FILENO, &original)
    var raw = original
    raw.c_lflag &= ~tcflag_t(ICANON | ECHO)
    tcsetattr(STDIN_FILENO, TCSANOW, &raw)
    tcflush(STDIN_FILENO, TCIFLUSH)
    defer { tcsetattr(STDIN_FILENO, TCSAFLUSH, &original) }
    var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
    return poll(&input, 1, seconds * 1000) > 0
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

func reviewScreen(on device: String, normalText: [String]) throws -> String? {
    try requireUnlocked(device)
    let files = FileManager.default
    let directory = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: directory) }

    let image = directory.appendingPathComponent("screen.png")
    try deviceControl(["device", "capture", "screenshot", "--device", device, "--destination", image.path])

    let request = VNRecognizeTextRequest()
    try VNImageRequestHandler(url: image).perform([request])
    let screen = normalised(request.results?.compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ") ?? "")
    let prompts = [
        "what's new", "update required", "please update", "sign in to continue",
        "welcome to", "would like to", "would you like to", "allow access",
    ]
    if screen.isEmpty { return "No readable text" }
    if prompts.contains(where: { screen.contains($0) }) { return "Possible prompt" }
    if normalText.map(normalised).allSatisfy({ screen.contains($0) }) { return nil }
    return "Expected text missing"
}

func run() throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    let deviceTypes = ["iOS": "iPhone", "iPadOS": "iPad"]
    guard arguments.count == 2, let deviceType = deviceTypes[arguments[1]] else {
        throw ReviewError(message: "Usage: ios-review.swift <apps.json> <iOS|iPadOS>")
    }
    let config = URL(fileURLWithPath: arguments[0])
    let system = arguments[1]
    var lists = try JSONDecoder().decode([String: [App]].self, from: Data(contentsOf: config))
    guard var apps = lists[system] else {
        throw ReviewError(message: "No \(system) apps configured in \(config.path).")
    }
    func save() throws {
        lists[system] = apps
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(lists).write(to: config, options: .atomic)
    }

    let devices = try JSONDecoder().decode(Devices.self, from: deviceControl(["list", "devices"]))
    let matches = devices.result.devices.filter {
        $0.hardwareProperties.deviceType == deviceType && $0.connectionProperties.tunnelState == "connected"
    }
    guard matches.count == 1, let device = matches.first?.identifier else {
        throw ReviewError(message: "Expected one connected \(deviceType). Found \(matches.count).")
    }
    try requireUnlocked(device)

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

    var failed: [String] = []
    for index in apps.indices where installedBundles.contains(apps[index].bundle) {
        let app = apps[index]
        do {
            print("Opening \(app.name)…")
            try deviceControl(["device", "process", "launch", "--device", device, app.bundle])
            if let sync = app.sync {
                waitForReturn("\(app.name) — \(sync). Press Return when done.")
                continue
            }
            var reason: String?
            for _ in 1...2 {
                Thread.sleep(forTimeInterval: 3)
                reason = try reviewScreen(on: device, normalText: app.normalText ?? [])
                if reason == nil { break }
            }
            if let reason {
                waitForReturn("\(app.name) — \(reason). Press Return when checked.")
            } else if app.pause == true {
                let answer = waitForReturn("\(app.name) — Looks normal. Press Return to continue, or type a and Return to stop pausing here.")
                if answer.lowercased() == "a" {
                    apps[index].pause = nil
                    try save()
                }
            } else {
                print("\(app.name) — Looks normal. Press any key within 5 seconds to pause.")
                if keyPressed(within: 5) {
                    apps[index].pause = true
                    try save()
                    waitForReturn("Paused on \(app.name), and it will pause from now on. Press Return to continue.")
                }
            }
        } catch {
            failed.append(app.name)
            print("\(app.name) — Not checked. \(error.localizedDescription)")
        }
    }

    if !failed.isEmpty { print("Not checked: \(failed.joined(separator: ", ")).") }
    waitForReturn("Press Return to restart the \(deviceType), which closes every app, or Control-C to skip.")
    try deviceControl(["device", "reboot", "--device", device])
    print("Restart requested for the \(deviceType).")
}

setbuf(stdout, nil)

do {
    try run()
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
