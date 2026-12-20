import AppKit
import UniformTypeIdentifiers

struct FileError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

// Reading and writing documents for the page.
enum FileOps {
    static let markdownType = UTType("net.daringfireball.markdown") ?? UTType(filenameExtension: "md") ?? .plainText

    static let documentTypes: [UTType] = [markdownType, .plainText]

    static func expand(_ path: String) -> String {
        (path as NSString).expandingTildeInPath
    }

    static func startingFolder(_ path: String) -> URL? {
        var isDir: ObjCBool = false
        if !path.isEmpty, FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
            return URL(fileURLWithPath: path, isDirectory: true)
        }
        return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    }

    // The file itself when the path is a symbolic link: an atomic write would
    // otherwise replace the link and leave the real file as it was.
    private static func target(_ path: String) -> String {
        (path as NSString).resolvingSymlinksInPath
    }

    static func stat(_ path: String) throws -> [String: any Sendable] {
        do {
            let attrs = try FileManager.default.attributesOfItem(atPath: target(path))
            let modified = (attrs[.modificationDate] as? Date) ?? .distantPast
            return [
                "mtime": (modified.timeIntervalSince1970 * 1000).rounded(),
                "size": (attrs[.size] as? NSNumber)?.intValue ?? 0,
                "id": "\(attrs[.systemNumber] ?? "")/\(attrs[.systemFileNumber] ?? "")",
                "isDirectory": (attrs[.type] as? FileAttributeType) == .typeDirectory,
            ]
        } catch {
            throw fileError(error)
        }
    }

    static func read(_ path: String) throws -> [String: any Sendable] {
        let info = try stat(path)
        if info["isDirectory"] as? Bool == true { throw FileError("EISDIR: that is a folder") }
        do {
            let data = try Data(contentsOf: URL(fileURLWithPath: path))
            return ["data": data.base64EncodedString(), "mtime": info["mtime"]!, "size": data.count]
        } catch {
            throw fileError(error)
        }
    }

    // Writes text as UTF-8, or as "utf-16le" or "utf-16be"; returns the new
    // modification time. The text goes into a new file that then takes the old
    // one's place, so a failure never leaves half a document, and the old one's
    // tags, dates and permissions carry over.
    static func write(_ path: String, text: String, encoding: String = "utf-8") throws -> Double {
        let data: Data
        switch encoding {
        case "utf-8": data = Data(text.utf8)
        case "utf-16le": data = Data(text.utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] })
        case "utf-16be": data = Data(text.utf16.flatMap { [UInt8($0 >> 8), UInt8($0 & 0xFF)] })
        default: throw FileError("EINVAL: unknown encoding \(encoding)")
        }
        return try write(path, data: data)
    }

    static func write(_ path: String, data: Data) throws -> Double {
        let url = URL(fileURLWithPath: target(path))
        let files = FileManager.default
        var isFolder: ObjCBool = false
        let exists = files.fileExists(atPath: url.path, isDirectory: &isFolder)
        // The page tells these from a folder it may not write in by their words.
        if exists, !isFolder.boolValue, !files.isWritableFile(atPath: url.path) {
            let locked = (try? files.attributesOfItem(atPath: url.path))?[.immutable] as? Bool == true
            throw FileError(locked ? "EPERM: the file is locked" : "EACCES: the file is read-only")
        }
        do {
            if exists {
                // Swapping a file in would throw away everything in a folder.
                guard !isFolder.boolValue else { throw POSIXError(.EISDIR) }
                try replace(url, with: data)
            } else {
                try data.write(to: url, options: .atomic)
            }
        } catch {
            throw fileError(error)
        }
        return try stat(path)["mtime"] as? Double ?? 0
    }

    private static func replace(_ url: URL, with data: Data) throws {
        let files = FileManager.default
        // A folder on the same disk, so that the swap is a single step.
        guard let folder = try? files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: url, create: true) else {
            // Some network disks have none.
            return try data.write(to: url, options: .atomic)
        }
        defer { try? files.removeItem(at: folder) }
        let new = folder.appendingPathComponent(url.lastPathComponent)
        try data.write(to: new)
        _ = try files.replaceItemAt(url, withItemAt: new)
    }

    // Reading and writing happen off the main thread: a file in iCloud or on a
    // network disk can take its time. Writes go one after another, and quitting
    // waits for them.
    private static let reading = DispatchQueue(label: "com.siolon.pilcrow.reading", qos: .userInitiated, attributes: .concurrent)
    private static let writing = DispatchQueue(label: "com.siolon.pilcrow.writing", qos: .userInitiated)

    static func inBackground<T: Sendable>(writes: Bool = false, _ work: @escaping @Sendable () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            (writes ? writing : reading).async { continuation.resume(with: Result(catching: work)) }
        }
    }

    static func waitForWrites() { writing.sync {} }

    // Renames a file within its folder; returns its new path. Never replaces
    // another file.
    static func rename(_ path: String, to name: String) throws -> String {
        guard !name.isEmpty, !name.hasPrefix("."), !name.contains(where: { $0 == "/" || $0 == ":" || $0 == "\0" }) else {
            throw FileError("EINVAL: that name can\u{2019}t be used for a file")
        }
        let folder = (path as NSString).deletingLastPathComponent
        let target = (folder as NSString).appendingPathComponent(name)
        if path == target { return path }
        let files = FileManager.default
        if files.fileExists(atPath: target) {
            // On most Macs "a.md" and "A.md" are one file, so changing only the
            // case finds the file itself.
            guard path.lowercased() == target.lowercased(), entryID(path) == entryID(target) else {
                throw FileError("EEXIST: there is already a file with that name")
            }
            guard Darwin.rename(path, target) == 0 else {
                throw fileError(NSError(domain: NSPOSIXErrorDomain, code: Int(errno)))
            }
        } else {
            do {
                try files.moveItem(atPath: path, toPath: target)
            } catch {
                throw fileError(error)
            }
        }
        return target
    }

    // A file's identity, without following a symbolic link: on a disk that tells
    // "a.md" from "A.md", one may be a link to the other.
    private static func entryID(_ path: String) -> [Int]? {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
              let volume = attrs[.systemNumber] as? Int, let file = attrs[.systemFileNumber] as? Int
        else { return nil }
        return [volume, file]
    }

    struct Entry: Sendable, Equatable {
        let name: String
        let path: String
        let isFolder: Bool
    }

    static let listedExtensions: Set<String> = ["md", "markdown", "mdown", "mkd", "txt"]

    static let markdownExtensions: Set<String> = ["md", "markdown", "mdown", "mkd"]

    // Folders nobody keeps documents in: what tools download or build, and
    // bundles that only look like folders. The system knows some bundles as
    // packages, but Xcode's only when Xcode is installed.
    private static let skippedNames: Set<String> = [
        "node_modules", "build", "dist", "deriveddata", "pods", "carthage", "venv", "__pycache__",
    ]
    private static let skippedExtensions: Set<String> = [
        "xcassets", "colorset", "imageset", "appiconset", "xcodeproj", "xcworkspace", "playground",
        "app", "bundle", "framework", "photoslibrary",
    ]

    static func isSkipped(folder name: String) -> Bool {
        name.hasPrefix(".") || skippedNames.contains(name.lowercased())
            || skippedExtensions.contains((name as NSString).pathExtension.lowercased())
    }

    // Is there a Markdown file in this folder, or in any folder under it? Nearest
    // first, so most answers come at once. A tree too big to search counts as
    // having one, so that nothing is hidden by mistake.
    static func holdsMarkdown(_ path: String, limit: Int = 30_000) -> Bool {
        var folders = [URL(fileURLWithPath: target(path), isDirectory: true)]
        // Links are followed, as they are in the list, but never in a circle.
        var visited: Set<String> = [folders[0].path]
        var next = 0
        var seen = 0
        while next < folders.count {
            let folder = folders[next]
            next += 1
            guard let urls = try? FileManager.default.contentsOfDirectory(
                at: folder, includingPropertiesForKeys: [.isDirectoryKey, .isPackageKey, .isSymbolicLinkKey],
                options: [.skipsHiddenFiles]
            ) else {
                // A folder that can't be read is shown, and says why when opened.
                if next == 1 { return true }
                continue
            }
            seen += urls.count
            if seen > limit { return true }
            for item in urls {
                let isLink = (try? item.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink == true
                let url = isLink ? item.resolvingSymlinksInPath() : item
                let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey])
                if values?.isDirectory != true {
                    if markdownExtensions.contains(item.pathExtension.lowercased()) { return true }
                } else if values?.isPackage != true, !isSkipped(folder: item.lastPathComponent), visited.insert(url.path).inserted {
                    folders.append(url)
                }
            }
        }
        return false
    }

    // A folder's subfolders, then its Markdown and text files, each by name.
    // Hidden files, packages and the folders above are left out.
    static func listDir(_ path: String) throws -> [Entry] {
        let urls: [URL]
        do {
            urls = try FileManager.default.contentsOfDirectory(
                // A link to a folder can't be listed itself, only the folder.
                at: URL(fileURLWithPath: target(path), isDirectory: true),
                includingPropertiesForKeys: [.isDirectoryKey, .isPackageKey, .isSymbolicLinkKey],
                options: [.skipsHiddenFiles]
            )
        } catch {
            throw fileError(error)
        }
        var entries: [Entry] = []
        for url in urls {
            let name = url.lastPathComponent
            // A symbolic link counts as whatever it points to.
            let isLink = (try? url.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink == true
            let values = try? (isLink ? url.resolvingSymlinksInPath() : url).resourceValues(forKeys: [.isDirectoryKey, .isPackageKey])
            let isFolder = values?.isDirectory == true
            if isFolder ? values?.isPackage == true || isSkipped(folder: name) : !listedExtensions.contains(url.pathExtension.lowercased()) { continue }
            entries.append(Entry(name: name, path: (path as NSString).appendingPathComponent(name), isFolder: isFolder))
        }
        return entries.sorted {
            $0.isFolder != $1.isFolder ? $0.isFolder : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
    }

    // Turn Foundation's errors into the errno codes the page understands.
    static func fileError(_ error: Error) -> FileError {
        let ns = error as NSError
        var code: Int32?
        if ns.domain == NSPOSIXErrorDomain {
            code = Int32(ns.code)
        } else if let underlying = ns.userInfo[NSUnderlyingErrorKey] as? NSError, underlying.domain == NSPOSIXErrorDomain {
            code = Int32(underlying.code)
        } else if ns.domain == NSCocoaErrorDomain {
            switch ns.code {
            case NSFileNoSuchFileError, NSFileReadNoSuchFileError: code = ENOENT
            case NSFileReadNoPermissionError, NSFileWriteNoPermissionError: code = EACCES
            case NSFileWriteOutOfSpaceError: code = ENOSPC
            case NSFileWriteVolumeReadOnlyError: code = EROFS
            case NSFileWriteFileExistsError: code = EEXIST
            case NSFileWriteInvalidFileNameError: code = EINVAL
            default: break
            }
        }
        let names: [Int32: String] = [
            ENOENT: "ENOENT", EACCES: "EACCES", EPERM: "EPERM", EISDIR: "EISDIR", ENOTDIR: "ENOTDIR",
            ENOSPC: "ENOSPC", EROFS: "EROFS", EFBIG: "EFBIG", ELOOP: "ELOOP", ENAMETOOLONG: "ENAMETOOLONG",
            EBUSY: "EBUSY", EAGAIN: "EAGAIN", EDEADLK: "EDEADLK", EEXIST: "EEXIST", EINVAL: "EINVAL",
        ]
        let name = code.flatMap { names[$0] } ?? "EIO"
        return FileError("\(name): \(ns.localizedDescription)")
    }

    // Is Pilcrow what Finder opens Markdown files with?
    @MainActor
    static func isDefaultApp() -> Bool {
        guard let app = NSWorkspace.shared.urlForApplication(toOpen: markdownType) else { return false }
        return app.standardizedFileURL.resolvingSymlinksInPath() == Bundle.main.bundleURL.standardizedFileURL.resolvingSymlinksInPath()
    }

    @MainActor
    static func makeDefaultApp() async throws {
        do {
            try await NSWorkspace.shared.setDefaultApplication(at: Bundle.main.bundleURL, toOpen: markdownType)
        } catch {
            throw FileError("EPERM: \(error.localizedDescription)")
        }
    }
}
