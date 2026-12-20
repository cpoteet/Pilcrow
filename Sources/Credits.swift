import AppKit

// The About window's credits: LICENSE.md and NOTICES.md, drawn from their Markdown.
enum Credits {
    static let size: CGFloat = 11

    static func text(bundle: Bundle = .main) -> NSAttributedString {
        let out = NSMutableAttributedString()
        for name in ["LICENSE", "NOTICES"] {
            guard let url = bundle.url(forResource: name, withExtension: "md"),
                  let markdown = try? String(contentsOf: url, encoding: .utf8)
            else { continue }
            if out.length > 0 { out.append(NSAttributedString(string: "\n")) }
            out.append(render(markdown))
        }
        return out
    }

    static func render(_ markdown: String) -> NSAttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .full)
        guard let parsed = try? AttributedString(markdown: markdown, options: options) else {
            return NSAttributedString(string: markdown, attributes: [.font: NSFont.systemFont(ofSize: size), .foregroundColor: NSColor.labelColor])
        }
        let out = NSMutableAttributedString()
        for (intent, range) in parsed.runs[\.presentationIntent] {
            let kinds = intent?.components.map(\.kind) ?? []
            var level = 0
            var depth = 0
            var marker = ""
            var code = false
            for (i, kind) in kinds.enumerated() {
                switch kind {
                case .header(let n): level = n
                case .codeBlock: code = true
                case .listItem(let ordinal):
                    depth += 1
                    // The innermost item has the marker; the list it is in says which.
                    if marker.isEmpty {
                        let ordered = kinds.dropFirst(i + 1).first { if case .orderedList = $0 { true } else if case .unorderedList = $0 { true } else { false } }
                        if case .orderedList = ordered { marker = "\(ordinal).\t" } else { marker = "\u{2022}\t" }
                    }
                default: break
                }
            }
            let paragraph = NSMutableParagraphStyle()
            paragraph.paragraphSpacing = size * 0.6
            if level > 0 { paragraph.paragraphSpacingBefore = size * 0.6 }
            if depth > 0 {
                let indent = CGFloat(depth) * 14
                paragraph.firstLineHeadIndent = indent - 14
                paragraph.headIndent = indent
                paragraph.tabStops = [NSTextTab(textAlignment: .left, location: indent)]
                paragraph.paragraphSpacing = size * 0.3
            }
            let body: NSFont = code ? .monospacedSystemFont(ofSize: size - 1, weight: .regular)
                : level > 0 ? .systemFont(ofSize: level == 1 ? size + 3 : size + 1, weight: .semibold)
                : .systemFont(ofSize: size)
            let block = NSMutableAttributedString(string: marker, attributes: [.font: body, .foregroundColor: NSColor.labelColor])
            for run in parsed[range].runs {
                // A line break stays inside the paragraph, and so does a line of code.
                let piece = String(parsed[run.range].characters).replacingOccurrences(of: "\n", with: "\u{2028}")
                var font = body
                let inline = run.inlinePresentationIntent ?? []
                if inline.contains(.code) { font = .monospacedSystemFont(ofSize: size - 1, weight: .regular) }
                if inline.contains(.stronglyEmphasized) { font = NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask) }
                if inline.contains(.emphasized) { font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask) }
                var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: NSColor.labelColor]
                if let link = run.link { attributes[.link] = link }
                block.append(NSAttributedString(string: piece, attributes: attributes))
            }
            if code, block.string.hasSuffix("\u{2028}") { block.deleteCharacters(in: NSRange(location: block.length - 1, length: 1)) }
            block.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: block.length))
            if out.length > 0 { out.append(NSAttributedString(string: "\n", attributes: [.paragraphStyle: paragraph, .font: body])) }
            out.append(block)
        }
        return out
    }
}
