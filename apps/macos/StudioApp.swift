import AppKit
import WebKit

@main
final class StudioApp: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private let server = Process()
    private let output = Pipe()
    private var window: NSWindow?
    private var webView: WKWebView?
    private var serviceURL: URL?
    private var received = ""
    private let repository = CommandLine.arguments.dropFirst().first { !$0.hasPrefix("-") }

    static func main() {
        let app = NSApplication.shared
        let delegate = StudioApp()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let view = WKWebView()
        view.navigationDelegate = self
        webView = view
        let mainWindow = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        mainWindow.title = "OpenSpec Studio"
        mainWindow.minSize = NSSize(width: 820, height: 560)
        mainWindow.contentView = view
        mainWindow.center()
        mainWindow.makeKeyAndOrderFront(nil)
        window = mainWindow
        NSApp.activate(ignoringOtherApps: true)
        guard let resources = Bundle.main.resourceURL?.appendingPathComponent("studio") else {
            showFailure("The Studio application resources are missing.")
            return
        }
        let inherited = ProcessInfo.processInfo.environment
        let path = ["/opt/homebrew/bin", "/usr/local/bin", inherited["PATH"] ?? "/usr/bin:/bin"].joined(separator: ":")
        let env = inherited.merging(["PATH": path, "STUDIO_HOST": "127.0.0.1", "PORT": "38571"]) { _, value in value }
        server.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        server.arguments = ["node", resources.appendingPathComponent("apps/server/server.ts").path, repository ?? "--demo"]
        server.currentDirectoryURL = resources
        server.environment = env
        server.standardOutput = output
        server.standardError = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let bytes = handle.availableData
            if bytes.isEmpty { handle.readabilityHandler = nil; return }
            let chunk = String(decoding: bytes, as: UTF8.self)
            DispatchQueue.main.async { self?.receive(chunk) }
        }
        server.terminationHandler = { [weak self] process in
            let exitStatus = process.terminationStatus
            DispatchQueue.main.async {
                guard self?.serviceURL == nil else { return }
                self?.showFailure("Studio could not start its local service (exit \(exitStatus)). Check that Node.js 24 is installed.\n\n\(self?.received ?? "")")
            }
        }
        do { try server.run() } catch { showFailure(error.localizedDescription) }
    }

    private func receive(_ chunk: String) {
        guard serviceURL == nil else { return }
        received += chunk
        let prefix = "OpenSpec Studio listening at "
        guard let line = received.split(separator: "\n").first(where: { $0.hasPrefix(prefix) }),
              let url = URL(string: String(line.dropFirst(prefix.count))),
              url.host == "127.0.0.1", let port = url.port, port > 0 else { return }
        serviceURL = url
        webView?.load(URLRequest(url: url))
    }

    private func showFailure(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "OpenSpec Studio couldn’t start"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        output.fileHandleForReading.readabilityHandler = nil
        if server.isRunning { server.terminate() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.host == serviceURL?.host && url.port == serviceURL?.port {
            decisionHandler(.allow)
        } else {
            if navigationAction.navigationType == .linkActivated,
               ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }
}
