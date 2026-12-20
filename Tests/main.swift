import AppKit
import ImageIO
import UniformTypeIdentifiers

// Small checks of the native side. Run with ./test.sh.
var failures = 0
@MainActor
func check(_ ok: Bool, _ what: String, line: Int = #line) {
    if !ok {
        failures += 1
        print("✗ \(what) (line \(line))")
    }
}

// JavaScript literals survive quotes, newlines and non-ASCII.
check(JS.string("a\"b\nc") == "\"a\\\"b\\nc\"", "JS.string escapes")
check(JS.array(["/x y/é.md"]).contains("é.md"), "JS.array keeps text")

// File errors carry the errno codes the page relies on.
let missing = "/nonexistent-\(UUID().uuidString)/a.md"
do {
    _ = try FileOps.stat(missing)
    check(false, "stat of a missing file throws")
} catch let e as FileError {
    check(e.message.hasPrefix("ENOENT"), "missing file is ENOENT, got \(e.message)")
} catch {
    check(false, "unexpected error \(error)")
}

// Writing and reading back round-trips bytes and reports a modification time.
let dir = FileManager.default.temporaryDirectory.appendingPathComponent("pilcrow-tests-\(UUID().uuidString)")
try! FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
let path = dir.appendingPathComponent("doc.md").path
let text = "\u{FEFF}# Héllo\r\n\r\nWorld\r\n"
let mtime = try! FileOps.write(path, text: text)
check(mtime > 0, "write returns a modification time")
let read = try! FileOps.read(path)
let data = Data(base64Encoded: read["data"] as! String)!
check(data == Data(text.utf8), "read returns the bytes written")
check(read["mtime"] as? Double == mtime, "read and write agree on the modification time")
// UTF-16 in either byte order, with the mark the page puts in front.
let wide = dir.appendingPathComponent("wide.md").path
_ = try! FileOps.write(wide, text: "\u{FEFF}H\u{E9}\u{1F600}", encoding: "utf-16le")
check(FileManager.default.contents(atPath: wide) == Data([0xFF, 0xFE, 0x48, 0, 0xE9, 0, 0x3D, 0xD8, 0, 0xDE]), "UTF-16 little-endian")
_ = try! FileOps.write(wide, text: "\u{FEFF}H\u{E9}\u{1F600}", encoding: "utf-16be")
check(FileManager.default.contents(atPath: wide) == Data([0xFE, 0xFF, 0, 0x48, 0, 0xE9, 0xD8, 0x3D, 0xDE, 0]), "UTF-16 big-endian")
do {
    _ = try FileOps.read(dir.path)
    check(false, "reading a folder throws")
} catch let e as FileError {
    check(e.message.hasPrefix("EISDIR"), "a folder is EISDIR, got \(e.message)")
} catch {
    check(false, "unexpected error \(error)")
}
// Saving through a symbolic link changes the file it points to, not the link.
let link = dir.appendingPathComponent("link.md").path
try! FileManager.default.createSymbolicLink(atPath: link, withDestinationPath: path)
let linkTime = try! FileOps.write(link, text: "new")
check((try? FileManager.default.destinationOfSymbolicLink(atPath: link)) != nil, "a link is still a link after saving")
check(FileManager.default.contents(atPath: path) == Data("new".utf8), "saving a link writes its target")
check(try! FileOps.stat(path)["mtime"] as? Double == linkTime, "a link reports its target's modification time")

// Saving keeps what the file carries besides its text: Finder tags and other
// attributes, its creation date and its permissions.
let kept = dir.appendingPathComponent("kept.md").path
_ = try! FileOps.write(kept, text: "old")
try! (URL(fileURLWithPath: kept) as NSURL).setResourceValue(["Blue", "Draft"], forKey: .tagNamesKey)
setxattr(kept, "com.example.note", "hello", 5, 0, 0)
let born = Date(timeIntervalSince1970: 1_000_000_000)
try! FileManager.default.setAttributes([.creationDate: born, .posixPermissions: 0o640], ofItemAtPath: kept)
_ = try! FileOps.write(kept, text: "new")
check(FileManager.default.contents(atPath: kept) == Data("new".utf8), "the new text is saved")
check((try? URL(fileURLWithPath: kept).resourceValues(forKeys: [.tagNamesKey]))?.tagNames == ["Blue", "Draft"], "saving keeps Finder tags")
check(getxattr(kept, "com.example.note", nil, 0, 0, 0) == 5, "saving keeps other attributes")
let keptAttributes = try! FileManager.default.attributesOfItem(atPath: kept)
check(keptAttributes[.creationDate] as? Date == born, "saving keeps the creation date")
check((keptAttributes[.posixPermissions] as? NSNumber)?.intValue == 0o640, "saving keeps the permissions")
try! FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: kept)
do {
    _ = try FileOps.write(kept, text: "no")
    check(false, "a read-only file is refused")
} catch {
    check((error as? FileError)?.message.hasPrefix("EACCES: the file is read-only") == true, "a read-only file is EACCES and says so, got \(error)")
}
check(FileManager.default.contents(atPath: kept) == Data("new".utf8), "a refused save changes nothing")
// Locked in Finder.
let locked = dir.appendingPathComponent("locked.md").path
_ = try! FileOps.write(locked, text: "old")
try! FileManager.default.setAttributes([.immutable: true], ofItemAtPath: locked)
do {
    _ = try FileOps.write(locked, text: "no")
    check(false, "a locked file is refused")
} catch {
    check((error as? FileError)?.message.hasPrefix("EPERM: the file is locked") == true, "a locked file is EPERM and says so, got \(error)")
}
try! FileManager.default.setAttributes([.immutable: false], ofItemAtPath: locked)
check(FileManager.default.contents(atPath: locked) == Data("old".utf8), "a locked file is left as it was")
// A folder where the document used to be is left alone.
let usurper = dir.appendingPathComponent("usurper.md").path
try! FileManager.default.createDirectory(atPath: usurper, withIntermediateDirectories: true)
_ = try! FileOps.write(usurper + "/inside.md", text: "inside")
do {
    _ = try FileOps.write(usurper, text: "document")
    check(false, "saving over a folder throws")
} catch {
    check((error as? FileError)?.message.hasPrefix("EISDIR") == true, "saving over a folder is EISDIR, got \(error)")
}
check(FileManager.default.contents(atPath: usurper + "/inside.md") == Data("inside".utf8), "what is in the folder stays")
check(try! FileOps.stat(link)["id"] as? String == FileOps.stat(path)["id"] as? String, "a link and its target have one id")
check(FileOps.expand("~/x") == NSHomeDirectory() + "/x", "tilde expands")

// What a throwing call's error starts with, or "" if it didn't throw.
func code(_ body: () throws -> Void) -> String {
    do {
        try body()
        return ""
    } catch {
        return String(((error as? FileError)?.message ?? "\(error)").prefix { $0 != ":" })
    }
}

// Renaming keeps the contents, never replaces a file, and can change only the case.
let files = FileManager.default
let folder = dir.appendingPathComponent("rename").path
try! files.createDirectory(atPath: folder, withIntermediateDirectories: true)
_ = try! FileOps.write(folder + "/one.md", text: "1")
_ = try! FileOps.write(folder + "/two.md", text: "2")
check(code { _ = try FileOps.rename(folder + "/one.md", to: "two.md") } == "EEXIST", "renaming onto another file is EEXIST")
// Only where "two.md" and "TWO.md" are one name, as they are on most Macs.
if files.fileExists(atPath: folder + "/TWO.md") {
    check(code { _ = try FileOps.rename(folder + "/one.md", to: "TWO.md") } == "EEXIST", "renaming onto another file in another case is EEXIST")
}
check(files.contents(atPath: folder + "/two.md") == Data("2".utf8), "the other file is untouched")
for bad in ["", ".md", "a/b.md", "a:b.md"] {
    check(code { _ = try FileOps.rename(folder + "/one.md", to: bad) } == "EINVAL", "\"\(bad)\" is refused")
}
check(code { _ = try FileOps.rename(folder + "/gone.md", to: "x.md") } == "ENOENT", "renaming a missing file is ENOENT")
check(try! FileOps.rename(folder + "/one.md", to: "Caf\u{E9}.md") == folder + "/Caf\u{E9}.md", "rename returns the new path")
check(!files.fileExists(atPath: folder + "/one.md"), "the old name is gone")
_ = try! FileOps.rename(folder + "/two.md", to: "Two.md")
check(try! files.contentsOfDirectory(atPath: folder).contains("Two.md"), "only the case can change")

// Folders first, then Markdown and text files, by name whatever the case.
let tree = dir.appendingPathComponent("tree").path
for name in ["beta", "Alpha", ".hidden", "Thing.app"] {
    try! files.createDirectory(atPath: tree + "/" + name, withIntermediateDirectories: true)
}
for name in ["b.md", "A.markdown", "c.TXT", "note10.md", "note2.md", "photo.png", ".secret.md", "d.mdown", "e.mkd"] {
    _ = try! FileOps.write(tree + "/" + name, text: "")
}
try! files.createSymbolicLink(atPath: tree + "/linked", withDestinationPath: folder)
let listing = try! FileOps.listDir(tree)
check(
    listing.map(\.name) == ["Alpha", "beta", "linked", "A.markdown", "b.md", "c.TXT", "d.mdown", "e.mkd", "note2.md", "note10.md"],
    "listDir order, got \(listing.map(\.name))"
)
check(listing.prefix(3).allSatisfy(\.isFolder) && !listing[3].isFolder, "folders are marked")
check(listing[3].path == tree + "/A.markdown", "entries carry their path")
check(try! FileOps.listDir(tree + "/linked").first?.path.hasPrefix(tree + "/linked/") == true, "a linked folder opens, under its own path")
check(code { _ = try FileOps.listDir(tree + "/gone") } == "ENOENT", "listing a missing folder is ENOENT")

// Build folders and Xcode's bundles are not listed, and a folder counts as
// holding Markdown however deep it is, but not for what is in those.
let project = dir.appendingPathComponent("project").path
for name in ["Assets.xcassets/AccentColor.colorset", "node_modules/pkg", "dist", "site/demo/editor", "site/build", "deep/a/b/c", "text", "docs", ".git"] {
    try! files.createDirectory(atPath: project + "/" + name, withIntermediateDirectories: true)
}
for name in ["node_modules/pkg/README.md", "dist/x.md", "site/build/x.md", "deep/a/b/c/note.MD", "text/robots.txt", "docs/a.md", "site/.hidden.md"] {
    _ = try! FileOps.write(project + "/" + name, text: "")
}
check(try! FileOps.listDir(project).map(\.name) == ["deep", "docs", "site", "text"], "bundles and build folders are left out")
check(FileOps.holdsMarkdown(project + "/deep") && FileOps.holdsMarkdown(project + "/docs"), "Markdown is found at any depth")
check(!FileOps.holdsMarkdown(project + "/site") && !FileOps.holdsMarkdown(project + "/text"), "a folder without Markdown is known")
try! files.createDirectory(atPath: project + "/links/in", withIntermediateDirectories: true)
try! files.createSymbolicLink(atPath: project + "/links/in/up", withDestinationPath: project + "/links")
check(!FileOps.holdsMarkdown(project + "/links"), "links in a circle end")
try! files.createSymbolicLink(atPath: project + "/links/docs", withDestinationPath: project + "/docs")
check(FileOps.holdsMarkdown(project + "/links"), "Markdown is found through a link")
check(FileOps.holdsMarkdown(project + "/site", limit: 1), "a tree too big to search is kept")

// Versions are compared number by number, and only this repository's releases count.
check(UpdateChecker.isNewer("1.10.0", than: "1.9.9") && UpdateChecker.isNewer("1.0.1", than: "1.0") && UpdateChecker.isNewer("2", than: "1.9"), "newer versions")
check(!UpdateChecker.isNewer("1.0.0", than: "1.0") && !UpdateChecker.isNewer("1.0.0", than: "1.0.1") && !UpdateChecker.isNewer("1.1.0-beta", than: "1.0.0"), "versions that aren't newer")
let releases = "https://github.com/cpoteet/Pilcrow/releases/tag/v1.1.0"
func release(_ page: String) -> Data { Data(#"{"tag_name":"v1.1.0","html_url":"\#(page)"}"#.utf8) }
check(UpdateChecker.release(in: release(releases), newerThan: "1.0.0") == .init(version: "1.1.0", page: releases), "a newer release is found")
check(UpdateChecker.release(in: release(releases), newerThan: "1.1.0") == nil, "the same release isn't")
check(UpdateChecker.release(in: release("https://example.com/v1.1.0"), newerThan: "1.0.0") == nil, "a page elsewhere isn't linked to")
check(UpdateChecker.release(in: Data("<html>".utf8), newerThan: "1.0.0") == nil, "an answer that isn't JSON is nothing")

// Backups that can't be written are reported, kept track of and tried again.
@MainActor
func checkBackups() {
    let folder = dir.appendingPathComponent("state")
    let store = StateStore(directory: folder)
    var reports: [String?] = []
    store.onProblem = { reports.append(store.problem) }
    func settle() {
        store.waitForWrites()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    store.set(key: "tabs", value: #"{"ids":["a","b","c","d"]}"#)
    store.set(key: "tab.a", value: #"{"text":"same","saved":null,"name":"a.md","path":"/a.md"}"#)
    store.set(key: "tab.b", value: #"{"text":"old","saved":"","name":"Untitled","path":null}"#)
    settle()
    check(reports.isEmpty && store.unsafeDocuments().isEmpty, "working backups report nothing")

    try! files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
    store.set(key: "prefs", value: "{}")
    settle()
    check(reports.isEmpty && store.unsafeDocuments().isEmpty, "a preference that isn't saved loses no work")
    store.set(key: "tab.a", value: #"{"text":"same","saved":null,"name":"a.md","path":"/a.md","sel":1}"#)
    settle()
    check(reports.count == 1 && reports[0] == "EACCES", "a backup that fails is reported, got \(reports)")
    check(store.unsafeDocuments().isEmpty, "a saved document isn't at risk")
    store.set(key: "tab.b", value: #"{"text":"new","saved":"","name":"Untitled","path":null}"#)
    store.set(key: "tab.c", value: #"{"text":"","saved":"gone","name":"c.md","path":"/c.md"}"#)
    store.set(key: "tab.d", value: #"{"text":" \n","saved":"","name":"Untitled","path":null}"#)
    settle()
    check(store.unsafeDocuments() == ["Untitled", "c.md"], "changes at risk are named, got \(store.unsafeDocuments())")
    check(reports.count == 1, "one problem is reported once")
    store.drop(key: "tab.b")
    store.drop(key: "tab.c")
    store.set(key: "tabs", value: #"{"ids":["a","d"]}"#)
    check(store.unsafeDocuments().isEmpty, "a closed tab isn't at risk")
    store.set(key: "tab.e", value: #"{"text":"\u00e9","saved":"e\u0301","name":"e.md","path":"/e.md"}"#)
    store.set(key: "tabs", value: #"{"ids":["a","b","d","e"]}"#)
    store.set(key: "tab.b", value: #"{"text":"new","saved":"","name":"Untitled","path":null}"#)
    settle()
    check(store.unsafeDocuments() == ["Untitled", "e.md"], "an accent stored another way is a change, got \(store.unsafeDocuments())")

    try! files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
    check(store.unsafeDocuments().isEmpty, "quitting tries once more")
    settle()
    check(reports.count == 2 && reports[1] == nil, "working again is reported")
    check(StateStore(directory: folder).value("tab.b")?.contains("new") == true, "what failed is on disk in the end")

    // Only which tab is in front isn't saved: the tabs themselves are.
    try! files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
    store.set(key: "tabs", value: #"{"ids":["a","b","d","e"],"active":"b"}"#)
    check(store.unsafeDocuments().isEmpty, "backups in the list on disk are safe")
    // The last backup that failed goes with its tab.
    store.set(key: "tab.b", value: #"{"text":"newer","saved":"","name":"Untitled","path":null}"#)
    settle()
    check(store.problem == "EACCES", "a backup fails again")
    store.drop(key: "tab.b")
    try! files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
    store.set(key: "tabs", value: #"{"ids":["a","d","e"]}"#)
    settle()
    check(store.problem == nil, "closing the tab that failed clears the problem")

    try! files.removeItem(at: folder)
    store.set(key: "tab.a", value: #"{"text":"newer","saved":"","name":"a.md","path":"/a.md"}"#)
    check(store.unsafeDocuments().isEmpty, "a folder that has gone is made again")
    let again = StateStore(directory: folder)
    check(again.value("tabs") != nil && again.value("tab.e") != nil && again.value("prefs") != nil, "with everything that was in it")
}
checkBackups()

// Pictures for a Word file: what Word can show stays as it is, the rest is
// converted, and a photo taken sideways is turned.
@MainActor func checkPictures() {
    func picture(_ type: UTType, orientation: Int = 1) -> Data {
        let context = CGContext(
            data: nil, width: 40, height: 20, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        )!
        let out = NSMutableData()
        let destination = CGImageDestinationCreateWithData(out, type.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, context.makeImage()!, [kCGImagePropertyOrientation: orientation] as CFDictionary)
        CGImageDestinationFinalize(destination)
        return out as Data
    }
    func result(_ data: Data) -> (type: String, width: Int, height: Int, data: Data)? {
        guard let r = try? Pictures.convert(data) else { return nil }
        return (r["type"] as! String, r["width"] as! Int, r["height"] as! Int, Data(base64Encoded: r["data"] as! String)!)
    }
    let png = picture(.png)
    check(result(png).map { $0.type == "png" && $0.data == png && $0.width == 40 } == true, "a PNG stays as it is")
    check(result(picture(.tiff))?.type == "png", "a TIFF becomes a PNG")
    check(result(picture(.heic))?.type == "jpeg", "a HEIC photo becomes a JPEG")
    let turned = result(picture(.jpeg, orientation: 6))
    check(turned?.type == "jpeg" && turned?.width == 20 && turned?.height == 40, "a photo is turned the right way up")
    let svg = result(Data(#"<svg xmlns="http://www.w3.org/2000/svg" width="30" height="10"><rect width="30" height="10"/></svg>"#.utf8))
    check(svg?.type == "png" && svg?.width == 30 && svg?.height == 10, "an SVG is drawn as a PNG")
    check(result(Data(#"<svg xmlns="http://www.w3.org/2000/svg" width="1e30" height="1e30"/>"#.utf8)) == nil, "an SVG of an impossible size is refused")
    check(result(Data("not a picture".utf8)) == nil, "anything else is refused")
    let pdf = NSView(frame: NSRect(x: 0, y: 0, width: 20, height: 20))
    check(result(pdf.dataWithPDF(inside: pdf.bounds)) == nil, "a PDF isn't a picture")
}
checkPictures()

// About shows the license as text, not as its Markdown.
@MainActor func checkCredits() {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
    let shown = Credits.render(try! String(contentsOf: root.appendingPathComponent("LICENSE.md"), encoding: .utf8))
    let text = shown.string
    check(text.hasPrefix("Pilcrow License\n"), "the license starts with its title, got \(text.prefix(30).debugDescription)")
    check(!text.contains("# ") && !text.contains("**") && !text.contains("](") && !text.contains("```"), "no Markdown is left in the credits")
    let title = shown.attribute(.font, at: 0, effectiveRange: nil) as? NSFont
    check(title.map { $0.pointSize > Credits.size } == true, "the title is larger than the text")
    let item = (text as NSString).range(of: "Download, install")
    check(item.location != NSNotFound && (text as NSString).substring(with: NSRange(location: item.location - 2, length: 2)) == "\u{2022}\t", "a list item has its bullet")
    let notices = Credits.render(try! String(contentsOf: root.appendingPathComponent("NOTICES.md"), encoding: .utf8)).string
    check(notices.contains("@lezer/markdown\u{2028}Copyright"), "a line break stays in its item")
}
checkCredits()

try? FileManager.default.removeItem(at: dir)

if failures == 0 {
    print("✓ Swift tests passed")
} else {
    print("✗ \(failures) Swift check(s) failed")
    exit(1)
}
