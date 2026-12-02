import AVFoundation
import SwiftUI

/// Cuts a clip's audio out of the book (or episode) into a small .m4a to share.
/// A clip can cross from one file into the next; the pieces are joined.
enum ClipAudio {
    enum Problem: LocalizedError {
        case notOnDevice, failed(String)
        var errorDescription: String? {
            switch self {
            case .notOnDevice: return "Download this book first to share its audio (Google Drive books stream)."
            case .failed(let why): return "Couldn't cut the audio: \(why)"
            }
        }
    }

    /// Which files a stretch of the whole book covers: (file index, start, end) within each file.
    static func spans(lengths: [Int64], startMs: Int64, endMs: Int64) -> [(Int, Int64, Int64)] {
        var out: [(Int, Int64, Int64)] = []
        var offset: Int64 = 0
        for (i, len) in lengths.enumerated() {
            let last = i == lengths.count - 1
            let fileEnd = len > 0 && !last ? offset + len : .max
            let from = max(startMs, offset), to = min(endMs, fileEnd)
            if to > from { out.append((i, from - offset, to - offset)) }
            if endMs <= fileEnd { break }
            offset += len
        }
        return out
    }

    @MainActor
    static func export(_ clip: Clip, app: AppModel) async throws -> URL {
        var pieces: [(URL, Int64, Int64)] = []
        if clip.mediaID.hasPrefix("episode:") {
            guard let ep = app.podcasts.episode(String(clip.mediaID.dropFirst(8))) else { throw Problem.notOnDevice }
            if let f = ep.downloadFile, let local = PodcastStore.downloadURL(f), FileManager.default.fileExists(atPath: local.path) {
                pieces = [(local, clip.startMs, clip.endMs)]
            } else if let remote = URL(string: ep.audioURL) {
                pieces = [(remote, clip.startMs, clip.endMs)]
            }
        } else {
            guard let book = app.library.book(clip.mediaID) else { throw Problem.notOnDevice }
            let tracks = app.library.tracks(clip.mediaID)
            for (i, from, to) in spans(lengths: tracks.map(\.durationMs), startMs: clip.startMs, endMs: clip.endMs) {
                let t = tracks[i]
                let url: URL?
                if let d = DriveTrack(t.path) { url = d.local } else { url = app.library.fileURL(book: book, track: t) }
                guard let url else { throw Problem.notOnDevice }
                pieces.append((url, from, to))
            }
        }
        guard !pieces.isEmpty else { throw Problem.notOnDevice }

        let comp = AVMutableComposition()
        guard let audio = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw Problem.failed("no audio track") }
        var at = CMTime.zero
        for (url, from, to) in pieces {
            let asset = AVURLAsset(url: url)
            guard let src = try await asset.loadTracks(withMediaType: .audio).first else { throw Problem.failed("no audio in the file") }
            let range = CMTimeRange(start: CMTime(value: from, timescale: 1000), end: CMTime(value: to, timescale: 1000))
            try audio.insertTimeRange(range, of: src, at: at)
            at = at + range.duration
        }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("clips", isDirectory: true)
        try? FileManager.default.removeItem(at: dir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let s = clip.startMs / 1000
        let base = Names.shortTitle(clip.title).filter { $0.isLetter || $0.isNumber || $0 == " " }.prefix(40)
        let out = dir.appendingPathComponent("\(base.isEmpty ? "Clip" : String(base)) - clip at \(s / 3600)h\((s % 3600) / 60)m\(s % 60)s.m4a")
        guard let session = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetAppleM4A) else { throw Problem.failed("export not available") }
        do {
            try await session.export(to: out, as: .m4a)
        } catch {
            throw Problem.failed(error.localizedDescription)
        }
        return out
    }
}

/// "Share audio" for a clip: cuts it, then opens the share sheet.
struct ClipAudioShare: ViewModifier {
    @Environment(AppModel.self) private var app
    @Binding var clip: Clip?
    @State private var file: URL?
    @State private var problem: String?

    func body(content: Content) -> some View {
        content
            .task(id: clip?.persistentModelID) {
                guard let c = clip else { return }
                do { file = try await ClipAudio.export(c, app: app) } catch { problem = error.localizedDescription }
                clip = nil
            }
            .sheet(item: Binding(get: { file.map { SharedFile(url: $0) } }, set: { if $0 == nil { file = nil } })) { f in
                ShareSheet(items: [f.url])
            }
            .alert("Clip audio", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
                Button("OK") { problem = nil }
            } message: { Text(problem ?? "") }
            .overlay { if clip != nil { ProgressView("Cutting the audio…").padding(20).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16)) } }
    }

    private struct SharedFile: Identifiable { let url: URL; var id: URL { url } }
}

/// The system share sheet for files.
struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}
