import Foundation
import UniformTypeIdentifiers
import WebKit

// Serves the page from the app bundle at pilcrow://app/, and pictures on disk
// at pilcrow://file/<absolute path>, so documents can show local images.
@MainActor
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "pilcrow"
    private var running: Set<ObjectIdentifier> = []

    // Only pictures are served from disk.
    private static let imageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "heif", "avif", "bmp", "tif", "tiff", "ico",
    ]

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url else { return fail(task) }
        let fileURL: URL?
        switch url.host {
        case "app":
            let base = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL
            let candidate = base.appendingPathComponent(url.path).standardizedFileURL
            fileURL = candidate.path.hasPrefix(base.path + "/") ? candidate : nil
        case "file":
            let candidate = URL(fileURLWithPath: url.path).standardizedFileURL
            fileURL = Self.imageExtensions.contains(candidate.pathExtension.lowercased()) ? candidate : nil
        default:
            fileURL = nil
        }
        guard let fileURL else { return fail(task, status: 404) }
        // A picture on a slow disk mustn't hold up the app. The web view may have
        // given up on it by the time it is read, and then mustn't be answered.
        let id = ObjectIdentifier(task)
        running.insert(id)
        Task {
            let data = try? await FileOps.inBackground { try Data(contentsOf: fileURL) }
            guard running.remove(id) != nil else { return }
            guard let data else { return fail(task, status: 404) }
            let mime = UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            let response = HTTPURLResponse(
                url: url,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mime,
                    "Content-Length": String(data.count),
                    "Cache-Control": "no-cache",
                ]
            )!
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        running.remove(ObjectIdentifier(task))
    }

    private func fail(_ task: any WKURLSchemeTask, status: Int = 400) {
        if let url = task.request.url,
           let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil) {
            task.didReceive(response)
            task.didFinish()
        } else {
            task.didFailWithError(URLError(.badURL))
        }
    }
}
