import AppKit
import os
import UniformTypeIdentifiers
import WebKit

// Everything the page asks of the app arrives here as { cmd, ...args } and
// gets a reply. A failure replies with an error message that starts with an
// errno-style code (ENOENT, EACCES, EISDIR...), which the page relies on.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    private weak var controller: EditorController?
    private static let log = Logger(subsystem: "com.siolon.pilcrow", category: "editor")

    init(controller: EditorController) {
        self.controller = controller
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            return (nil, "EINVAL: bad message")
        }
        do {
            return (try await handle(cmd, body) ?? NSNull(), nil)
        } catch let error as FileError {
            return (nil, error.message)
        } catch {
            return (nil, "EIO: \(error.localizedDescription)")
        }
    }

    private func handle(_ cmd: String, _ args: [String: Any]) async throws -> Any? {
        guard let controller else { return nil }
        let window = controller.window
        let path = { (key: String) -> String in FileOps.expand(args[key] as? String ?? "") }

        switch cmd {
        case "ready":
            controller.pageReady()
            return nil

        case "storeSet":
            if let key = args["key"] as? String, let value = args["value"] as? String {
                controller.store.set(key: key, value: value)
            }
            return nil

        case "storeDrop":
            if let key = args["key"] as? String { controller.store.drop(key: key) }
            return nil

        case "read":
            let file = path("path")
            return try await FileOps.inBackground { try FileOps.read(file) }

        case "stat":
            let file = path("path")
            return try await FileOps.inBackground { try FileOps.stat(file) }

        case "write":
            let file = path("path")
            if let bytes = args["data"] as? String {
                guard let data = Data(base64Encoded: bytes) else { throw FileError("EINVAL: those aren\u{2019}t the bytes of a file") }
                return try await FileOps.inBackground(writes: true) { try FileOps.write(file, data: data) }
            }
            let text = args["text"] as? String ?? ""
            let encoding = args["encoding"] as? String ?? "utf-8"
            return try await FileOps.inBackground(writes: true) { try FileOps.write(file, text: text, encoding: encoding) }

        case "picture":
            return try await Pictures.load(path: args["path"] as? String, url: args["url"] as? String)

        case "rename":
            let file = path("path"), name = args["name"] as? String ?? ""
            return try await FileOps.inBackground(writes: true) { try FileOps.rename(file, to: name) }

        case "listDir":
            return try await controller.folders.list(path("path")).map { ["name": $0.name, "path": $0.path, "folder": $0.isFolder] as [String: Any] }

        case "watchDir":
            controller.folders.watch(path("path"))
            return nil

        case "reveal":
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path("path"))])
            return nil

        case "openURL":
            if let s = args["url"] as? String, let url = URL(string: s),
               ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(url)
            }
            return nil

        case "copy":
            NSPasteboard.general.clearContents()
            if let html = args["html"] as? String { NSPasteboard.general.setString(html, forType: .html) }
            NSPasteboard.general.setString(args["text"] as? String ?? "", forType: .string)
            return nil

        case "showSpelling":
            NSApp.sendAction(#selector(NSText.showGuessPanel(_:)), to: controller.webView, from: nil)
            return nil

        case "log":
            // The details name people's files, which other apps can read in the log.
            Self.log.error("\(args["summary"] as? String ?? "", privacy: .public) \(args["details"] as? String ?? "", privacy: .private)")
            return nil

        case "openPanel":
            let panel = NSOpenPanel()
            panel.message = "Open Markdown files"
            panel.allowsMultipleSelection = true
            panel.canChooseDirectories = false
            panel.allowedContentTypes = FileOps.documentTypes
            panel.directoryURL = FileOps.startingFolder(path("dir"))
            guard await panel.beginSheetModal(for: window) == .OK else { return nil }
            return panel.urls.map(\.path)

        case "folderPanel":
            let panel = NSOpenPanel()
            panel.message = "Choose a folder to show in the sidebar"
            panel.prompt = "Open"
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.canCreateDirectories = true
            panel.directoryURL = FileOps.startingFolder(path("dir"))
            guard await panel.beginSheetModal(for: window) == .OK else { return nil }
            return panel.url?.path

        case "imagePanel":
            let panel = NSOpenPanel()
            panel.message = "Choose an image"
            panel.allowsMultipleSelection = false
            panel.canChooseDirectories = false
            panel.allowedContentTypes = [.image]
            panel.directoryURL = FileOps.startingFolder(path("dir"))
            guard await panel.beginSheetModal(for: window) == .OK else { return nil }
            return panel.url?.path

        case "savePanel":
            let panel = NSSavePanel()
            panel.message = args["title"] as? String ?? ""
            panel.nameFieldStringValue = args["name"] as? String ?? "Untitled.md"
            switch args["type"] as? String {
            case "pdf": panel.allowedContentTypes = [.pdf]
            case "html": panel.allowedContentTypes = [.html]
            case "docx": panel.allowedContentTypes = [UTType("org.openxmlformats.wordprocessingml.document") ?? .data]
            default:
                panel.allowedContentTypes = FileOps.documentTypes
                panel.allowsOtherFileTypes = true
            }
            panel.isExtensionHidden = false
            panel.canCreateDirectories = true
            panel.directoryURL = FileOps.startingFolder(path("dir"))
            guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return nil }
            return url.path

        case "documentState":
            let name = args["name"] as? String ?? "Pilcrow"
            window.title = name
            window.isDocumentEdited = args["edited"] as? Bool ?? false
            if let p = args["path"] as? String, !p.isEmpty {
                window.representedURL = URL(fileURLWithPath: p)
            } else {
                window.representedURL = nil
            }
            return nil

        case "viewState":
            MainMenu.setViewState(
                view: args["view"] as? String ?? "canvas",
                sidebar: args["sidebar"] as? Bool ?? false,
                outline: args["outline"] as? Bool ?? false,
                linked: args["linked"] as? Bool ?? true,
                width: args["width"] as? String ?? "medium"
            )
            return nil

        case "setRecents":
            MainMenu.setRecents(
                paths: args["paths"] as? [String] ?? [],
                labels: args["labels"] as? [String] ?? [],
                target: controller
            )
            return nil

        case "isDefault":
            return FileOps.isDefaultApp()

        case "makeDefault":
            try await FileOps.makeDefaultApp()
            return nil

        case "exportPDF":
            try await controller.exportPDF(to: path("path"))
            return nil

        case "dragWindow":
            controller.dragWindow()
            return nil

        case "titlebarDoubleClick":
            controller.titlebarDoubleClick()
            return nil

        default:
            throw FileError("EINVAL: unknown command \(cmd)")
        }
    }
}
