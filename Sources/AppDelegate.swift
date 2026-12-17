import AppKit
import UniformTypeIdentifiers

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var controller: EditorController?
    // Files handed over by Finder before the page was ready.
    private var pendingOpen: [String] = []

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Pilcrow has its own tabs, so the system's window tabs would only confuse.
        NSWindow.allowsAutomaticWindowTabbing = false
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let controller = EditorController()
        self.controller = controller
        NSApp.mainMenu = MainMenu.build(target: controller)
        controller.onReady = { [weak self] in
            guard let self else { return }
            if !self.pendingOpen.isEmpty {
                controller.open(paths: self.pendingOpen)
                self.pendingOpen = []
            }
        }
        controller.start()
        NSApp.activate()
    }

    // Finder: double-click, Open With, or a drop on the Dock icon.
    func application(_ application: NSApplication, open urls: [URL]) {
        let paths = urls.filter(\.isFileURL).map(\.path)
        guard !paths.isEmpty else { return }
        if let controller, controller.isReady {
            controller.open(paths: paths)
            controller.showWindow()
        } else {
            pendingOpen.append(contentsOf: paths)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        controller?.showWindow()
        return true
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        controller?.activated()
    }

    // Unsaved work is backed up as you type, so quitting never asks. The page
    // gets a moment to settle its last edits first.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let controller, controller.isReady else { return .terminateNow }
        controller.flush {
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
        true
    }
}
