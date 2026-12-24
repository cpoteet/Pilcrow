import AppKit
import WebKit

// The one window: a native frame around the editor page. The page draws its
// own title bar, so the window's title bar is transparent and the traffic
// lights sit inside the page's top bar.
@MainActor
final class EditorController: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, NSMenuItemValidation {
    let window: NSWindow
    let webView: EditorWebView
    let store = StateStore()
    private var bridge: Bridge!
    private(set) lazy var folders = FolderWatcher { [weak self] paths in
        self?.call("folderChanged", JS.array(paths))
    }
    private(set) var isReady = false
    var onReady: (() -> Void)?

    // Height of the page's top bar, which the traffic lights are centred in.
    private let barHeight: CGFloat = 48
    private var isPlacingLights = false
    private var lightsNeedPlacing = false

    override init() {
        // WebKit's own settings, until someone changes them in the Edit menu. See CLAUDE.md.
        UserDefaults.standard.register(defaults: ["WebContinuousSpellCheckingEnabled": true, "WebGrammarCheckingEnabled": false])
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(SchemeHandler(), forURLScheme: SchemeHandler.scheme)
        config.websiteDataStore = .nonPersistent()
        config.preferences.isElementFullscreenEnabled = false

        webView = EditorWebView(frame: .zero, configuration: config)
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1100, height: 760),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        super.init()

        bridge = Bridge(controller: self)
        let content = config.userContentController
        content.addScriptMessageHandler(bridge, contentWorld: .page, name: "pilcrow")
        content.addUserScript(WKUserScript(
            source: "window.__pilcrow = \(store.bootstrapJSON());",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = false
        webView.allowsBackForwardNavigationGestures = false
        // Until the page paints, show the desk colour rather than white.
        webView.underPageBackgroundColor = Self.desk
        webView.setValue(false, forKey: "drawsBackground")
        #if DEBUG
        webView.isInspectable = true
        #endif

        webView.onWheel = { [weak self] at in self?.call("wheel", "\(at.x),\(at.y)") }
        webView.onFileDrag = { [weak self] over in self?.call("dragging", over ? "true" : "false") }
        webView.onFileDrop = { [weak self] paths in
            self?.open(paths: paths)
            NSApp.activate()
        }

        store.onProblem = { [weak self] in self?.reportBackups() }

        window.title = "Pilcrow"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = Self.desk
        window.minSize = NSSize(width: 560, height: 420)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = webView
        window.tabbingMode = .disallowed
        window.setFrameAutosaveName("PilcrowWindow")
        if !window.setFrameUsingName("PilcrowWindow") { window.center() }
        watchTrafficLights()
    }

    // The page's desk colour, light and dark.
    static let desk = NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0x14 / 255, green: 0x11 / 255, blue: 0x17 / 255, alpha: 1)
            : NSColor(srgbRed: 0xE4 / 255, green: 0xDF / 255, blue: 0xE7 / 255, alpha: 1)
    }

    func start() {
        webView.load(URLRequest(url: URL(string: "\(SchemeHandler.scheme)://app/index.html")!))
        // On screen but unseen, so that the page can draw before the window is shown.
        window.alphaValue = 0
        window.ignoresMouseEvents = true
        window.makeFirstResponder(webView)
        window.makeKeyAndOrderFront(nil)
        // Show the window once the page has drawn, or soon regardless.
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(1.5))
            self?.showWindow()
        }
    }

    func pageReady() {
        guard !isReady else { return }
        isReady = true
        webView.callAsyncJavaScript("await new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)))", in: nil, in: .page) { [weak self] _ in
            self?.showWindow()
        }
        // Typing goes straight into the document, not the title field.
        window.makeFirstResponder(webView)
        call("focus")
        if store.problem != nil { reportBackups() }
        if let update { report(update) }
        checkForUpdate()
        onReady?()
    }

    func showWindow() {
        wake()
        if !window.isVisible {
            // Without this, opening the window tabs into the page's first
            // field, and typing would rename the document.
            window.makeFirstResponder(webView)
            window.makeKeyAndOrderFront(nil)
            layoutTrafficLights()
        } else if window.isMiniaturized {
            window.deminiaturize(nil)
        } else {
            window.makeKeyAndOrderFront(nil)
        }
    }

    // MARK: Talking to the page

    // argument is a JavaScript literal.
    private func call(_ function: String, _ argument: String = "") {
        guard isReady else { return }
        webView.evaluateJavaScript("window.pilcrow && pilcrow.\(function)(\(argument))")
    }

    func run(_ action: String) { call("run", JS.string(action)) }
    func open(paths: [String]) { call("open", JS.array(paths)) }
    func activated() {
        call("activated")
        checkForUpdate()
    }
    private func reportBackups() { call("backups", store.problem.map(JS.string) ?? "null") }

    private var update: UpdateChecker.Release?
    private var nextCheck = Date.distantPast

    // On opening and then once a day, or an hour after it didn't work.
    private func checkForUpdate() {
        guard isReady, Date() >= nextCheck else { return }
        nextCheck = Date().addingTimeInterval(24 * 60 * 60)
        Task {
            do {
                guard let found = try await UpdateChecker.check() else { return }
                update = found
                report(found)
            } catch {
                nextCheck = Date().addingTimeInterval(60 * 60)
            }
        }
    }

    private func report(_ update: UpdateChecker.Release) { call("update", JS.array([update.version, update.page])) }

    // Settle the page's edits, then write every backup to disk. The page hands
    // over what it hasn't heard back about: those messages may still be on their
    // way, and the app is about to go. done(false): the page didn't answer, and
    // only the backups it sent before are on disk.
    func flush(then done: @escaping @MainActor @Sendable (_ answered: Bool) -> Void) {
        afterFlush = done
        // A page that is stuck mustn't keep the app open.
        let stuck = after(3) { [weak self] in self?.finish(answered: false) }
        webView.evaluateJavaScript("0") { [weak self] _, _ in
            MainActor.assumeIsolated {
                stuck.invalidate()
                self?.settleFiles()
            }
        }
    }

    // First let files being saved or renamed finish, so that the backups have
    // their new names. A disk that has gone away mustn't keep the app open.
    private func settleFiles() {
        guard afterFlush != nil else { return }
        let limit = after(10) { [weak self] in self?.handOver() }
        webView.callAsyncJavaScript("await window.pilcrow?.settled()", in: nil, in: .page) { [weak self] _ in
            limit.invalidate()
            self?.handOver()
        }
    }

    // Run once: when everything is safe, or when the page has stopped answering.
    private var afterFlush: (@MainActor @Sendable (_ answered: Bool) -> Void)?
    private var handingOver = false

    private func handOver() {
        guard afterFlush != nil, !handingOver else { return }
        handingOver = true
        // Settling a long document's edits can take seconds, but not this long.
        let limit = after(10) { [weak self] in self?.finish(answered: false) }
        webView.evaluateJavaScript("window.pilcrow ? pilcrow.flush() : {}") { [weak self, store] changes, _ in
            MainActor.assumeIsolated {
                limit.invalidate()
                for (key, value) in changes as? [String: Any] ?? [:] {
                    if let value = value as? String { store.set(key: key, value: value) } else { store.drop(key: key) }
                }
                self?.finish(answered: true)
            }
        }
    }

    private func finish(answered: Bool) {
        handingOver = false
        guard let done = afterFlush else { return }
        afterFlush = nil
        store.waitForWrites()
        FileOps.waitForWrites()
        done(answered)
    }

    private func after(_ seconds: TimeInterval, _ work: @escaping @MainActor () -> Void) -> Timer {
        let timer = Timer(timeInterval: seconds, repeats: false) { _ in MainActor.assumeIsolated { work() } }
        RunLoop.main.add(timer, forMode: .common)
        return timer
    }

    // The menu bar sends each item's action name here.
    @objc func menuAction(_ sender: NSMenuItem) {
        if let name = sender.representedObject as? String { run(name) }
    }

    @objc func openRecent(_ sender: NSMenuItem) {
        if let path = sender.representedObject as? String { open(paths: [path]) }
    }

    @objc func clearRecents(_ sender: NSMenuItem) {
        run("clearRecents")
    }

    // The page can't tell this paste from another, so it is told first. A name
    // field in a panel takes it as usual.
    @objc func pastePlain(_ sender: Any?) {
        let paste = #selector(NSTextView.pasteAsPlainText(_:))
        if window.attachedSheet != nil { NSApp.sendAction(paste, to: nil, from: sender); return }
        webView.evaluateJavaScript("window.pilcrow && void pilcrow.plainPaste()") { [webView] _, _ in
            MainActor.assumeIsolated { _ = NSApp.sendAction(paste, to: webView, from: nil) }
        }
    }

    @objc func showAbout(_ sender: Any?) {
        NSApp.orderFrontStandardAboutPanel(options: [.credits: Credits.text()])
    }

    @objc func makeDefaultApp(_ sender: Any?) {
        run("makeDefault")
    }

    @objc func copyErrors(_ sender: Any?) {
        run("copyErrors")
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if hiding != nil { return false }
        switch item.action {
        case #selector(makeDefaultApp):
            let isDefault = FileOps.isDefaultApp()
            item.state = isDefault ? .on : .off
            return !isDefault
        case #selector(copyErrors):
            return !["", "[]"].contains(store.value("errors") ?? "")
        case #selector(menuAction):
            switch item.representedObject as? String {
            case "close":
                // The tab bar only shows with two tabs or more.
                item.title = savedTabCount() > 1 ? "Close Tab" : "Close"
            case "closeFolder":
                return !savedFolder().isEmpty
            default:
                break
            }
            return true
        default:
            return true
        }
    }

    // The page saves these as they change, so they are always current here.
    private func savedTabCount() -> Int {
        let tabs = store.value("tabs").flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        return (tabs?["ids"] as? [Any])?.count ?? 1
    }

    private func savedFolder() -> String {
        let folder = store.value("folder").flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        return folder?["root"] as? String ?? ""
    }

    @objc func printDocument(_ sender: Any?) {
        printOperation().runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    // The same pages Print makes, written straight to a file.
    func exportPDF(to path: String) async throws {
        guard exporting == nil else { throw FileError("EBUSY: another export is still running") }
        // Pages are made in a temporary file, so a failure leaves any file
        // already at the path as it was.
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).pdf")
        defer { try? FileManager.default.removeItem(at: temporary) }
        let operation = printOperation()
        operation.printInfo.jobDisposition = .save
        operation.printInfo.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = temporary
        operation.showsPrintPanel = false
        operation.showsProgressPanel = false
        let ok = await withCheckedContinuation { continuation in
            exporting = continuation
            operation.runModal(
                for: window, delegate: self,
                didRun: #selector(exportFinished(_:success:contextInfo:)), contextInfo: nil
            )
        }
        guard ok, let data = try? Data(contentsOf: temporary), !data.isEmpty else {
            throw FileError("EIO: macOS couldn\u{2019}t make the PDF")
        }
        do {
            try data.write(to: URL(fileURLWithPath: path), options: .atomic)
        } catch {
            throw FileOps.fileError(error)
        }
    }

    private var exporting: CheckedContinuation<Bool, Never>?

    // AppKit calls this from the thread that made the pages, not the main one.
    @objc private nonisolated func exportFinished(_ operation: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        Task { @MainActor in
            exporting?.resume(returning: success)
            exporting = nil
        }
    }

    private func printOperation() -> NSPrintOperation {
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        info.topMargin = 54
        info.bottomMargin = 54
        info.leftMargin = 54
        info.rightMargin = 54
        info.isVerticallyCentered = false
        info.isHorizontallyCentered = false
        let operation = webView.printOperation(with: info)
        operation.view?.frame = webView.bounds
        operation.jobTitle = window.title
        return operation
    }

    // MARK: Window chrome

    // Centre the traffic lights in the page's top bar, 16 points from the edge.
    func layoutTrafficLights() {
        guard !window.styleMask.contains(.fullScreen),
              let close = window.standardWindowButton(.closeButton),
              let mini = window.standardWindowButton(.miniaturizeButton),
              let zoom = window.standardWindowButton(.zoomButton),
              let titlebar = close.superview,
              let container = titlebar.superview
        else { return }
        isPlacingLights = true
        defer { isPlacingLights = false }
        var frame = container.frame
        frame.size.height = barHeight
        frame.origin.y = window.frame.height - barHeight
        container.frame = frame
        titlebar.frame = container.bounds
        for (i, button) in [close, mini, zoom].enumerated() {
            button.setFrameOrigin(NSPoint(
                x: 16 + CGFloat(i) * 20,
                y: ((barHeight - button.frame.height) / 2).rounded()
            ))
        }
    }

    // AppKit puts the title bar back to its own layout whenever the title, the
    // edited dot, the file or the appearance changes. Each time it does, centre
    // the lights again once it has finished, before the next frame is drawn.
    private func watchTrafficLights() {
        guard let zoom = window.standardWindowButton(.zoomButton),
              let container = zoom.superview?.superview
        else { return }
        for view in [container, zoom] {
            view.postsFrameChangedNotifications = true
            NotificationCenter.default.addObserver(
                self, selector: #selector(trafficLightsMoved), name: NSView.frameDidChangeNotification, object: view
            )
        }
    }

    @objc private func trafficLightsMoved(_ notification: Notification) {
        guard !isPlacingLights, !lightsNeedPlacing else { return }
        lightsNeedPlacing = true
        RunLoop.main.perform(inModes: [.common]) { [weak self] in
            MainActor.assumeIsolated {
                self?.lightsNeedPlacing = false
                self?.layoutTrafficLights()
            }
        }
    }

    // MARK: While hidden

    // Hide Pilcrow, letting go of what the page last drew. See CLAUDE.md.
    private var hiding: Task<Void, Never>?

    @objc func hideApp(_ sender: Any?) {
        guard hiding == nil else { return }
        guard window.isVisible, !window.isMiniaturized, window.attachedSheet == nil, exporting == nil else { return NSApp.hide(sender) }
        // Meanwhile the menu bar's shortcuts and clicks on the window do nothing.
        window.ignoresMouseEvents = true
        window.alphaValue = 0
        window.contentView = NSView()
        hiding = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(100))
            guard let self, !Task.isCancelled else { return }
            NSApp.hide(sender)
            hiding = nil
            window.alphaValue = 1
            window.ignoresMouseEvents = false
        }
    }

    func wake() {
        hiding?.cancel()
        hiding = nil
        window.alphaValue = 1
        window.ignoresMouseEvents = false
        guard window.contentView !== webView else { return }
        window.contentView = webView
        window.makeFirstResponder(webView)
        layoutTrafficLights()
    }

    func windowDidResize(_ notification: Notification) { layoutTrafficLights() }
    func windowDidBecomeKey(_ notification: Notification) { layoutTrafficLights() }

    func windowWillEnterFullScreen(_ notification: Notification) {
        webView.evaluateJavaScript("window.pilcrow && pilcrow.fullScreen(true)")
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        webView.evaluateJavaScript("window.pilcrow && pilcrow.fullScreen(false)")
        layoutTrafficLights()
    }

    // Dragging the page's top bar moves the window.
    func dragWindow() {
        guard NSEvent.pressedMouseButtons & 1 != 0, let event = webView.lastMouseDown else { return }
        window.performDrag(with: event)
    }

    // Follows System Settings › Desktop & Dock › Double-click a window's title bar.
    func titlebarDoubleClick() {
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "Minimize": window.performMiniaturize(nil)
        case "None": break
        default: window.performZoom(nil)
        }
    }

    // MARK: Web view delegates

    // The page never navigates away; links open in the default browser.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        preferences: WKWebpagePreferences
    ) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        guard let url = navigationAction.request.url else { return (.cancel, preferences) }
        // Only the app's own page, never a file on disk shown as one.
        if url.scheme == SchemeHandler.scheme { return (url.host == "app" ? .allow : .cancel, preferences) }
        if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
        return (.cancel, preferences)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    // If WebKit's content process ever dies, reload: every tab is backed up.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isReady = false
        store.waitForWrites()
        webView.configuration.userContentController.removeAllUserScripts()
        webView.configuration.userContentController.addUserScript(WKUserScript(
            source: "window.__pilcrow = \(store.bootstrapJSON());",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        webView.reload()
    }

    // Closing the window quits, and the window stays until that is settled.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }
}
