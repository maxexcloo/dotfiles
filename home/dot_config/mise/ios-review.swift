import Foundation
import Vision

struct App: Decodable {
    let name: String
    let bundle: String
    let normalText: [String]?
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

struct ReviewError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct LockState: Decodable {
    struct Result: Decodable {
        let passcodeRequired: Bool
    }

    let result: Result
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
    if normalText.map(normalised).allSatisfy({ !$0.isEmpty && screen.contains($0) }) { return nil }
    return "Expected text missing"
}

func run() throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard let kind = arguments.first, ["iPhone", "iPad"].contains(kind),
          arguments.count == 1 || Array(arguments.dropFirst()) == ["--reboot"]
    else {
        throw ReviewError(message: "Usage: mise run ios:review <iPhone|iPad> [--reboot]")
    }

    let files = FileManager.default
    let configDirectory = ProcessInfo.processInfo.environment["XDG_CONFIG_HOME"].map { URL(fileURLWithPath: $0) }
        ?? files.homeDirectoryForCurrentUser.appendingPathComponent(".config")
    let config = configDirectory.appendingPathComponent("ios-review/apps.json")
    guard files.fileExists(atPath: config.path) else {
        throw ReviewError(message: "Create \(config.path) with the apps to review.")
    }
    guard let apps = try JSONDecoder().decode([String: [App]].self, from: Data(contentsOf: config))[kind],
          !apps.isEmpty
    else {
        throw ReviewError(message: "No \(kind) apps configured in \(config.path).")
    }

    let devices = try JSONDecoder().decode(Devices.self, from: deviceControl(["list", "devices"]))
    let matches = devices.result.devices.filter {
        $0.hardwareProperties.deviceType == kind && $0.connectionProperties.tunnelState == "connected"
    }
    guard matches.count == 1, let device = matches.first?.identifier else {
        throw ReviewError(message: "Expected one connected \(kind). Found \(matches.count).")
    }
    try requireUnlocked(device)

    var needsReview: [String] = []
    var failed = false
    for app in apps {
        do {
            print("Opening \(app.name)…")
            try deviceControl(["device", "process", "launch", "--device", device, app.bundle])
            guard let normalText = app.normalText, !normalText.isEmpty else {
                print("\(app.name) — Opened for manual review. Press Return when checked.")
                guard readLine() != nil else {
                    throw ReviewError(message: "Manual review requires an interactive terminal.")
                }
                continue
            }
            Thread.sleep(forTimeInterval: 3)
            if let reason = try reviewScreen(on: device, normalText: normalText) {
                needsReview.append(app.name)
                print("\(app.name) — \(reason)")
            } else {
                print("\(app.name) — Expected text found")
            }
        } catch {
            failed = true
            needsReview.append(app.name)
            print("\(app.name) — Review incomplete. \(error.localizedDescription)")
        }
    }

    if !needsReview.isEmpty { print("Review on \(kind): \(needsReview.joined(separator: ", ")).") }
    if arguments.last == "--reboot" {
        print("After checking the results, restart \(kind)? [y/N]")
        if readLine()?.lowercased() == "y" {
            try deviceControl(["device", "reboot", "--device", device])
            print("Restart requested for \(kind).")
        }
    }
    if failed { throw ReviewError(message: "One or more apps could not be checked.") }
}

setbuf(stdout, nil)

do {
    try run()
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
