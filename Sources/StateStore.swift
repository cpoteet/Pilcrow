import Foundation

// The page's saved state: preferences, recent files and a backup of every
// open tab. Each key is its own small file in
// ~/Library/Application Support/Pilcrow/State, written off the main thread,
// so backing up one tab never rewrites the others.
@MainActor
final class StateStore {
    private let directory: URL
    private var values: [String: String] = [:]
    private let queue = DispatchQueue(label: "com.siolon.pilcrow.state", qos: .utility)
    // The keys whose latest value isn't on disk, and the list of tabs that is.
    // Only used on the queue.
    private final class Failures: @unchecked Sendable {
        var keys: Set<String> = []
        var tabs: String?
    }
    private let failures = Failures()
    private var retry: Timer?

    // Why tabs can't be backed up, as an errno name, or nil once they are again.
    private(set) var problem: String?
    var onProblem: (() -> Void)?

    static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Pilcrow/State", isDirectory: true)

    init(directory: URL = StateStore.folder) {
        self.directory = directory
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        load()
    }

    private func load() {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        for file in files where file.pathExtension == "json" {
            guard let key = file.deletingPathExtension().lastPathComponent.removingPercentEncoding,
                  let data = try? Data(contentsOf: file),
                  let text = String(data: data, encoding: .utf8)
            else { continue }
            values[key] = text
        }
        failures.tabs = values["tabs"]
    }

    private func fileURL(for key: String) -> URL {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_.")
        let name = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key
        return directory.appendingPathComponent(name + ".json")
    }

    func value(_ key: String) -> String? { values[key] }

    func set(key: String, value: String) {
        guard values[key] != value else { return }
        values[key] = value
        write(key, value)
    }

    private func write(_ key: String, _ value: String) {
        let url = fileURL(for: key)
        let data = Data(value.utf8)
        queue.async { [weak self, failures] in
            do {
                try data.write(to: url, options: .atomic)
                if key == "tabs" { failures.tabs = value }
                guard failures.keys.remove(key) != nil else { return }
                self?.report(failures.keys, nil)
            } catch {
                failures.keys.insert(key)
                self?.report(failures.keys, String(FileOps.fileError(error).message.prefix { $0 != ":" }))
            }
        }
    }

    // After a write that failed, and after one that puts an earlier failure right.
    private nonisolated func report(_ failed: Set<String>, _ code: String?) {
        DispatchQueue.main.async { [self] in
            MainActor.assumeIsolated {
                let old = problem
                problem = failed.contains(where: Self.isBackup) ? code ?? old : nil
                if failed.isEmpty {
                    retry?.invalidate()
                    retry = nil
                } else if retry == nil {
                    retry = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
                        MainActor.assumeIsolated { self?.writeAgain() }
                    }
                }
                if problem != old { onProblem?() }
            }
        }
    }

    private func writeAgain() {
        let failed = queue.sync { failures.keys }
        guard !failed.isEmpty else { return }
        if FileManager.default.fileExists(atPath: directory.path) {
            for key in failed { if let value = values[key] { write(key, value) } }
        } else {
            // The folder has gone, and everything in it.
            queue.sync { failures.tabs = nil }
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            for (key, value) in values { write(key, value) }
        }
    }

    // A tab, or the list of them.
    nonisolated static func isBackup(_ key: String) -> Bool { key == "tabs" || key.hasPrefix("tab.") }

    func drop(key: String) {
        guard values.removeValue(forKey: key) != nil else { return }
        let url = fileURL(for: key)
        queue.async { [weak self, failures] in
            try? FileManager.default.removeItem(at: url)
            if failures.keys.remove(key) != nil { self?.report(failures.keys, nil) }
        }
    }

    // Block until every pending write is on disk, or has failed.
    func waitForWrites() {
        queue.sync {}
    }

    // The names of the documents that quitting now would lose changes to. What
    // failed is tried once more first.
    func unsafeDocuments() -> [String] {
        writeAgain()
        let (failed, listed) = queue.sync { (failures.keys, failures.tabs) }
        guard failed.contains(where: Self.isBackup) else { return [] }
        func object(_ json: String?) -> [String: Any]? {
            json.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        }
        // A backup that isn't in the list on disk isn't found again.
        let found = Set(object(listed)?["ids"] as? [String] ?? [])
        let ids = object(values["tabs"])?["ids"] as? [String] ?? []
        return ids.filter { !found.contains($0) || failed.contains("tab." + $0) }.compactMap { id in
            // saved is null when nothing has changed since.
            guard let tab = object(values["tab." + id]), let text = tab["text"] as? String, tab["saved"] is String,
                  tab["path"] is String || !text.allSatisfy(\.isWhitespace)
            else { return nil }
            return tab["name"] as? String ?? "Untitled"
        }
    }

    // What the page receives before its scripts run.
    func bootstrapJSON() -> String {
        let payload: [String: Any] = ["home": NSHomeDirectory(), "store": values]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return "{}" }
        // U+2028 and U+2029 are fine in JSON but end a line in older JavaScript.
        return json
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }
}
