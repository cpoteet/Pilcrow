import AppKit

// Pilcrow starts here: an AppKit app with one window that hosts the editor.
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    delegate.startEditor()
    app.run()
}
