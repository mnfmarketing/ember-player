import Foundation
import AVFoundation

/// Reads a folder picked in the Files app and finds the books in it (the same rules as Android):
/// a folder of audio files is one book; a folder of M4Bs (or the top level) has one book per file;
/// CD1/CD2/CD3 folders with nothing else beside them become one book.
struct Scanner {

    static let audioExt: Set<String> = ["mp3", "m4a", "m4b", "aac", "ogg", "opus", "flac", "wav", "mp4", "caf", "aiff"]
    static let containerExt: Set<String> = ["m4b", "m4a", "mp4"]
    static let imageExt: Set<String> = ["jpg", "jpeg", "png", "webp", "heic"]

    struct Found {
        /// Unique within the library folder: the book's folder or file path, relative to it.
        var key: String
        var files: [URL]
        var fallbackTitle: String
        var cover: URL?
        var pdf: URL?
        /// Disc folders: each disc's file count, in order.
        var parts: [Int] = []
        /// Books merged by hand keep the name you gave them.
        var forcedTitle: String?
        /// The book's ebook, beside the audio.
        var ebook: URL?
        /// An ebook on its own (`files` is that one file).
        var ebookOnly = false
    }

    struct Scanned {
        var title: String
        var author: String
        var narrator: String
        var durationMs: Int64
        var tracks: [(path: String, title: String, durationMs: Int64)]
        var chapters: [(title: String, startMs: Int64, endMs: Int64)]
        var art: Data?
    }

    /// Files still in iCloud that haven't downloaded yet (Ember asks for them and scans again later).
    var waiting: [URL] = []

    mutating func walk(_ dir: URL, root: URL, depth: Int = 0, into out: inout [Found]) {
        guard depth <= 8 else { return }
        let kids = list(dir)
        let audio = kids.filter { !$0.isDir && Scanner.audioExt.contains($0.ext) }.sorted { Names.naturalLess($0.name, $1.name) }
        let images = kids.filter { !$0.isDir && Scanner.imageExt.contains($0.ext) }
        let pdfs = kids.filter { !$0.isDir && $0.ext == "pdf" }.sorted { Names.naturalLess($0.name, $1.name) }
        let dirs = kids.filter { $0.isDir }.sorted { Names.naturalLess($0.name, $1.name) }
        let folderCover = Scanner.pickCover(images)
        let rel = relative(dir, root)
        // Ebooks beside the audio go with it (the same base name first, in the best format).
        let companions = kids.filter { !$0.isDir && EbookInfo.isCompanion($0.name) }.sorted(by: Scanner.betterEbook)
        func ebookFor(_ base: String?) -> URL? {
            (companions.first { base != nil && EbookInfo.baseName($0.name) == base } ?? companions.first)?.url
        }

        if audio.isEmpty, dirs.count >= 2, dirs.allSatisfy({ Names.isDiscName($0.name) }) {
            let discs = dirs.map { ($0, list($0.url)) }
            let usable = discs.allSatisfy { _, k in !k.contains { $0.isDir } && k.contains { !$0.isDir && Scanner.audioExt.contains($0.ext) } }
            if usable {
                let parts = discs.map { _, k in k.filter { !$0.isDir && Scanner.audioExt.contains($0.ext) }.sorted { Names.naturalLess($0.name, $1.name) } }
                let discCover = discs.lazy.compactMap { _, k in Scanner.pickCover(k.filter { Scanner.imageExt.contains($0.ext) }) }.first
                out.append(Found(key: rel, files: parts.flatMap { $0.map(\.url) }, fallbackTitle: dir.lastPathComponent,
                                 cover: (folderCover ?? discCover)?.url, pdf: pdfs.first?.url, parts: parts.map(\.count), ebook: ebookFor(nil)))
                return
            }
        }

        if !audio.isEmpty {
            let allContainers = audio.allSatisfy { Scanner.containerExt.contains($0.ext) }
            let loose = (depth == 0 && (!dirs.isEmpty || allContainers)) || (allContainers && audio.count > 1)
            if loose {
                for f in audio {
                    let base = f.base.lowercased()
                    let cover = images.first { $0.base.lowercased() == base } ?? (audio.count == 1 ? folderCover : nil)
                    let pdf = pdfs.first { $0.base.lowercased() == base } ?? (audio.count == 1 ? pdfs.first : nil)
                    let ebook = companions.first { EbookInfo.baseName($0.name) == base }?.url ?? (audio.count == 1 ? companions.first?.url : nil)
                    out.append(Found(key: relative(f.url, root), files: [f.url], fallbackTitle: f.base, cover: cover?.url, pdf: pdf?.url, ebook: ebook))
                }
            } else {
                out.append(Found(key: rel, files: audio.map(\.url), fallbackTitle: dir.lastPathComponent, cover: folderCover?.url, pdf: pdfs.first?.url, ebook: ebookFor(nil)))
            }
        } else if !EbookInfo.isExtrasFolder(dir.lastPathComponent) {
            // No audio here: each ebook is a book of its own (one per title, in the best format there is).
            let ebooks = kids.filter { !$0.isDir && EbookInfo.isEbook($0.name, size: $0.size) }
            let groups = Dictionary(grouping: ebooks) { EbookInfo.baseName($0.name) }
            for (base, group) in groups.sorted(by: { Names.naturalLess($0.key, $1.key) }) {
                guard let best = group.sorted(by: Scanner.betterEbook).first else { continue }
                let onlyTitle = ebooks.count == 1 || (dirs.isEmpty && groups.count == 1)
                let cover = images.first { $0.base.lowercased() == base } ?? (onlyTitle ? folderCover : nil)
                out.append(Found(key: relative(best.url, root), files: [best.url], fallbackTitle: EbookInfo.fileTitle(best.name), cover: cover?.url, ebookOnly: true))
            }
        }
        for d in dirs { walk(d.url, root: root, depth: depth + 1, into: &out) }
    }

    /// The same rules for a Google Drive folder. Keys are Drive ids (the book's folder, or its single file).
    @MainActor
    static func walkDrive(_ drive: DriveFiles, folderID: String, name: String, depth: Int = 0, into out: inout [Found]) async throws {
        guard depth <= 8 else { return }
        let kids = try await drive.list(folderID)
        let audio = kids.filter(\.isAudio).sorted { Names.naturalLess($0.name, $1.name) }
        let images = kids.filter(\.isImage)
        let dirs = kids.filter(\.isFolder).sorted { Names.naturalLess($0.name, $1.name) }
        func cover(_ list: [DriveFiles.File]) -> DriveFiles.File? {
            let preferred = ["cover", "folder", "front", "art", "poster"]
            return list.min { a, b in
                (preferred.firstIndex { a.base.lowercased().contains($0) } ?? 99) < (preferred.firstIndex { b.base.lowercased().contains($0) } ?? 99)
            }
        }
        let folderCover = cover(images)
        func betterFile(_ a: DriveFiles.File, _ b: DriveFiles.File) -> Bool {
            let ra = EbookInfo.rank(a.name), rb = EbookInfo.rank(b.name)
            return ra != rb ? ra < rb : Names.naturalLess(a.name, b.name)
        }
        let companions = kids.filter { !$0.isFolder && EbookInfo.isCompanion($0.name) }.sorted(by: betterFile)
        if audio.isEmpty, dirs.count >= 2, dirs.allSatisfy({ Names.isDiscName($0.name) }) {
            var discs: [[DriveFiles.File]] = []
            for d in dirs { discs.append(try await drive.list(d.id)) }
            if discs.allSatisfy({ k in !k.contains(where: \.isFolder) && k.contains(where: \.isAudio) }) {
                let parts = discs.map { $0.filter(\.isAudio).sorted { Names.naturalLess($0.name, $1.name) } }
                let c = folderCover ?? discs.lazy.compactMap { cover($0.filter(\.isImage)) }.first
                out.append(Found(key: folderID, files: parts.flatMap { $0.map(DriveFiles.streamURL) }, fallbackTitle: name,
                                 cover: c.map(DriveFiles.streamURL), parts: parts.map(\.count), ebook: companions.first.map(DriveFiles.streamURL)))
                return
            }
        }
        if !audio.isEmpty {
            let allContainers = audio.allSatisfy { Scanner.containerExt.contains($0.ext) }
            let loose = (depth == 0 && (!dirs.isEmpty || allContainers)) || (allContainers && audio.count > 1)
            if loose {
                for f in audio {
                    let c = images.first { $0.base.lowercased() == f.base.lowercased() } ?? (audio.count == 1 ? folderCover : nil)
                    let e = companions.first { EbookInfo.baseName($0.name) == f.base.lowercased() } ?? (audio.count == 1 ? companions.first : nil)
                    out.append(Found(key: f.id, files: [DriveFiles.streamURL(f)], fallbackTitle: f.base, cover: c.map(DriveFiles.streamURL), ebook: e.map(DriveFiles.streamURL)))
                }
            } else {
                out.append(Found(key: folderID, files: audio.map(DriveFiles.streamURL), fallbackTitle: name, cover: folderCover.map(DriveFiles.streamURL),
                                 ebook: companions.first.map(DriveFiles.streamURL)))
            }
        } else if !EbookInfo.isExtrasFolder(name) {
            // No audio here: each ebook is a book of its own.
            let ebooks = kids.filter { !$0.isFolder && EbookInfo.isEbook($0.name, size: $0.size) }
            let groups = Dictionary(grouping: ebooks) { EbookInfo.baseName($0.name) }
            for (base, group) in groups.sorted(by: { Names.naturalLess($0.key, $1.key) }) {
                guard let best = group.sorted(by: betterFile).first else { continue }
                let onlyTitle = ebooks.count == 1 || (dirs.isEmpty && groups.count == 1)
                let c = images.first { $0.base.lowercased() == base } ?? (onlyTitle ? folderCover : nil)
                out.append(Found(key: best.id, files: [DriveFiles.streamURL(best)], fallbackTitle: EbookInfo.fileTitle(best.name),
                                 cover: c.map(DriveFiles.streamURL), ebookOnly: true))
            }
        }
        for d in dirs { try await walkDrive(drive, folderID: d.id, name: d.name, depth: depth + 1, into: &out) }
    }

    static func betterEbook(_ a: Entry, _ b: Entry) -> Bool {
        let ra = EbookInfo.rank(a.name), rb = EbookInfo.rank(b.name)
        return ra != rb ? ra < rb : Names.naturalLess(a.name, b.name)
    }

    struct Entry {
        var url: URL
        var name: String
        var isDir: Bool
        var size: Int64 = -1
        var ext: String { (name as NSString).pathExtension.lowercased() }
        var base: String { (name as NSString).deletingPathExtension }
    }

    private mutating func list(_ dir: URL) -> [Entry] {
        let fm = FileManager.default
        guard let urls = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey], options: []) else { return [] }
        var out: [Entry] = []
        for u in urls {
            var name = u.lastPathComponent
            // Not downloaded from iCloud yet: ".Name.mp3.icloud".
            if name.hasPrefix("."), name.hasSuffix(".icloud") {
                name = String(name.dropFirst().dropLast(".icloud".count))
                let real = u.deletingLastPathComponent().appendingPathComponent(name)
                if Scanner.audioExt.contains((name as NSString).pathExtension.lowercased()) || EbookInfo.ext.contains(EbookInfo.extOf(name)) {
                    try? fm.startDownloadingUbiquitousItem(at: real)
                    waiting.append(real)
                }
                continue
            }
            if name.hasPrefix(".") { continue }
            let values = try? u.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
            out.append(Entry(url: u, name: name, isDir: values?.isDirectory == true, size: Int64(values?.fileSize ?? -1)))
        }
        return out
    }

    private func relative(_ url: URL, _ root: URL) -> String {
        let r = root.standardizedFileURL.path
        let p = url.standardizedFileURL.path
        return p.hasPrefix(r) ? String(p.dropFirst(r.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/")) : url.lastPathComponent
    }

    static func pickCover(_ images: [Entry]) -> Entry? {
        let preferred = ["cover", "folder", "front", "art", "poster"]
        return images.min { a, b in
            func rank(_ e: Entry) -> Int { preferred.firstIndex { e.base.lowercased().contains($0) } ?? 99 }
            return rank(a) < rank(b)
        }
    }

    // MARK: Reading a book's files

    static func read(_ f: Found, root: URL) async -> Scanned {
        var title: String?
        var author: String?
        var narrator: String?
        var art: Data?
        var tracks: [(String, String, Int64)] = []
        var chapters: [(String, Int64, Int64)] = []
        var offset: Int64 = 0
        for (i, url) in f.files.enumerated() {
            let asset = DriveStream.asset(url)
            var duration = (try? await asset.load(.duration)).map { Int64(($0.seconds.isFinite ? $0.seconds : 0) * 1000) } ?? 0
            // Ember reads the index itself too (chapters, and the length when the system's reader has none).
            let own: Mp4Chapters.Info? = containerExt.contains(url.pathExtension.lowercased()) && (f.files.count == 1 || duration <= 0)
                ? await Mp4Chapters.info(url) : nil
            if duration <= 0, let d = own?.durationMs, d > 0 { duration = d }
            let common = (try? await asset.load(.commonMetadata)) ?? []
            let all = (try? await asset.load(.metadata)) ?? []
            let trackTitle = await string(common, .commonIdentifierTitle)
            if i == 0 {
                title = await string(common, .commonIdentifierAlbumName)
                author = await firstString(all, [.iTunesMetadataAlbumArtist, .id3MetadataBand])
                if author == nil { author = await string(common, .commonIdentifierArtist) }
                if author == nil { author = await string(common, .commonIdentifierAuthor) }
                narrator = await firstString(all, [.iTunesMetadataComposer, .id3MetadataComposer])
                if f.files.count == 1, (title ?? "").isEmpty { title = trackTitle }
                if let item = common.first(where: { $0.identifier == .commonIdentifierArtwork }) {
                    art = try? await item.load(.dataValue)
                }
            }
            let fileTitle = url.deletingPathExtension().lastPathComponent
            tracks.append((relative(url, root), (trackTitle?.isEmpty == false ? trackTitle! : fileTitle), duration))
            if f.files.count == 1 {
                var found: [(String, Int64)] = []
                if containerExt.contains(url.pathExtension.lowercased()) {
                    // Ember's own reader first (it knows Nero chapters too), then AVFoundation's.
                    found = (own?.chapters ?? []).map { ($0.title, $0.startMs) }
                }
                if found.count <= 1, containerExt.contains(url.pathExtension.lowercased()) {
                    found = []
                    let groups = (try? await asset.loadChapterMetadataGroups(bestMatchingPreferredLanguages: Locale.preferredLanguages)) ?? []
                    for g in groups {
                        let t = await string(g.items, .commonIdentifierTitle) ?? ""
                        found.append((t, Int64(g.timeRange.start.seconds * 1000)))
                    }
                }
                if found.isEmpty {
                    chapters.append(((title?.isEmpty == false ? title! : f.fallbackTitle), 0, duration))
                } else {
                    for (ci, c) in found.enumerated() {
                        let end = ci + 1 < found.count ? found[ci + 1].1 : duration
                        chapters.append((c.0.isEmpty ? "Chapter \(ci + 1)" : c.0, c.1, max(end, c.1)))
                    }
                }
            } else {
                chapters.append((Names.cleanChapterTitle(tag: trackTitle, fileTitle: fileTitle), offset, offset + duration))
            }
            offset += duration
        }
        var bookTitle = f.fallbackTitle
        if let t = title?.trimmingCharacters(in: .whitespaces), !t.isEmpty { bookTitle = f.parts.isEmpty ? t : Names.stripDisc(t) }
        if let forced = f.forcedTitle, !forced.isEmpty { bookTitle = forced }
        if !f.parts.isEmpty { renumberAcrossDiscs(&chapters, &tracks, bookTitle: bookTitle) }
        if art == nil, let cover = f.cover, cover.isFileURL { art = try? Data(contentsOf: cover) }
        return Scanned(
            title: bookTitle,
            author: (author ?? "").trimmingCharacters(in: .whitespaces),
            narrator: (narrator ?? "").trimmingCharacters(in: .whitespaces),
            durationMs: offset,
            tracks: tracks.map { (path: $0.0, title: Names.chapter($0.1, bookTitle: bookTitle, index: 0), durationMs: $0.2) },
            chapters: chapters.enumerated().map { (title: Names.chapter($0.element.0, bookTitle: bookTitle, index: $0.offset), startMs: $0.element.1, endMs: $0.element.2) },
            art: art
        )
    }

    private static func relative(_ url: URL, _ root: URL) -> String {
        let r = root.standardizedFileURL.path
        let p = url.standardizedFileURL.path
        return p.hasPrefix(r) ? String(p.dropFirst(r.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/")) : url.lastPathComponent
    }

    private static func string(_ items: [AVMetadataItem], _ id: AVMetadataIdentifier) async -> String? {
        guard let item = items.first(where: { $0.identifier == id }) else { return nil }
        let s = try? await item.load(.stringValue)
        return s?.trimmingCharacters(in: .whitespaces).isEmpty == false ? s : nil
    }

    private static func firstString(_ items: [AVMetadataItem], _ ids: [AVMetadataIdentifier]) async -> String? {
        for id in ids {
            if let s = await string(items, id) { return s }
        }
        return nil
    }

    /// Disc 2's "Track 01" would read "Chapter 1" again: number straight through when file numbers restart.
    private static func renumberAcrossDiscs(_ chapters: inout [(String, Int64, Int64)], _ tracks: inout [(String, String, Int64)], bookTitle: String) {
        func numbers(_ titles: [String]) -> [(String, Int)?] {
            titles.enumerated().map { i, t in
                let c = Names.chapter(t, bookTitle: bookTitle, index: i)
                let parts = c.split(separator: " ")
                guard parts.count == 2, parts[0] == "Chapter" || parts[0] == "Part", let n = Int(parts[1]) else { return nil }
                return (String(parts[0]), n)
            }
        }
        let nums = numbers(chapters.map(\.0))
        let seq = nums.compactMap { $0?.1 }
        if zip(seq, seq.dropFirst()).allSatisfy({ $1 > $0 }) { return }
        for i in chapters.indices { if let n = nums[i] { chapters[i].0 = "\(n.0) \(i + 1)" } }
        let tnums = numbers(tracks.map(\.1))
        for i in tracks.indices { if let n = tnums[i] { tracks[i].1 = "\(n.0) \(i + 1)" } }
    }
}
