import Foundation
import UIKit

/// Small ebooks made on the device for the demo library (and the simulator checks): an EPUB that goes
/// with the first audiobook, and a FictionBook, a comic and a PDF on their own (as on Android).
@MainActor
enum DemoEbooks {

    private static let opening = [
        "Every lantern in Vell was lit by someone who meant to come back for it.",
        "The night market opened at the hour the ferries stopped, when the harbor went quiet and the stalls filled the old customs square with brass and salt and lamplight.",
        "Wren had come for a key, and she had brought nothing to trade for it but a name she was not supposed to know.",
        "“You’re late,” said the woman at the lantern stall, without looking up from the wick she was trimming.",
        "“The tide was early,” Wren said.",
        "“The tide is never early. People are late, and they blame the water.”",
        "Behind the stall a hundred lanterns hung from a single beam, each one tagged with a paper label in a hand Wren didn’t recognise.",
        "She found her own name on the seventh from the left, written in ink that had gone brown with age.",
        "It had been waiting for her for longer than she had been alive.",
    ]

    private static func esc(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }

    /// The same few paragraphs, enough of them to fill several pages.
    private static func paragraphs(_ chapter: Int) -> [String] {
        Array((0..<4).flatMap { _ in opening }.dropFirst(chapter).prefix(30))
    }

    static func epub(title: String, author: String) -> Data {
        let chapters = ["The Night Market", "Lanterns", "A Borrowed Key", "The Tide Gate"]
        var z = ZipWriter()
        z.add("mimetype", "application/epub+zip")
        z.add("META-INF/container.xml", #"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#)
        let items = chapters.indices.map { #"<item id="c\#($0)" href="c\#($0).xhtml" media-type="application/xhtml+xml"/>"# }.joined()
        let spine = chapters.indices.map { #"<itemref idref="c\#($0)"/>"# }.joined()
        z.add("OEBPS/content.opf", #"<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">ember-demo-lantern</dc:identifier><dc:title>\#(esc(title))</dc:title><dc:creator>\#(esc(author))</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\#(items)</manifest><spine>\#(spine)</spine></package>"#)
        let nav = chapters.enumerated().map { #"<li><a href="c\#($0.offset).xhtml">\#($0.element)</a></li>"# }.joined()
        z.add("OEBPS/nav.xhtml", #"<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>\#(nav)</ol></nav></body></html>"#)
        for (i, t) in chapters.enumerated() {
            let body = paragraphs(i).map { "<p>\(esc($0))</p>" }.joined()
            z.add("OEBPS/c\(i).xhtml", #"<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>\#(t)</title></head><body><h1>\#(t)</h1>\#(body)</body></html>"#)
        }
        return z.finish()
    }

    static func fb2() -> Data {
        let lines = ["Brass and salt and lamplight", "The ferry crosses only at night", "Every lantern in Vell was lit by someone who meant to come back for it", "The market smells of rope and rain"]
        let sections = (1...4).map { n in
            "<section><title><p>Part \(n)</p></title>" + (0..<12).map { k in "<p>\(esc(lines[(n + k) % 4])). \(esc(opening[(n * 3 + k) % opening.count]))</p>" }.joined() + "</section>"
        }.joined()
        return Data(#"<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><genre>fantasy</genre><author><first-name>Ada</first-name><last-name>Wren</last-name></author><book-title>A Field Guide to Vell</book-title><annotation><p>Maps, ferries and lanterns: a traveller's notes on the harbor city of Vell.</p></annotation><lang>en</lang></title-info></description><body>\#(sections)</body></FictionBook>"#.utf8)
    }

    static func cbz() -> Data {
        let colors: [UIColor] = [UIColor(red: 22 / 255, green: 72 / 255, blue: 92 / 255, alpha: 1), UIColor(red: 82 / 255, green: 54 / 255, blue: 30 / 255, alpha: 1),
                                 UIColor(red: 40 / 255, green: 60 / 255, blue: 40 / 255, alpha: 1), UIColor(red: 90 / 255, green: 30 / 255, blue: 50 / 255, alpha: 1)]
        let ink = UIColor(red: 251 / 255, green: 231 / 255, blue: 181 / 255, alpha: 1)
        var z = ZipWriter()
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        for (i, c) in colors.enumerated() {
            let img = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 900), format: fmt).image { ctx in
                c.setFill()
                ctx.fill(CGRect(x: 0, y: 0, width: 600, height: 900))
                ink.setStroke()
                let frame = UIBezierPath(rect: CGRect(x: 30, y: 30, width: 540, height: 840))
                frame.lineWidth = 8
                frame.stroke()
                for p in 0..<3 {
                    let panel = UIBezierPath(rect: CGRect(x: 60, y: 70 + CGFloat(p) * 260, width: 480, height: 230))
                    panel.lineWidth = 8
                    panel.stroke()
                }
                (i == 0 ? "HARBOR COMICS" : "Page \(i + 1)").draw(at: CGPoint(x: 90, y: 160), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 44), .foregroundColor: ink])
            }
            if let jpg = img.jpegData(compressionQuality: 0.8) { z.add(String(format: "page%02d.jpg", i + 1), jpg) }
        }
        return z.finish()
    }

    static func pdf() -> Data {
        let r = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 595, height: 842))
        let ink = UIColor(red: 40 / 255, green: 30 / 255, blue: 20 / 255, alpha: 1)
        return r.pdfData { ctx in
            for n in 1...3 {
                ctx.beginPage()
                (n == 1 ? "Night Ferry Timetable" : "Crossings, page \(n)").draw(at: CGPoint(x: 60, y: 70), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 30), .foregroundColor: ink])
                for row in 0..<24 {
                    let line = "Pier \(row % 6 + 1)   \(8 + row / 2):\(row % 2 == 0 ? "00" : "30") pm   Vell Harbor → Glass Isle"
                    line.draw(at: CGPoint(x: 60, y: 140 + CGFloat(row) * 26), withAttributes: [.font: UIFont.systemFont(ofSize: 16), .foregroundColor: ink])
                }
            }
        }
    }

    /// The demo ebooks, kept in Ember's own ebooks folder.
    static func add(_ app: AppModel) {
        let lib = app.library
        let dir = Library.ebookDir
        let now = Clock.now
        if let b0 = lib.book("demo-0"), b0.ebook == nil {
            let name = "demo-0--\(b0.title).epub"
            try? epub(title: b0.title, author: b0.author).write(to: dir.appendingPathComponent(name))
            b0.ebook = "file:" + name
        }
        let picks: [(String, String, Double, () -> Data)] = [
            ("fb2", "A Field Guide to Vell.fb2", 0.42, fb2),
            ("cbz", "Harbor Comics.cbz", 0, cbz),
            ("pdf", "Night Ferry Timetable.pdf", 0, pdf),
        ]
        for (i, (ext, fileName, read, make)) in picks.enumerated() {
            let id = "demo-ebook-\(ext)"
            guard lib.book(id) == nil else { continue }
            let stored = "\(id)--\(fileName)"
            let url = dir.appendingPathComponent(stored)
            guard (try? make().write(to: url)) != nil else { continue }
            let info = EbookInfo.read(url, name: fileName)
            let b = lib.saveEbookBook(id: id, info: info, fallbackTitle: EbookInfo.fileTitle(fileName), source: Book.sourceLocal,
                                      folderID: nil, path: "", ebook: "file:" + stored)
            if b.author.isEmpty { b.author = "Ada Wren" }
            b.addedAt = Date(timeIntervalSinceNow: Double(-3_600 * (i + 1)))
            if read > 0 {
                b.readFraction = read
                b.positionMs = Int64(read * Double(Book.ebookScale))
                b.status = Book.statusInProgress
                b.lastReadAt = now - 3_600_000
                b.lastPlayedAt = now - 3_600_000
            }
        }
        try? lib.context.save()
    }
}
