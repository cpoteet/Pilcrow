import AppKit
import UniformTypeIdentifiers

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var controller: EditorController?
    // Files handed over by Finder before the page was ready.
    private var pendingOpen: [String] = []

    // Before the app runs, so that WebKit starts up while AppKit does.
    func startEditor() {
        // Pilcrow has its own tabs, so the system's window tabs would only confuse.
        NSWindow.allowsAutomaticWindowTabbing = false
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
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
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
    // the backups can't be written or the page has stopped answering. The page
    // gets a moment to settle its last edits first.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let controller, controller.isReady else { return .terminateNow }
        controller.flush { answered in
            let unsafe = controller.store.unsafeDocuments()
            let quit = answered ? unsafe.isEmpty || self.askToLose(unsafe) : self.askStuck(unsafe)
            NSApp.reply(toApplicationShouldTerminate: quit)
        }
        return .terminateLater
    }

    private func askStuck(_ unsafe: [String]) -> Bool {
        controller?.showWindow()
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Pilcrow\u{2019}s document isn\u{2019}t responding"
        var words = "Your documents were backed up as you typed and come back when you open Pilcrow again, but the last few seconds of changes may be lost."
        if !unsafe.isEmpty {
            let what = unsafe.count == 1 ? "\u{201C}\(unsafe[0])\u{201D}" : "\(unsafe.count) documents"
            words += " Pilcrow couldn\u{2019}t back up \(what) at all."
        }
        alert.informativeText = words
        alert.addButton(withTitle: "Quit").hasDestructiveAction = !unsafe.isEmpty
        alert.addButton(withTitle: "Cancel")
        return alert.runModal() == .alertFirstButtonReturn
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
