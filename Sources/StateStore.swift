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

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        directory = support.appendingPathComponent("Pilcrow/State", isDirectory: true)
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
        let url = fileURL(for: key)
        let data = Data(value.utf8)
        queue.async { try? data.write(to: url, options: .atomic) }
    }

    func drop(key: String) {
        guard values.removeValue(forKey: key) != nil else { return }
        let url = fileURL(for: key)
        queue.async { try? FileManager.default.removeItem(at: url) }
    }

    // Block until every pending write is on disk.
    func waitForWrites() {
        queue.sync {}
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
