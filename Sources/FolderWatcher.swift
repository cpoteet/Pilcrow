import CoreServices
import Foundation

// Lists the sidebar's folder, leaving out subfolders without any Markdown, and
// says which of the folders on show have changed. Events are gathered for a fifth of a second, so a burst of changes
// is reported once.
@MainActor
final class FolderWatcher {
    private var stream: FSEventStreamRef?
    private var root = ""
    // The folders the page has listed, by their path with symbolic links
    // resolved, which is how events name them. Changes elsewhere are ignored.
    private var listed: [String: Set<String>] = [:]
    // What the stream watches: the root, and linked folders that lie outside it.
    private var watched: [String] = []
    // Whether each subfolder holds Markdown, as far as is known, and what the
    // page was last told. Until a search is done, the folder is shown.
    private var holds: [String: Bool] = [:]
    private var shown: [String: Bool] = [:]
    // The number of each subfolder's latest search: older ones are out of date.
    private var searches: [String: Int] = [:]
    private var searchCount = 0
    private let onChange: ([String]) -> Void

    init(onChange: @escaping ([String]) -> Void) {
        self.onChange = onChange
    }

    // An empty path stops watching.
    func watch(_ path: String) {
        guard path != root else { return }
        root = path
        listed = [:]
        holds = [:]
        shown = [:]
        searches = [:]
        watched = path.isEmpty ? [] : [path]
        restart()
    }

    func list(_ path: String) async throws -> [FileOps.Entry] {
        didList(path)
        let from = root
        // Off the main thread: a network or iCloud folder can be slow.
        let entries = try await Task.detached { try FileOps.listDir(path) }.value
        // The folder was closed or changed meanwhile: watch nothing of it.
        guard root == from else { return entries }
        let folders = entries.filter(\.isFolder).map(\.path)
        search(folders.filter { searches[$0] == nil })
        // Most searches take no time, so wait a moment rather than show a
        // folder only to take it away.
        let deadline = ContinuousClock.now + .milliseconds(200)
        while folders.contains(where: { holds[$0] == nil }), ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(4))
        }
        for folder in folders { shown[folder] = holds[folder] ?? true }
        return entries.filter { !$0.isFolder || holds[$0.path] != false }
    }

    private func search(_ folders: [String]) {
        guard !folders.isEmpty else { return }
        searchCount += 1
        let id = searchCount
        for folder in folders { searches[folder] = id }
        // A linked folder without Markdown is hidden, but may get some.
        cover(folders.map(Self.realPath))
        Task.detached(priority: .userInitiated) { [weak self] in
            for folder in folders {
                let found = FileOps.holdsMarkdown(folder)
                await self?.searched(folder, found, id)
            }
        }
    }

    private func searched(_ folder: String, _ found: Bool, _ id: Int) {
        guard searches[folder] == id else { return }
        holds[folder] = found
        if let told = shown[folder], told != found { onChange([(folder as NSString).deletingLastPathComponent]) }
    }

    private func didList(_ path: String) {
        guard !root.isEmpty, path == root || path.hasPrefix(root + "/") else { return }
        let real = Self.realPath(path)
        listed[real, default: []].insert(path)
        cover([real])
    }

    // See that the stream watches these folders, given by their real paths.
    private func cover(_ folders: [String]) {
        let roots = watched.map(Self.realPath)
        let new = folders.filter { folder in !roots.contains { folder == $0 || folder.hasPrefix($0 + "/") } }
        guard !new.isEmpty else { return }
        watched += new
        restart()
    }

    private func restart() {
        if let stream {
            FSEventStreamStop(stream)
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
        }
        stream = nil
        guard !watched.isEmpty else { return }
        var context = FSEventStreamContext()
        context.info = Unmanaged.passUnretained(self).toOpaque()
        let callback: FSEventStreamCallback = { _, info, _, paths, flags, _ in
            guard let info else { return }
            let changed = unsafeBitCast(paths, to: NSArray.self) as? [String] ?? []
            let flagged = (0..<changed.count).map { flags[$0] }
            let watcher = Unmanaged<FolderWatcher>.fromOpaque(info).takeUnretainedValue()
            // The stream is delivered on the main queue.
            MainActor.assumeIsolated { watcher.changed(changed, flagged) }
        }
        guard let stream = FSEventStreamCreate(
            nil, callback, &context, watched as CFArray,
            FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.2,
            FSEventStreamCreateFlags(kFSEventStreamCreateFlagUseCFTypes | kFSEventStreamCreateFlagWatchRoot)
        ) else { return }
        self.stream = stream
        FSEventStreamSetDispatchQueue(stream, .main)
        FSEventStreamStart(stream)
    }

    private func changed(_ paths: [String], _ flags: [FSEventStreamEventFlags]) {
        let everything = FSEventStreamEventFlags(kFSEventStreamEventFlagMustScanSubDirs | kFSEventStreamEventFlagRootChanged)
        var found: Set<String> = []
        var touched: [String] = []
        for (path, flag) in zip(paths, flags) {
            if flag & everything != 0 {
                // Events were dropped, or the folder itself moved: look again at all of it.
                found = listed.values.reduce([root]) { $0.union($1) }
                search(Array(searches.keys))
                break
            }
            let folder = path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
            found.formUnion(listed[folder] ?? [])
            touched.append(folder)
        }
        // A change anywhere below a subfolder can be its first or last Markdown,
        // unless it is in a folder that isn't searched.
        let real = Self.realPath(root)
        touched.removeAll { path in
            path.hasPrefix(real + "/")
                && path.dropFirst(real.count).split(separator: "/").contains { FileOps.isSkipped(folder: String($0)) }
        }
        if !touched.isEmpty {
            search(searches.keys.filter { folder in
                let path = Self.realPath(folder)
                return touched.contains { $0 == path || $0.hasPrefix(path + "/") }
            })
        }
        if !found.isEmpty { onChange(found.sorted()) }
    }

    private static func realPath(_ path: String) -> String {
        guard let resolved = realpath(path, nil) else { return path }
        defer { free(resolved) }
        return String(cString: resolved)
    }
}
