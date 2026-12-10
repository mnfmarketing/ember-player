import Foundation
import PDFKit
import UIKit

/// Ebooks: which files count, which format to prefer when a book comes in several, and the title,
/// author, series and cover inside each (the same rules as Android; the reader itself draws the pages).
enum EbookInfo {

    struct Info {
        var title: String?
        var author: String?
        var series: String?
        var seriesIndex: Double?
        var description: String?
        var cover: Data?
    }

    /// Best first: when a folder has the same book as an EPUB and a MOBI, the EPUB is the one used.
    static let rankOrder = ["epub", "kepub", "azw3", "mobi", "azw", "prc", "fb2", "fbz", "docx", "md", "markdown", "html", "htm", "xhtml", "txt", "cbz", "pdf"]
    /// Everything the reader opens.
    static let ext: Set<String> = Set(rankOrder)
    /// Formats that go with an audiobook in the same folder (text files there are usually notes, PDFs are extras).
    static let companionExt: Set<String> = ["epub", "kepub", "azw3", "mobi", "azw", "prc", "fb2", "fbz"]
    private static let texty: Set<String> = ["txt", "md", "markdown", "html", "htm", "xhtml", "docx"]
    private static let notBooks = try! NSRegularExpression(pattern: "^(readme|read me|license|licence|changelog|info|notes?|description|desc|index|toc|contents|nfo|metadata|cover)\\b", options: .caseInsensitive)
    private static let extrasFolder = try! NSRegularExpression(pattern: "^(extras?|bonus( material)?|supplements?|supplementary|maps?|pdfs?|artwork|art|scans?|booklets?|covers?|images?)$", options: .caseInsensitive)
    private static let extraPDF = try! NSRegularExpression(pattern: "\\b(maps?|bonus|supplement(al|ary)?|booklet|extras?|companion|appendix|artwork|glossary|family tree|chart|illustrations?)\\b", options: .caseInsensitive)

    static func extOf(_ name: String) -> String {
        let n = name.lowercased()
        if n.hasSuffix(".fb2.zip") { return "fbz" }
        if n.hasSuffix(".kepub.epub") { return "kepub" }
        return (n as NSString).pathExtension
    }

    static func rank(_ name: String) -> Int { rankOrder.firstIndex(of: extOf(name)) ?? 99 }

    /// Is this file an ebook on its own? `size` in bytes (-1 if unknown).
    static func isEbook(_ name: String, size: Int64) -> Bool {
        let e = extOf(name)
        guard ext.contains(e) else { return false }
        let stem = (name as NSString).deletingPathExtension
        if e == "pdf", matches(extraPDF, stem) { return false }
        if texty.contains(e) {
            if matches(notBooks, stem.trimmingCharacters(in: .whitespaces)) { return false }
            if size >= 0, size < 30_000 { return false }
        }
        return true
    }

    static func isCompanion(_ name: String) -> Bool { companionExt.contains(extOf(name)) }

    /// A folder of extras that come with an audiobook (maps, a bonus PDF): nothing in it is a book on its own.
    static func isExtrasFolder(_ name: String) -> Bool {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard let m = extrasFolder.firstMatch(in: n, range: NSRange(n.startIndex..., in: n)) else { return false }
        return m.range.length == (n as NSString).length
    }

    /// The base name used to pair "Book.epub" with "Book.mobi" (and "Book.kepub.epub").
    static func baseName(_ name: String) -> String {
        var n = name.lowercased()
        for s in [".fb2.zip", ".kepub.epub"] where n.hasSuffix(s) { n.removeLast(s.count); return n }
        return (n as NSString).deletingPathExtension
    }

    /// A title from the file name ("Book.kepub.epub" → "Book").
    static func fileTitle(_ name: String) -> String {
        var n = (name as NSString).deletingPathExtension
        for s in [".kepub", ".fb2"] where n.lowercased().hasSuffix(s) { n.removeLast(s.count) }
        return n
    }

    private static func matches(_ r: NSRegularExpression, _ s: String) -> Bool {
        r.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    /// Reads what's inside an ebook file on this device. Never throws.
    static func read(_ url: URL, name: String? = nil) -> Info {
        let name = name ?? url.lastPathComponent
        switch extOf(name) {
        case "epub", "kepub": return ZipReader(url: url).map(epub) ?? Info()
        case "mobi", "azw", "azw3", "prc": return (try? Data(contentsOf: url)).map(mobi) ?? Info()
        case "fb2": return (try? Data(contentsOf: url)).map(fb2) ?? Info()
        case "fbz":
            guard let z = ZipReader(url: url), let e = z.entries.first(where: { $0.name.lowercased().hasSuffix(".fb2") }), let d = z.read(e) else { return Info() }
            return fb2(d)
        case "cbz": return Info(cover: ZipReader(url: url).flatMap(cbzCover))
        case "pdf": return pdf(url)
        case "docx": return ZipReader(url: url).map(docx) ?? Info()
        case "html", "htm", "xhtml":
            guard let d = try? Data(contentsOf: url) else { return Info() }
            let head = String(decoding: d.prefix(20_000), as: UTF8.self)
            if let r = head.range(of: "<title[^>]*>([^<]{1,200})</title>", options: [.regularExpression, .caseInsensitive]) {
                let t = head[r].replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
                return Info(title: unescape(t).trimmingCharacters(in: .whitespacesAndNewlines))
            }
            return Info()
        default: return Info()
        }
    }

    // MARK: EPUB: META-INF/container.xml → the package file → title, creators, series, cover.

    private static func epub(_ z: ZipReader) -> Info {
        guard let container = z.read("META-INF/container.xml") else { return Info() }
        var opfPath: String?
        XMLWalk.run(container) { tag, attrs in if tag == "rootfile", opfPath == nil { opfPath = attrs["full-path"] }; return nil }
        guard let opfPath, let opf = z.read(opfPath) else { return Info() }
        let dir = (opfPath as NSString).deletingLastPathComponent
        var title: String?, creators: [String] = [], series: String?, seriesIndex: Double?, description: String?
        var coverID: String?, coverHref: String?
        var items: [(String, String)] = []
        XMLWalk.run(opf, text: { tag, t in
            switch tag {
            case "title": if title == nil { title = t }
            case "creator": creators.append(t)
            case "description": if description == nil { description = t }
            case "collection-meta": if series == nil { series = t }
            default: break
            }
        }) { tag, a in
            switch tag {
            case "meta":
                switch a["name"] ?? "" {
                case "cover": coverID = a["content"]
                case "calibre:series": series = a["content"]
                case "calibre:series_index": seriesIndex = a["content"].flatMap { Double($0) }
                default: break
                }
                return a["property"] == "belongs-to-collection" ? "collection-meta" : nil
            case "item":
                let id = a["id"] ?? "", href = a["href"] ?? ""
                items.append((id, href))
                if (a["properties"] ?? "").split(separator: " ").contains("cover-image") { coverHref = href }
                return nil
            case "title", "creator", "description": return tag
            default: return nil
            }
        }
        let href = coverHref ?? coverID.flatMap { id in items.first { $0.0 == id }?.1 }
            ?? items.first { $0.0.lowercased().contains("cover") && $0.1.range(of: "\\.(jpe?g|png|gif|webp)$", options: [.regularExpression, .caseInsensitive]) != nil }?.1
        let cover = href.flatMap { h in z.read(resolve(dir, h.removingPercentEncoding ?? h)) }
        return Info(title: title?.trimmingCharacters(in: .whitespacesAndNewlines), author: creators.isEmpty ? nil : creators.joined(separator: ", "),
                    series: series?.trimmingCharacters(in: .whitespacesAndNewlines), seriesIndex: seriesIndex,
                    description: description.map(stripTags), cover: cover)
    }

    private static func resolve(_ dir: String, _ href: String) -> String {
        var parts = dir.isEmpty ? [] : dir.split(separator: "/").map(String.init)
        for seg in href.split(separator: "/", omittingEmptySubsequences: false).map(String.init) {
            switch seg {
            case "..": if !parts.isEmpty { parts.removeLast() }
            case ".", "": break
            default: parts.append(seg)
            }
        }
        return parts.joined(separator: "/")
    }

    // MARK: MOBI / AZW / AZW3: the Palm database header, then the MOBI header and its EXTH records.

    static func mobi(_ b: Data) -> Info {
        guard b.count >= 80 else { return Info() }
        let records = b.be16(76)
        func recStart(_ i: Int) -> Int { b.be32(78 + i * 8) }
        let r0 = recStart(0)
        guard r0 + 132 <= b.count, String(decoding: b.subdata(in: (r0 + 16)..<(r0 + 20)), as: UTF8.self) == "MOBI" else { return Info() }
        let mobiLen = b.be32(r0 + 20)
        let encoding: String.Encoding = b.be32(r0 + 28) == 65001 ? .utf8 : .windowsCP1252
        func str(_ from: Int, _ len: Int) -> String? {
            guard from >= 0, len > 0, from + len <= b.count else { return nil }
            return String(data: b.subdata(in: from..<(from + len)), encoding: encoding)
        }
        var title = str(r0 + b.be32(r0 + 84), b.be32(r0 + 88))
        let firstImage = b.be32(r0 + 108)
        let hasExth = (b.be32(r0 + 128) & 0x40) != 0
        var authors: [String] = [], description: String?, coverOffset = -1
        if hasExth {
            let e = r0 + 16 + mobiLen
            if e + 12 <= b.count, String(decoding: b.subdata(in: e..<(e + 4)), as: UTF8.self) == "EXTH" {
                var p = e + 12
                for _ in 0..<b.be32(e + 8) {
                    guard p + 8 <= b.count else { break }
                    let type = b.be32(p), len = b.be32(p + 4)
                    guard len >= 8, p + len <= b.count else { break }
                    switch type {
                    case 100: if let s = str(p + 8, len - 8) { authors.append(s.trimmingCharacters(in: .whitespaces)) }
                    case 103: description = str(p + 8, len - 8)
                    case 503: title = str(p + 8, len - 8) ?? title
                    case 201: if len >= 12 { coverOffset = b.be32(p + 8) }
                    default: break
                    }
                    p += len
                }
            }
        }
        var cover: Data?
        if coverOffset >= 0, firstImage > 0 {
            let i = firstImage + coverOffset
            if i < records {
                let start = recStart(i), end = i + 1 < records ? recStart(i + 1) : b.count
                if end > start, end <= b.count { cover = b.subdata(in: start..<end) }
            }
        }
        let t = title?.trimmingCharacters(in: .whitespacesAndNewlines)
        return Info(title: t?.isEmpty == false ? t : nil, author: authors.isEmpty ? nil : authors.joined(separator: ", "),
                    description: description.map(stripTags), cover: cover)
    }

    // MARK: FictionBook 2: title-info, and the cover kept as base64 inside the file.

    static func fb2(_ d: Data) -> Info {
        let p = FB2Parser()
        let x = XMLParser(data: d)
        x.delegate = p
        x.parse()
        return Info(title: p.title, author: p.authors.isEmpty ? nil : p.authors.joined(separator: ", "), series: p.series,
                    seriesIndex: p.seriesIndex, description: p.annotation, cover: p.cover)
    }

    // MARK: Comics, PDFs and Word files

    static func cbzCover(_ z: ZipReader) -> Data? {
        let images = z.entries.filter { !$0.isDirectory && !$0.name.contains("__MACOSX") && $0.name.range(of: "\\.(jpe?g|png|gif|webp|avif)$", options: [.regularExpression, .caseInsensitive]) != nil }
            .sorted { Names.naturalLess($0.name, $1.name) }
        return images.first.flatMap(z.read)
    }

    static func pdf(_ url: URL) -> Info {
        guard let doc = PDFDocument(url: url) else { return Info() }
        let attrs = doc.documentAttributes ?? [:]
        let title = (attrs[PDFDocumentAttribute.titleAttribute] as? String)?.trimmingCharacters(in: .whitespaces)
        let author = (attrs[PDFDocumentAttribute.authorAttribute] as? String)?.trimmingCharacters(in: .whitespaces)
        var cover: Data?
        if let page = doc.page(at: 0) {
            let box = page.bounds(for: .mediaBox)
            let w: CGFloat = 600
            let h = min(max(w * box.height / max(box.width, 1), 200), 1200)
            cover = page.thumbnail(of: CGSize(width: w, height: h), for: .mediaBox).jpegData(compressionQuality: 0.88)
        }
        return Info(title: title?.isEmpty == false ? title : nil, author: author?.isEmpty == false ? author : nil, cover: cover)
    }

    private static func docx(_ z: ZipReader) -> Info {
        guard let core = z.read("docProps/core.xml") else { return Info() }
        var title: String?, author: String?
        XMLWalk.run(core, text: { tag, t in if tag == "title" { title = t } else if tag == "creator" { author = t } }) { tag, _ in
            tag == "title" || tag == "creator" ? tag : nil
        }
        return Info(title: title?.isEmpty == false ? title : nil, author: author?.isEmpty == false ? author : nil)
    }

    static func stripTags(_ s: String) -> String {
        let a = s.replacingOccurrences(of: "<br\\s*/?>|</p>", with: "\n", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        return unescape(a).replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func unescape(_ s: String) -> String {
        s.replacingOccurrences(of: "&amp;", with: "&").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&#39;", with: "'").replacingOccurrences(of: "&apos;", with: "'")
            .replacingOccurrences(of: "&nbsp;", with: " ")
    }
}

/// A small namespace-blind XML walker: `onStart` sees each tag and its attributes and may return a
/// name to collect that tag's text under; `text` gets the collected text.
final class XMLWalk: NSObject, XMLParserDelegate {
    private let onStart: (String, [String: String]) -> String?
    private let text: (String, String) -> Void
    private var collecting: String?
    private var buffer = ""

    private init(onStart: @escaping (String, [String: String]) -> String?, text: @escaping (String, String) -> Void) {
        self.onStart = onStart
        self.text = text
    }

    static func run(_ data: Data, text: @escaping (String, String) -> Void = { _, _ in }, onStart: @escaping (String, [String: String]) -> String?) {
        let w = XMLWalk(onStart: onStart, text: text)
        let p = XMLParser(data: data)
        p.shouldProcessNamespaces = false
        p.delegate = w
        p.parse()
    }

    static func local(_ n: String) -> String { n.split(separator: ":").last.map(String.init) ?? n }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes: [String: String] = [:]) {
        var a: [String: String] = [:]
        for (k, v) in attributes { a[XMLWalk.local(k)] = v }
        if let c = onStart(XMLWalk.local(elementName), a) {
            collecting = c
            buffer = ""
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { if collecting != nil { buffer += string } }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        guard let c = collecting else { return }
        let t = buffer.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty { text(c, t) }
        collecting = nil
    }
}

private final class FB2Parser: NSObject, XMLParserDelegate {
    var title: String?
    var authors: [String] = []
    var series: String?
    var seriesIndex: Double?
    var annotation: String?
    var cover: Data?
    private var coverRef: String?
    private var inTitleInfo = false, inAuthor = false, inAnnotation = false
    private var name: [String] = []
    private var binaryID: String?
    private var text = ""
    private var annotationText = ""

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes: [String: String] = [:]) {
        let tag = XMLWalk.local(elementName)
        text = ""
        switch tag {
        case "title-info": inTitleInfo = true
        case "author": if inTitleInfo { inAuthor = true; name = [] }
        case "annotation": if inTitleInfo { inAnnotation = true; annotationText = "" }
        case "sequence":
            if inTitleInfo, series == nil { series = attributes["name"]; seriesIndex = attributes["number"].flatMap { Double($0) } }
        case "image":
            if inTitleInfo, coverRef == nil {
                coverRef = attributes.first { $0.key.hasSuffix("href") }?.value.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
            }
        case "binary": binaryID = attributes["id"]
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        text += string
        if inAnnotation { annotationText += string }
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let tag = XMLWalk.local(elementName)
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch tag {
        case "title-info": inTitleInfo = false
        case "book-title": if inTitleInfo, title == nil { title = t }
        case "first-name", "middle-name", "last-name", "nickname": if inAuthor, !t.isEmpty { name.append(t) }
        case "author": if inAuthor { inAuthor = false; if !name.isEmpty { authors.append(name.joined(separator: " ")) } }
        case "annotation":
            if inAnnotation { inAnnotation = false; let a = annotationText.trimmingCharacters(in: .whitespacesAndNewlines); if !a.isEmpty { annotation = a } }
        case "p": if inAnnotation { annotationText += "\n" }
        case "binary":
            if let id = binaryID, id == coverRef { cover = Data(base64Encoded: t, options: .ignoreUnknownCharacters) }
            binaryID = nil
        default: break
        }
        text = ""
    }
}
