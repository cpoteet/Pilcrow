import Foundation

// Asks GitHub for the latest release. Nothing is sent but the request itself.
enum UpdateChecker {
    struct Release: Equatable, Sendable {
        let version: String
        let page: String
    }

    private static let latest = URL(string: "https://api.github.com/repos/cpoteet/Pilcrow/releases/latest")!

    // The latest release, or nil when this is it. Throws when GitHub can't be reached.
    static func check() async throws -> Release? {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: latest)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return release(in: data, newerThan: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
    }

    static func release(in data: Data, newerThan current: String) -> Release? {
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tag = json["tag_name"] as? String,
              let page = json["html_url"] as? String, page.hasPrefix("https://github.com/cpoteet/Pilcrow/releases/")
        else { return nil }
        let version = tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
        return isNewer(version, than: current) ? Release(version: version, page: page) : nil
    }

    static func isNewer(_ version: String, than current: String) -> Bool {
        func numbers(_ text: String) -> [Int]? {
            let parts = text.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
            return parts.contains(nil) ? nil : parts.compactMap { $0 }
        }
        guard var a = numbers(version), var b = numbers(current) else { return false }
        while a.count < b.count { a.append(0) }
        while b.count < a.count { b.append(0) }
        return b.lexicographicallyPrecedes(a)
    }
}
