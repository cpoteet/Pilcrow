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

    func applicationWillUnhide(_ notification: Notification) { controller?.wake() }

    func applicationDidBecomeActive(_ notification: Notification) {
        controller?.activated()
    }

    // Unsaved work is backed up as you type, so quitting doesn't ask, unless
    // the backups can't be written. The page gets a moment to settle its last
    // edits first.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let controller, controller.isReady else { return .terminateNow }
        controller.flush {
            let unsafe = controller.store.unsafeDocuments()
            NSApp.reply(toApplicationShouldTerminate: unsafe.isEmpty || self.askToLose(unsafe))
        }
        return .terminateLater
    }

    private func askToLose(_ names: [String]) -> Bool {
        controller?.showWindow()
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "Quit and lose your changes?"
        let what = names.count == 1 ? "\u{201C}\(names[0])\u{201D}" : "\(names.count) documents"
        alert.informativeText = "Pilcrow couldn\u{2019}t back up your changes to \(what). To keep them, go back and save first."
        alert.addButton(withTitle: "Go Back")
        alert.addButton(withTitle: "Quit Anyway").hasDestructiveAction = true
        return alert.runModal() == .alertSecondButtonReturn
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
        true
    }
}
