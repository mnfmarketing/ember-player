import Foundation
import SwiftData

/// Ebooks in the library: books that are only ebooks, an audiobook's ebook, where you are in each,
/// and your highlights and bookmarks (the same rules as Android).
extension Library {

    static var ebookDir: URL {
        let u = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Ebooks", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    /// Copies of ebooks in your folders, made while you read them (the folder's permission isn't kept open).
    static var readingDir: URL {
        let u = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Reading", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    /// How a file is kept on a book: in a library folder, in Drive, or in Ember's own folder.
    func ebookRef(_ url: URL, root: URL?) -> String? {
        if let did = DriveStream.fileID(url) { return "drive:\(did)/\(url.lastPathComponent)" }
        guard let root else { return nil }
        let r = root.standardizedFileURL.path, p = url.standardizedFileURL.path
        return "lib:" + (p.hasPrefix(r) ? String(p.dropFirst(r.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/")) : url.lastPathComponent)
    }

    /// The ebook's file name (with its real extension: the reader picks the format by it).
    func ebookName(_ b: Book) -> String? {
        guard let e = b.ebook, !e.isEmpty else { return nil }
        if e.hasPrefix("file:") { return Self.originalName(String(e.dropFirst(5))) }
        if e.hasPrefix("lib:") { return (String(e.dropFirst(4)) as NSString).lastPathComponent }
        return DriveTrack(e)?.name
    }

    /// The ebook's format ("epub", "mobi"…): places in the text only move between the same kind of file.
    func ebookExt(_ b: Book) -> String { ebookName(b).map(EbookInfo.extOf) ?? "" }

    /// Files Ember keeps are named "<book id>--<original name>".
    private static func originalName(_ stored: String) -> String {
        if let r = stored.range(of: "--") { return String(stored[r.upperBound...]) }
        return stored
    }

    struct EbookFile {
        var url: URL?
        var problem: String?
    }

    /// The ebook on this device, ready for the reader (Drive ebooks download once and are kept).
    func ebookFile(_ b: Book) async -> EbookFile {
        guard let e = b.ebook, !e.isEmpty, let name = ebookName(b) else { return EbookFile(problem: "This book doesn't have an ebook.") }
        if e.hasPrefix("file:") {
            let u = Self.ebookDir.appendingPathComponent(String(e.dropFirst(5)))
            return FileManager.default.fileExists(atPath: u.path) ? EbookFile(url: u) : EbookFile(problem: "The ebook file is missing. Add it again from the book's page.")
        }
        if e.hasPrefix("lib:") {
            guard let folder = folder(of: b), let root = open(folder) else { return EbookFile(problem: "Ember can't open this book's folder any more. Add the folder again in Settings.") }
            defer { root.stopAccessingSecurityScopedResource() }
            let src = root.appendingPathComponent(String(e.dropFirst(4)))
            let dest = Self.readingDir.appendingPathComponent(b.id.replacingOccurrences(of: "/", with: "_") + "--" + name)
            let fm = FileManager.default
            // Not downloaded from iCloud yet: ask for it and wait a little.
            if !fm.fileExists(atPath: src.path) {
                try? fm.startDownloadingUbiquitousItem(at: src)
                for _ in 0..<40 where !fm.fileExists(atPath: src.path) { try? await Task.sleep(for: .milliseconds(500)) }
            }
            let srcDate = (try? src.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
            let destDate = (try? dest.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
            if !fm.fileExists(atPath: dest.path) || (srcDate != nil && destDate != nil && srcDate! > destDate!) {
                try? fm.removeItem(at: dest)
                do { try fm.copyItem(at: src, to: dest) } catch {
                    return EbookFile(problem: "Ember couldn't read the ebook in your folder. Check it's still there.")
                }
            }
            return EbookFile(url: dest)
        }
        if let t = DriveTrack(e) {
            if let l = t.local { return EbookFile(url: l) }
            guard let drive else { return EbookFile(problem: "Sign in to Google Drive to open this book.") }
            do { return EbookFile(url: try await drive.save(t.id, ext: EbookInfo.extOf(t.name) == "fbz" ? "fb2.zip" : t.ext)) } catch {
                return EbookFile(problem: "Couldn't get the book from Google Drive. Check your connection and try again.")
            }
        }
        return EbookFile(problem: "This ebook can't be found.")
    }

    // MARK: Scanning

    /// An ebook on its own (found while scanning): its title, author, series and cover come from inside the file.
    func importEbook(id: String, folder: LibraryFolder, found f: Scanner.Found, root: URL?) async {
        guard let url = f.files.first, let ref = ebookRef(url, root: root) else { return }
        if let existing = book(id), existing.isEbookOnly, existing.ebook == ref, !existing.title.isEmpty { return }
        var info = EbookInfo.Info()
        let ext = EbookInfo.extOf(url.lastPathComponent)
        if url.isFileURL {
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
            if size < 80_000_000 { info = EbookInfo.read(url) }
        } else if let did = DriveStream.fileID(url), let drive, !["pdf", "cbz"].contains(ext) {
            // Small ebooks from Drive are kept on the device (reading them later is instant too).
            if let local = try? await drive.save(did, ext: ext == "fbz" ? "fb2.zip" : (url.lastPathComponent as NSString).pathExtension.lowercased()) {
                info = EbookInfo.read(local, name: url.lastPathComponent)
            }
        }
        if info.cover == nil, let c = f.cover {
            if c.isFileURL { info.cover = try? Data(contentsOf: c) } else if let cid = DriveStream.fileID(c) { info.cover = try? await drive?.download(cid) }
        }
        saveEbookBook(id: id, info: info, fallbackTitle: f.fallbackTitle, source: url.isFileURL ? Book.sourceLocal : Book.sourceDrive,
                      folderID: folder.id, path: f.key, ebook: ref)
    }

    @discardableResult
    func saveEbookBook(id: String, info: EbookInfo.Info, fallbackTitle: String, source: String, folderID: String?, path: String, ebook: String) -> Book {
        let b = book(id) ?? {
            let nb = Book(id: id, title: fallbackTitle)
            context.insert(nb)
            return nb
        }()
        b.kind = Book.kindEbook
        if !b.userEdited {
            b.title = (info.title?.isEmpty == false ? info.title! : fallbackTitle)
            if let a = info.author, !a.isEmpty { b.author = a }
            if let s = info.series, !s.isEmpty { b.series = s; b.seriesIndex = info.seriesIndex }
            if let d = info.description, !d.isEmpty, b.desc.isEmpty { b.desc = d }
        }
        b.source = source
        b.folderID = folderID
        b.path = path
        b.ebook = ebook
        b.durationMs = Book.ebookScale
        if b.coverFile == nil, let c = info.cover, let saved = Covers.save(id: id, data: c) {
            b.coverFile = saved.0
            b.coverColor = saved.1
        }
        try? context.delete(model: Track.self, where: #Predicate { $0.bookID == id })
        try? context.delete(model: Chapter.self, where: #Predicate { $0.bookID == id })
        try? context.save()
        return b
    }

    // MARK: Reading

    /// Remembers where you are in an ebook. Books that are only ebooks also show it as progress.
    func saveReadPlace(_ bookID: String, cfi: String, fraction: Double) {
        guard !cfi.isEmpty, let b = book(bookID) else { return }
        // (The reader can report "not a number" before a book's length is known: keep the last good value.)
        let fraction = fraction.isFinite ? min(max(fraction, 0), 1) : b.readFraction
        let now = Clock.now
        b.readCfi = cfi
        b.readFraction = fraction
        b.lastReadAt = now
        if b.isEbookOnly {
            b.positionMs = Int64(b.readFraction * Double(Book.ebookScale))
            b.lastPlayedAt = now
            if b.status != Book.statusFinished {
                b.status = fraction >= 0.995 ? Book.statusFinished : Book.statusInProgress
                if b.status == Book.statusFinished, b.finishedAt == 0 { b.finishedAt = now }
            }
        }
        changed()
        AppModel.shared.sync.request("read")
    }

    func ebookNotes(_ bookID: String) -> [EbookNote] {
        (try? context.fetch(FetchDescriptor<EbookNote>(predicate: #Predicate { $0.bookID == bookID }, sortBy: [SortDescriptor(\.fraction)]))) ?? []
    }

    func allEbookNotes() -> [EbookNote] { (try? context.fetch(FetchDescriptor<EbookNote>())) ?? [] }

    /// Saves the reader's highlights and bookmarks (it sends the whole list each time).
    func saveEbookNotes(_ bookID: String, _ list: [[String: Any]]) {
        let existing = Dictionary(ebookNotes(bookID).map { ($0.createdAt, $0) }, uniquingKeysWith: { a, _ in a })
        var seen = Set<Int64>()
        for o in list {
            let at = int64(o["createdAt"])
            guard at > 0 else { continue }
            seen.insert(at)
            let n = existing[at] ?? {
                let nn = EbookNote(bookID: bookID, kind: "highlight", cfi: "", createdAt: at)
                context.insert(nn)
                return nn
            }()
            n.kind = (o["kind"] as? String) ?? "highlight"
            n.cfi = (o["cfi"] as? String) ?? ""
            n.text = (o["text"] as? String) ?? ""
            n.color = (o["color"] as? String) ?? ""
            n.note = (o["note"] as? String) ?? ""
            n.chapter = (o["chapter"] as? String) ?? ""
            let f = (o["fraction"] as? Double) ?? Double(int64(o["fraction"]))
            n.fraction = f.isFinite ? min(max(f, 0), 1) : 0
        }
        for (at, n) in existing where !seen.contains(at) { context.delete(n) }
        changed()
        AppModel.shared.sync.request("read")
    }

    /// The reader's starting point: the book, where you were, your notes and text settings.
    func readerConfig(_ b: Book, url: String, name: String, dark: Bool, accent: String, at: String?) -> [String: Any] {
        var o: [String: Any] = [
            "url": url, "name": name, "title": b.title, "author": b.author, "dark": dark, "accent": accent,
            "position": ["cfi": (at?.isEmpty == false ? at! : b.readCfi), "fraction": b.readFraction],
            "annotations": ebookNotes(b.id).map { n -> [String: Any] in
                ["id": "n\(n.createdAt)", "kind": n.kind, "cfi": n.cfi, "text": n.text, "color": n.color, "note": n.note,
                 "chapter": n.chapter, "fraction": n.fraction, "createdAt": n.createdAt]
            },
        ]
        if let d = settings.readerPrefs.data(using: .utf8), let prefs = try? JSONSerialization.jsonObject(with: d) { o["prefs"] = prefs }
        return o
    }

    /// Fills in a book that's only an ebook with what the ebook says about itself (cover, description…).
    func learnFromEbook(_ bookID: String, _ info: [String: Any]) {
        guard let b = book(bookID), b.isEbookOnly, !b.userEdited else { return }
        var touched = false
        if b.desc.isEmpty, let d = (info["description"] as? String).map(EbookInfo.stripTags), !d.isEmpty { b.desc = d; touched = true }
        if b.author.isEmpty, let a = (info["author"] as? String)?.trimmingCharacters(in: .whitespaces), !a.isEmpty { b.author = a; touched = true }
        if b.coverFile == nil, let c = info["cover"] as? String, c.hasPrefix("data:image"), let comma = c.firstIndex(of: ","),
           let data = Data(base64Encoded: String(c[c.index(after: comma)...])), let saved = Covers.save(id: bookID, data: data) {
            b.coverFile = saved.0
            b.coverColor = saved.1
            touched = true
        }
        if touched { changed() }
    }

    // MARK: Adding an ebook you pick

    /// An ebook you picked, read and ready to add: what it says about itself, and audiobooks it looks like.
    struct EbookPick: Identifiable {
        var id: URL { file }
        var file: URL
        var name: String
        var title: String
        var author: String
        var info: EbookInfo.Info
        var matches: [Book]
    }

    /// Reads a picked ebook (a copy in Ember's storage, so it keeps working whatever happens to the original).
    func inspectEbook(_ url: URL) -> EbookPick? {
        let name = url.lastPathComponent
        guard EbookInfo.ext.contains(EbookInfo.extOf(name)) else { return nil }
        let ok = url.startAccessingSecurityScopedResource()
        defer { if ok { url.stopAccessingSecurityScopedResource() } }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("picked-\(Clock.now)--" + name)
        guard (try? FileManager.default.copyItem(at: url, to: tmp)) != nil else { return nil }
        let info = EbookInfo.read(tmp, name: name)
        let title = info.title?.isEmpty == false ? info.title! : EbookInfo.fileTitle(name)
        let author = info.author ?? ""
        return EbookPick(file: tmp, name: name, title: title, author: author, info: info, matches: matchAudiobooks(title: title, author: author))
    }

    /// Audiobooks this ebook looks like, best first (at least "one title contains the other").
    func matchAudiobooks(title: String, author: String) -> [Book] {
        let t = EbookMatch.title(title), a = EbookMatch.lastName(author)
        var scored: [(book: Book, score: Int)] = []
        for b in books() where b.isPlayable {
            let s = EbookMatch.score(ebookTitle: t, ebookAuthor: a, bookTitle: EbookMatch.title(b.title), bookAuthor: EbookMatch.lastName(b.author))
            if s >= 2 { scored.append((b, s)) }
        }
        scored.sort { x, y in x.score != y.score ? x.score > y.score : x.book.lastPlayedAt > y.book.lastPlayedAt }
        return scored.prefix(4).map { $0.book }
    }

    /// Audiobooks to attach an ebook to, by what you type.
    func audiobooksMatching(_ q: String) -> [Book] {
        let s = q.trimmingCharacters(in: .whitespaces).lowercased()
        let all = books().filter(\.isPlayable)
        guard !s.isEmpty else { return all.sorted { $0.lastPlayedAt > $1.lastPlayedAt }.prefix(30).map { $0 } }
        return all.filter { $0.title.lowercased().contains(s) || $0.author.lowercased().contains(s) || $0.series.lowercased().contains(s) }.prefix(30).map { $0 }
    }

    private func keep(_ file: URL, name: String, for bookID: String) -> String? {
        let stored = bookID.replacingOccurrences(of: "/", with: "_") + "--" + name
        let dest = Self.ebookDir.appendingPathComponent(stored)
        try? FileManager.default.removeItem(at: dest)
        guard (try? FileManager.default.copyItem(at: file, to: dest)) != nil else { return nil }
        return "file:" + stored
    }

    /// Adds a picked ebook as a book of its own. Returns its id.
    @discardableResult
    func addEbookAlone(_ p: EbookPick) -> String? {
        let id = "ebook-" + Ids.nameUUID(p.name + "|\(Clock.now)")
        guard let ref = keep(p.file, name: p.name, for: id) else { return nil }
        let b = saveEbookBook(id: id, info: p.info, fallbackTitle: p.title, source: Book.sourceLocal, folderID: nil, path: "", ebook: ref)
        b.addedAt = Date()
        discard(p)
        changed()
        return id
    }

    /// Gives an audiobook the picked ebook (a different edition starts its reading place over).
    func attachEbook(_ p: EbookPick, to bookID: String) {
        guard let b = book(bookID), let ref = keep(p.file, name: p.name, for: bookID) else { return }
        if let old = b.ebook, old.hasPrefix("file:"), old != ref { try? FileManager.default.removeItem(at: Self.ebookDir.appendingPathComponent(String(old.dropFirst(5)))) }
        b.ebook = ref
        b.ebookRemoved = false
        b.readCfi = ""
        b.readFraction = 0
        discard(p)
        changed()
    }

    /// Takes the ebook off an audiobook (a rescan won't add it back).
    func removeEbook(_ bookID: String) {
        guard let b = book(bookID) else { return }
        if let old = b.ebook, old.hasPrefix("file:") { try? FileManager.default.removeItem(at: Self.ebookDir.appendingPathComponent(String(old.dropFirst(5)))) }
        b.ebook = nil
        b.ebookRemoved = true
        changed()
    }

    func discard(_ p: EbookPick) { try? FileManager.default.removeItem(at: p.file) }
}
