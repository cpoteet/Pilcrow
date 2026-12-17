import AppKit

// The menu bar. Most items run a named action in the page, the same actions
// the toolbar uses; Cut, Copy, Paste and Select All go to the web view.
@MainActor
enum MainMenu {
    private static var recentMenu = NSMenu(title: "Open Recent")
    private static var viewItems: [String: NSMenuItem] = [:]
    private static var widthItems: [String: NSMenuItem] = [:]
    private static var outlineItem: NSMenuItem?
    private static var sidebarItem: NSMenuItem?
    private static var linkedItem: NSMenuItem?

    static func build(target: EditorController) -> NSMenu {
        let main = NSMenu()

        // Pilcrow
        let app = submenu(main, "Pilcrow")
        app.addItem(withTitle: "About Pilcrow", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        let makeDefault = app.addItem(withTitle: "Make Pilcrow the Default for Markdown", action: #selector(EditorController.makeDefaultApp(_:)), keyEquivalent: "")
        makeDefault.target = target
        app.addItem(.separator())
        let services = app.addItem(withTitle: "Services", action: nil, keyEquivalent: "")
        let servicesMenu = NSMenu(title: "Services")
        services.submenu = servicesMenu
        NSApp.servicesMenu = servicesMenu
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Pilcrow", action: #selector(EditorController.hideApp(_:)), keyEquivalent: "h").target = target
        let others = app.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        others.keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Quit Pilcrow", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // File
        let file = submenu(main, "File")
        action(file, "New", "new", "n", target: target)
        action(file, "Open\u{2026}", "open", "o", target: target)
        action(file, "Open Folder\u{2026}", "openFolder", "o", [.command, .option], target: target)
        action(file, "Close Folder", "closeFolder", "", target: target)
        let recent = file.addItem(withTitle: "Open Recent", action: nil, keyEquivalent: "")
        recent.submenu = recentMenu
        file.addItem(.separator())
        action(file, "Close Tab", "close", "w", target: target)
        action(file, "Save", "save", "s", target: target)
        action(file, "Save As\u{2026}", "saveAs", "s", [.command, .shift], target: target)
        file.addItem(.separator())
        action(file, "Export as PDF\u{2026}", "exportPDF", "", target: target)
        action(file, "Export as Word\u{2026}", "exportWord", "", target: target)
        action(file, "Export as HTML\u{2026}", "exportHTML", "", target: target)
        file.addItem(.separator())
        let print = file.addItem(withTitle: "Print\u{2026}", action: #selector(EditorController.printDocument(_:)), keyEquivalent: "p")
        print.target = target

        // Edit
        let edit = submenu(main, "Edit")
        action(edit, "Undo", "undo", "z", target: target)
        action(edit, "Redo", "redo", "z", [.command, .shift], target: target)
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        action(edit, "Copy Markdown", "copyMarkdown", "", target: target)
        action(edit, "Copy as Rich Text", "copyRich", "", target: target)
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        let plain = edit.addItem(withTitle: "Paste as Plain Text", action: #selector(EditorController.pastePlain(_:)), keyEquivalent: "v")
        plain.target = target
        plain.keyEquivalentModifierMask = [.command, .option, .shift]
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        let find = edit.addItem(withTitle: "Find", action: nil, keyEquivalent: "")
        let findMenu = NSMenu(title: "Find")
        find.submenu = findMenu
        action(findMenu, "Find and Replace\u{2026}", "find", "f", target: target)
        action(findMenu, "Find Next", "findNext", "g", target: target)
        action(findMenu, "Find Previous", "findPrev", "g", [.command, .shift], target: target)
        // The web view does these, says which are on, and remembers them.
        let spelling = edit.addItem(withTitle: "Spelling and Grammar", action: nil, keyEquivalent: "")
        let spellingMenu = NSMenu(title: "Spelling and Grammar")
        spelling.submenu = spellingMenu
        spellingMenu.addItem(withTitle: "Show Spelling and Grammar", action: #selector(NSText.showGuessPanel(_:)), keyEquivalent: ":")
        spellingMenu.addItem(withTitle: "Check Document Now", action: #selector(NSText.checkSpelling(_:)), keyEquivalent: ";")
        spellingMenu.addItem(.separator())
        spellingMenu.addItem(withTitle: "Check Spelling While Typing", action: #selector(NSTextView.toggleContinuousSpellChecking(_:)), keyEquivalent: "")
        spellingMenu.addItem(withTitle: "Check Grammar With Spelling", action: #selector(NSTextView.toggleGrammarChecking(_:)), keyEquivalent: "")
        spellingMenu.addItem(withTitle: "Correct Spelling Automatically", action: #selector(NSTextView.toggleAutomaticSpellingCorrection(_:)), keyEquivalent: "")
        let substitutions = edit.addItem(withTitle: "Substitutions", action: nil, keyEquivalent: "")
        let substitutionsMenu = NSMenu(title: "Substitutions")
        substitutions.submenu = substitutionsMenu
        substitutionsMenu.addItem(withTitle: "Smart Quotes", action: #selector(NSTextView.toggleAutomaticQuoteSubstitution(_:)), keyEquivalent: "")
        substitutionsMenu.addItem(withTitle: "Smart Dashes", action: #selector(NSTextView.toggleAutomaticDashSubstitution(_:)), keyEquivalent: "")
        substitutionsMenu.addItem(withTitle: "Text Replacement", action: #selector(NSTextView.toggleAutomaticTextReplacement(_:)), keyEquivalent: "")

        // Format
        let format = submenu(main, "Format")
        action(format, "Plain Text", "text", "0", [.command, .option], target: target)
        for level in 1...6 {
            action(format, "Heading \(level)", "h\(level)", "\(level)", [.command, .option], target: target)
        }
        format.addItem(.separator())
        action(format, "Bold", "bold", "b", target: target)
        action(format, "Italic", "italic", "i", target: target)
        action(format, "Strikethrough", "strike", "x", [.command, .shift], target: target)
        action(format, "Inline Code", "code", "e", target: target)
        action(format, "Clear Formatting", "clear", "\\", target: target)
        format.addItem(.separator())
        action(format, "Bulleted List", "bullet", "8", [.command, .shift], target: target)
        action(format, "Numbered List", "ordered", "7", [.command, .shift], target: target)
        action(format, "Task List", "task", "9", [.command, .shift], target: target)
        action(format, "Nest Item", "indent", "]", target: target)
        action(format, "Move Item Out", "outdent", "[", target: target)
        format.addItem(.separator())
        action(format, "Link\u{2026}", "link", "k", target: target)
        action(format, "Image\u{2026}", "image", "", target: target)
        action(format, "Table\u{2026}", "table", "", target: target)
        action(format, "Quote", "quote", "b", [.command, .shift], target: target)
        action(format, "Code Block", "codeblock", "c", [.command, .option], target: target)
        action(format, "Divider", "rule", "", target: target)
        action(format, "Footnote", "footnote", "", target: target)

        // View
        let view = submenu(main, "View")
        viewItems["canvas"] = action(view, "Canvas", "canvas", "1", target: target)
        viewItems["split"] = action(view, "Split", "split", "2", target: target)
        viewItems["markdown"] = action(view, "Markdown", "markdown", "3", target: target)
        view.addItem(.separator())
        sidebarItem = action(view, "Show Sidebar", "sidebar", "s", [.command, .control], target: target)
        outlineItem = action(view, "Outline", "outline", "o", [.command, .shift], target: target)
        linkedItem = action(view, "Scroll Together in Split", "linked", "", target: target)
        view.addItem(.separator())
        let width = view.addItem(withTitle: "Line Width", action: nil, keyEquivalent: "")
        let widthMenu = NSMenu(title: "Line Width")
        width.submenu = widthMenu
        for title in ["Narrow", "Medium", "Wide"] {
            widthItems[title.lowercased()] = action(widthMenu, title, title.lowercased(), "", target: target)
        }
        action(view, "Bigger Text", "bigger", "+", target: target)
        action(view, "Smaller Text", "smaller", "-", target: target)
        action(view, "Actual Size", "actualSize", "0", target: target)
        view.addItem(.separator())
        let full = view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]

        // Window
        let windowMenu = submenu(main, "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        action(windowMenu, "Show Next Tab", "next", "\t", [.control], target: target)
        action(windowMenu, "Show Previous Tab", "prev", "\t", [.control, .shift], target: target)
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windowMenu

        // Help
        let help = submenu(main, "Help")
        action(help, "Quick Reference", "reference", "/", target: target)
        action(help, "A Tour of Pilcrow", "tour", "", target: target)
        let errors = help.addItem(withTitle: "Copy Error Details", action: #selector(EditorController.copyErrors(_:)), keyEquivalent: "")
        errors.target = target
        NSApp.helpMenu = help

        setRecents(paths: [], labels: [], target: target)
        return main
    }

    private static func submenu(_ main: NSMenu, _ title: String) -> NSMenu {
        let item = main.addItem(withTitle: title, action: nil, keyEquivalent: "")
        let menu = NSMenu(title: title)
        item.submenu = menu
        return menu
    }

    @discardableResult
    private static func action(
        _ menu: NSMenu,
        _ title: String,
        _ name: String,
        _ key: String,
        _ modifiers: NSEvent.ModifierFlags = [.command],
        target: EditorController
    ) -> NSMenuItem {
        let item = menu.addItem(withTitle: title, action: #selector(EditorController.menuAction(_:)), keyEquivalent: key)
        item.keyEquivalentModifierMask = key.isEmpty ? [] : modifiers
        item.representedObject = name
        item.target = target
        return item
    }

    static func setRecents(paths: [String], labels: [String], target: EditorController) {
        recentMenu.removeAllItems()
        for (i, path) in paths.enumerated() {
            let item = recentMenu.addItem(
                withTitle: i < labels.count ? labels[i] : path,
                action: #selector(EditorController.openRecent(_:)),
                keyEquivalent: ""
            )
            item.representedObject = path
            item.target = target
            item.image = NSWorkspace.shared.icon(forFile: path)
            item.image?.size = NSSize(width: 16, height: 16)
        }
        if paths.isEmpty {
            recentMenu.addItem(withTitle: "No Recent Files", action: nil, keyEquivalent: "").isEnabled = false
        } else {
            recentMenu.addItem(.separator())
            let clear = recentMenu.addItem(withTitle: "Clear Menu", action: #selector(EditorController.clearRecents(_:)), keyEquivalent: "")
            clear.target = target
        }
    }

    static func setViewState(view: String, sidebar: Bool, outline: Bool, linked: Bool, width: String) {
        for (name, item) in viewItems { item.state = name == view ? .on : .off }
        for (name, item) in widthItems { item.state = name == width ? .on : .off }
        sidebarItem?.title = sidebar ? "Hide Sidebar" : "Show Sidebar"
        outlineItem?.state = outline ? .on : .off
        linkedItem?.state = linked ? .on : .off
    }
}
