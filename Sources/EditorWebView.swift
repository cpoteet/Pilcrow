import AppKit
import WebKit

// The web view, with a context menu trimmed to what makes sense in an editor,
// and the last mouse-down kept so the page's top bar can drag the window.
@MainActor
final class EditorWebView: WKWebView {
    private(set) var lastMouseDown: NSEvent?

    override func mouseDown(with event: NSEvent) {
        lastMouseDown = event
        super.mouseDown(with: event)
    }

    // A scroll by hand begins, at a place in the page. See CLAUDE.md.
    var onWheel: ((NSPoint) -> Void)?

    override func scrollWheel(with event: NSEvent) {
        let isWheelStep = event.phase.isEmpty && event.momentumPhase.isEmpty
        if event.phase == .began || isWheelStep { onWheel?(convert(event.locationInWindow, from: nil)) }
        super.scrollWheel(with: event)
    }

    // The page sees shortcuts first, so a stuck page would keep Command-Q from quitting.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
           event.charactersIgnoringModifiers == "q",
           NSApp.mainMenu?.performKeyEquivalent(with: event) == true {
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    // Files dragged in from Finder are opened where they are, rather than handed
    // to the page, which would only see a copy of what is in them.
    var onFileDrag: ((Bool) -> Void)?
    var onFileDrop: (([String]) -> Void)?
    private var isDraggingFiles = false

    private func filePaths(_ info: any NSDraggingInfo) -> [String] {
        // Dragging a picture out of the page itself isn't a file to open.
        guard (info.draggingSource as? NSView) !== self else { return [] }
        let urls = info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
        return (urls as? [URL] ?? []).map(\.path)
    }

    override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
        isDraggingFiles = !filePaths(sender).isEmpty
        guard isDraggingFiles else { return super.draggingEntered(sender) }
        onFileDrag?(true)
        return .copy
    }

    override func draggingUpdated(_ sender: any NSDraggingInfo) -> NSDragOperation {
        isDraggingFiles ? .copy : super.draggingUpdated(sender)
    }

    override func draggingExited(_ sender: (any NSDraggingInfo)?) {
        guard isDraggingFiles else { return super.draggingExited(sender) }
        isDraggingFiles = false
        onFileDrag?(false)
    }

    override func prepareForDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        isDraggingFiles || super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        guard isDraggingFiles else { return super.performDragOperation(sender) }
        isDraggingFiles = false
        onFileDrag?(false)
        onFileDrop?(filePaths(sender))
        return true
    }

    override func concludeDragOperation(_ sender: (any NSDraggingInfo)?) {
        // WebKit didn't see this drag begin, so it mustn't see it end.
        if let sender, !filePaths(sender).isEmpty { return }
        super.concludeDragOperation(sender)
    }

    // No Reload, Back or Inspect Element: they would only lose your place.
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        let unwanted: Set<String> = [
            "WKMenuItemIdentifierReload",
            "WKMenuItemIdentifierGoBack",
            "WKMenuItemIdentifierGoForward",
            "WKMenuItemIdentifierInspectElement",
            "WKMenuItemIdentifierOpenLinkInNewWindow",
            "WKMenuItemIdentifierDownloadLinkedFile",
            "WKMenuItemIdentifierOpenImageInNewWindow",
            "WKMenuItemIdentifierDownloadImage",
            "WKMenuItemIdentifierOpenFrameInNewWindow",
        ]
        for item in menu.items where unwanted.contains(item.identifier?.rawValue ?? "") {
            menu.removeItem(item)
        }
        // Tidy separators left at the ends or doubled up.
        while menu.items.first?.isSeparatorItem == true { menu.removeItem(at: 0) }
        while menu.items.last?.isSeparatorItem == true { menu.removeItem(at: menu.items.count - 1) }
        var previousWasSeparator = false
        for item in menu.items {
            if item.isSeparatorItem && previousWasSeparator { menu.removeItem(item) }
            previousWasSeparator = item.isSeparatorItem
        }
        super.willOpenMenu(menu, with: event)
    }
}
