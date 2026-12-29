// Mac app: runs src/main.js and shows its interface, in a window and in a panel under the menu bar icon.
// Closing the window leaves the app in the menu bar
// and the monitoring goes on; Quit stops everything.
import AppKit
import WebKit

/// The part of /api/state shown in the menu bar.
private struct ParkingState: Decodable {
    let running: Bool
    let status: String
    let error: String?

    var text: String {
        if !running { return "Not watching" }
        if let error { return error }
        switch status {
        case "free": return "Free"
        case "occupied": return "Occupied"
        default: return "Unknown"
        }
    }

    /// Green: watching, red: watching but the camera is not available, none: not watching.
    var dot: NSColor? {
        if !running { return nil }
        return error == nil ? .systemGreen : .systemRed
    }

    var isFree: Bool { running && error == nil && status == "free" }
}

/// The menu bar icon with a dot at the top right of the letter.
private func addDot(_ color: NSColor, to icon: NSImage) -> NSImage {
    // A little wider than the icon, so that the dot covers less of the letter.
    let size = NSSize(width: icon.size.width + 2, height: icon.size.height)
    let image = NSImage(size: size, flipped: false) { bounds in
        icon.draw(in: NSRect(origin: .zero, size: icon.size))
        // A coloured image is not a template, so the letter gets the colour of the menu bar text here.
        NSColor.labelColor.setFill()
        bounds.fill(using: .sourceIn)
        let dot = NSRect(x: bounds.maxX - 6, y: bounds.maxY - 6, width: 6, height: 6)
        // A gap separates the dot from the letter.
        NSGraphicsContext.current?.compositingOperation = .clear
        NSBezierPath(ovalIn: dot.insetBy(dx: -1, dy: -1)).fill()
        NSGraphicsContext.current?.compositingOperation = .sourceOver
        color.setFill()
        NSBezierPath(ovalIn: dot).fill()
        return true
    }
    // Drawn anew each time, because the menu bar can turn light or dark.
    image.cacheMode = .never
    return image
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    // Ports differ per user so that several logged-in users can run the app at once.
    private let port = 42_000 + Int(getuid()) % 2_000
    private var page: URL { URL(string: "http://127.0.0.1:\(port)/")! }
    private let server = Process()
    /// Closes when the app ends for any reason, which stops the server.
    private let lifeline = Pipe()
    private var window: NSWindow!
    /// Set by "npm run build:dev".
    let isDev = Bundle.main.object(forInfoDictionaryKey: "ParkingDev") as? Bool == true
    /// Version and build time, to tell a new build from an old one: Version 1.0.0 (20260131.1805) dev
    var version: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "?"
        let build = info["CFBundleVersion"] as? String ?? "?"
        return "Version \(version) (\(build))" + (isDev ? " dev" : "")
    }
    private let webView = WKWebView()
    private var activity: NSObjectProtocol?
    private var statusItem: NSStatusItem!
    private let icon = Bundle.main.image(forResource: "menu-bar")!
    /// The interface again, opened by clicking the menu bar icon.
    private let panel = NSPopover()
    private let panelWebView = WKWebView()
    private let menu = NSMenu()
    let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as! String
    private let statusLine = NSMenuItem(title: "Starting…", action: nil, keyEquivalent: "")

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 690),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = name
        window.minSize = NSSize(width: 420, height: 420)
        window.isReleasedWhenClosed = false
        window.contentView = webView
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("main")
        addStatusItem()
        showWindow()

        do { try startServer() } catch { return fail(error.localizedDescription) }
        Task {
            await showPage()
            await followState()
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// Opening the app again, for example from Applications, brings the window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        showWindow()
        return false
    }

    /// Without a window the app is only in the menu bar, not in the Dock.
    func windowWillClose(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
    }

    @objc private func showWindow() {
        panel.performClose(nil)
        NSApp.setActivationPolicy(.regular)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func addStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        icon.size = NSSize(width: 18, height: 18)
        icon.isTemplate = true
        statusItem.button?.imagePosition = .imageLeading
        showIcon(dot: nil)
        menu.addItem(statusLine)
        menu.addItem(.separator())
        menu.addItem(withTitle: "Open \(name)", action: #selector(showWindow), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Quit \(name)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        statusItem.button?.target = self
        statusItem.button?.action = #selector(statusItemClicked)
        statusItem.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
        addPanel()
    }

    /// Without a dot the icon is dimmed: not watching. "Free" next to it can be seen without a click.
    private func showIcon(dot: NSColor?, isFree: Bool = false) {
        guard let button = statusItem.button else { return }
        button.image = dot.map { addDot($0, to: icon) } ?? icon
        button.appearsDisabled = dot == nil
        button.title = isFree ? "Free" : ""
        button.toolTip = "\(name): \(statusLine.title)"
        button.setAccessibilityLabel(button.toolTip)
    }

    private func addPanel() {
        let open = NSButton(title: "Open Window", target: self, action: #selector(showWindow))
        let quit = NSButton(title: "Quit", target: NSApp, action: #selector(NSApplication.terminate(_:)))
        let bar = NSStackView()
        bar.edgeInsets = NSEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
        bar.addView(open, in: .leading)
        bar.addView(quit, in: .trailing)
        let content = NSStackView(views: [panelWebView, bar])
        content.orientation = .vertical
        content.spacing = 0
        NSLayoutConstraint.activate([
            content.widthAnchor.constraint(equalToConstant: 420),
            content.heightAnchor.constraint(equalToConstant: 460),
            panelWebView.widthAnchor.constraint(equalTo: content.widthAnchor),
            bar.widthAnchor.constraint(equalTo: content.widthAnchor),
        ])
        let controller = NSViewController()
        controller.view = content
        panel.contentViewController = controller
        // Closes on a click anywhere else.
        panel.behavior = .transient
    }

    /// A click opens the panel, a right or Control click the short menu.
    @objc private func statusItemClicked() {
        guard let button = statusItem.button, let event = NSApp.currentEvent else { return }
        if event.type == .rightMouseUp || event.modifierFlags.contains(.control) {
            panel.performClose(nil)
            statusItem.menu = menu
            button.performClick(nil)
            statusItem.menu = nil
        } else if panel.isShown {
            panel.performClose(nil)
        } else {
            NSApp.activate(ignoringOtherApps: true)
            panel.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            panel.contentViewController?.view.window?.makeKey()
        }
    }

    /// Keeps the menu bar up to date and the Mac awake while monitoring.
    @MainActor private func followState() async {
        while server.isRunning {
            if let (data, _) = try? await URLSession.shared.data(from: page.appendingPathComponent("api/state")),
               let state = try? JSONDecoder().decode(ParkingState.self, from: data) {
                statusLine.title = state.text
                showIcon(dot: state.dot, isFree: state.isFree)
                keepAwake(state.running)
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
        statusLine.title = "Stopped working, quit and open the app again"
        showIcon(dot: .systemRed)
        keepAwake(false)
    }

    /// The Mac does not idle-sleep while monitoring, otherwise the checks would stop.
    private func keepAwake(_ needed: Bool) {
        if needed, activity == nil {
            activity = ProcessInfo.processInfo.beginActivity(
                options: [.userInitiated, .idleSystemSleepDisabled], reason: "Watching the parking")
        } else if !needed, let current = activity {
            ProcessInfo.processInfo.endActivity(current)
            activity = nil
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        guard server.isRunning else { return }
        server.terminate() // on this signal main.js also stops go2rtc
        server.waitUntilExit()
    }

    private func startServer() throws {
        let folder = Bundle.main.resourceURL!.appendingPathComponent("app")
        let files = FileManager.default
        // The camera and Xiaomi login are shared by all users (group staff). Whoever set them up can change them.
        let shared = URL(fileURLWithPath: "/Users/Shared/Xiaomi Parking Detection")
        if !files.fileExists(atPath: shared.path) {
            try files.createDirectory(at: shared, withIntermediateDirectories: false)
            try files.setAttributes([.posixPermissions: 0o750, .groupOwnerAccountID: 20], ofItemAtPath: shared.path)
        }
        server.executableURL = folder.appendingPathComponent("vendor/node/bin/node")
        server.arguments = [folder.appendingPathComponent("src/main.js").path]
        server.currentDirectoryURL = folder
        server.standardInput = lifeline
        var environment = ProcessInfo.processInfo.environment.merging([
            "NO_OPEN": "1",
            "EXIT_WITH_PARENT": "1",
            "PARKING_SHARED": shared.path,
            "PARKING_PORT": String(port),
            "PARKING_GO2RTC_PORT": String(port + 2_000),
        ]) { $1 }
        // Photos go to the user who runs the app.
        if isDev {
            let pictures = files.urls(for: .picturesDirectory, in: .userDomainMask)[0]
            environment["PARKING_PHOTOS"] = pictures.appendingPathComponent(name).path
        } else {
            environment["PARKING_PHOTOS"] = nil
        }
        server.environment = environment
        try server.run()
    }

    /// Waits until our own server responds.
    @MainActor private func showPage() async {
        for _ in 0..<60 where server.isRunning {
            if (try? await URLSession.shared.data(from: page)) != nil {
                webView.load(URLRequest(url: page))
                panelWebView.load(URLRequest(url: page))
                return
            }
            try? await Task.sleep(nanoseconds: 250_000_000)
        }
        fail("The internal server is not responding.")
    }

    private func fail(_ reason: String) {
        let alert = NSAlert()
        alert.messageText = "\(name) could not start"
        alert.informativeText = reason
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

let menu = NSMenu()
let item = NSMenuItem()
item.submenu = NSMenu()
// Without an action the item is only a grey label.
item.submenu?.addItem(withTitle: delegate.version, action: nil, keyEquivalent: "")
item.submenu?.addItem(.separator())
item.submenu?.addItem(withTitle: "Quit \(delegate.name)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
menu.addItem(item)
app.mainMenu = menu
app.run()
