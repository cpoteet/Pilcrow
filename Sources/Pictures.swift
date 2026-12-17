import AppKit
import ImageIO
import UniformTypeIdentifiers

// A document's pictures, as ones Word can show: PNG, JPEG or GIF, the right way up.
enum Pictures {
    // { data, type, width, height }, for a file or for a web or data: address.
    static func load(path: String?, url: String?) async throws -> [String: any Sendable] {
        if let path {
            return try await FileOps.inBackground {
                do {
                    return try convert(Data(contentsOf: URL(fileURLWithPath: path)))
                } catch let error as FileError {
                    throw error
                } catch {
                    throw FileOps.fileError(error)
                }
            }
        }
        guard let url = url.flatMap(URL.init(string:)), ["http", "https", "data"].contains(url.scheme?.lowercased() ?? "") else {
            throw FileError("EINVAL: not an address for a picture")
        }
        let settings = URLSessionConfiguration.ephemeral
        settings.timeoutIntervalForRequest = 10
        settings.timeoutIntervalForResource = 20
        let session = URLSession(configuration: settings)
        defer { session.finishTasksAndInvalidate() }
        let (data, _) = try await session.data(from: url)
        return try await FileOps.inBackground { try convert(data) }
    }

    static func convert(_ data: Data) throws -> [String: any Sendable] {
        func result(_ data: Data, _ type: String, _ width: Int, _ height: Int) -> [String: any Sendable] {
            ["data": data.base64EncodedString(), "type": type, "width": width, "height": height]
        }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int, let height = info[kCGImagePropertyPixelHeight] as? Int
        else { return try drawing(data, result) }

        let type = (CGImageSourceGetType(source) as String?).flatMap { UTType($0) }
        guard type?.conforms(to: .image) == true else { throw FileError("EINVAL: not a picture") }
        let upright = (info[kCGImagePropertyOrientation] as? Int ?? 1) == 1
        for (known, name) in [(UTType.png, "png"), (.jpeg, "jpeg"), (.gif, "gif")] where type == known && upright {
            return result(data, name, width, height)
        }
        // Asked for at its full size, this is the whole picture, turned as it should be.
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(width, height),
        ] as CFDictionary
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { throw FileError("EINVAL: not a picture") }
        // The turned copy may say it has transparency when the picture doesn't.
        let opaque = info[kCGImagePropertyHasAlpha] as? Bool != true
        let photo = opaque && type != .png && type != .tiff && type != .bmp
        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, (photo ? UTType.jpeg : .png).identifier as CFString, 1, nil) else {
            throw FileError("EIO: the picture couldn\u{2019}t be converted")
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw FileError("EIO: the picture couldn\u{2019}t be converted") }
        return result(out as Data, photo ? "jpeg" : "png", image.width, image.height)
    }

    // An SVG, drawn at twice its size to stay sharp.
    private static func drawing(
        _ data: Data, _ result: (Data, String, Int, Int) -> [String: any Sendable]
    ) throws -> [String: any Sendable] {
        // It would also draw a PDF, which a document may only link to.
        let sizes: ClosedRange<CGFloat> = 1...100_000
        guard data.range(of: Data("<svg".utf8)) != nil, let image = NSImage(data: data),
              sizes.contains(image.size.width), sizes.contains(image.size.height)
        else { throw FileError("EINVAL: not a picture") }
        let scale = min(2, 4000 / max(image.size.width, image.size.height))
        let pixels = [image.size.width, image.size.height].map { max(1, Int($0 * scale)) }
        guard let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: pixels[0], pixelsHigh: pixels[1],
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ), let context = NSGraphicsContext(bitmapImageRep: bitmap) else { throw FileError("EIO: the picture couldn\u{2019}t be converted") }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        image.draw(in: NSRect(x: 0, y: 0, width: bitmap.pixelsWide, height: bitmap.pixelsHigh))
        NSGraphicsContext.restoreGraphicsState()
        guard let png = bitmap.representation(using: .png, properties: [:]) else { throw FileError("EIO: the picture couldn\u{2019}t be converted") }
        return result(png, "png", Int(image.size.width), Int(image.size.height))
    }
}
